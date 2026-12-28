"use strict";
// Private in-process counters. No auto-start, HTTP handler, file, logger or network sink.
// Only allowlisted operation names and numeric timings cross into an aggregate.
const { performance } = require("node:perf_hooks");
const routes = new Map([
  ["POST /api/auth/login", "login"],
  ["POST /api/courses/:id/chat", "chat.send"],
  ["GET /api/courses/:id/messages", "chat.history"],
  ["GET /api/courses/:id/attachments/:id", "chat.attachment"],
  ["GET /api/courses/:id/study-source/:id", "chat.source"],
  ["POST /api/courses/:id/chat-summary", "chat.summary"],
  ["GET /api/courses/:id/study-jobs", "chat.list"],
  ["GET /api/courses/:id/study-jobs/:id", "chat.poll"],
  ["POST /api/courses/:id/study-jobs/:id", "chat.action"],
  ["GET /api/schedule/items", "schedule.items"],
  ...["manage", "import", "calendar", "parse-text", "transcribe", "extract"]
    .map(key => ["POST /api/schedule/" + key, "schedule." + key]),
  ["POST /api/courses/:id/notes", "note.create"],
  ["POST /api/courses/:id/notes/:id", "note.append"],
  ["GET /api/courses/:id/notes/:id", "note.read"],
  ["PUT /api/courses/:id/notes/:id", "note.save"],
  ["GET /api/courses/:id/note-source/:id", "note.source"],
  ["GET /api/courses/:id/note-original/:id", "note.original"],
  ["PUT /api/courses/:id/note-title/:id", "note.rename"],
  ["PUT /api/courses/:id/note-paper/:id", "note.paper"],
  ["POST /api/note-import", "note.convert"],
  ["POST /api/note-imports/:id", "note.upload"],
  ["PATCH /api/note-imports/:id", "note.choose"],
  ["GET /api/note-imports", "note.list"],
  ["GET /api/note-imports/:id", "note.poll"],
  ["DELETE /api/note-imports/:id", "note.dismiss"],
  ["study.settled", "chat.settled"], ["study.plan", "chat.plan"], ["study.batch", "chat.batch"], ["import.worker", "note.prepare"]
]);
const metrics = ["total", "queue", "save", "query", "file", "provider", "headers", "jobQueue", "auth", "session", "activity", "firstDelta"];
const windowMs = 30 * 60_000;
const maxConcurrent = 128, maxStartsPerSecond = 2000;
const bounds = [0, 0.125, 0.25, 0.5, 0.75];
for (let value = 1; value <= 2 ** 20; value *= 2) {
  for (const factor of [1, 1.25, 1.5, 1.75]) bounds.push(value * factor);
}

// Fixed histograms store counts, not individual latencies. Never assign an
// overflow to the highest finite bin or present a bucket edge as an exact time.
function record(row, name, value) {
  if (!Number.isFinite(value) || value < 0) return;
  const histogram = row.bins[name] ||= new Uint32Array(bounds.length + 1);
  let low = 0, high = bounds.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (value <= bounds[mid]) high = mid;
    else low = mid + 1;
  }
  histogram[low]++;
}

function distribution(bins) {
  if (!bins) return null;
  const n = bins.reduce((sum, count) => sum + count, 0);
  function upper(fraction) {
    let rank = Math.ceil(fraction * n);
    for (let i = 0; i < bounds.length; i++) if ((rank -= bins[i]) <= 0) return bounds[i];
    return null;
  }
  return { n, p50: upper(.5), p95: upper(.95), overflow: bins[bounds.length] };
}

function group(groups, key) {
  return groups[key] ||= { total: 0, pending: 0, success: 0, failed: 0, aborted: 0,
    sampled: 0, valid: 0, missing: 0, invalidStage: 0, dropped: 0, unsampled: 0, retries: 0, bins: Object.create(null) };
}

let active;
function stop(session, reason) {
  if (active !== session) return;
  active = undefined;
  session.reason = reason;
  clearTimeout(session.timer);
  session.windows.clear();
  session.taken.clear();
}

function current() {
  if (!active) return;
  const age = performance.now() - active.start;
  const now = Date.now();
  const wall = now - active.wall;
  // Even a small backward step could re-open a previously reported window.
  if (![wall, age].every(Number.isFinite) || now < active.checkedAt || age < active.age ||
      Math.abs(wall - age) > 5000) return stop(active, "clock");
  if (age >= active.ttl || wall >= active.ttl) return stop(active, "expired");
  active.checkedAt = now;
  active.age = age;
  return active;
}

// Merge bucket counts, never percentiles. Keep polling and background work
// out of the four foreground HTTP families used to select comparable windows.
const auxiliary = new Set(["chat.plan", "chat.batch", "chat.settled", "note.prepare",
  "chat.poll", "chat.list", "note.poll", "note.list"]);
function merge(target, { bins, ...counts }) {
  for (const name of Object.keys(counts)) target[name] += counts[name];
  for (const [key, values] of Object.entries(bins)) {
    const merged = target.bins[key] ||= new Uint32Array(values.length);
    for (let i = 0; i < values.length; i++) merged[i] += values[i];
  }
}

function describe({ bins, ...counts }) {
  const stats = Object.fromEntries(metrics.map(name => [name, distribution(bins[name])]));
  return { ...counts, coverage: counts.total ? counts.valid / counts.total : null,
    loss: !!(counts.dropped || counts.missing || counts.invalidStage || Object.values(stats).some(s => s?.overflow)), metrics: stats };
}

function snapshot(session, selected) {
  if (current() !== session) return null;
  const now = session.checkedAt;
  const windows = [];
  for (const [start, data] of session.windows) {
    if (selected !== undefined && selected !== start) continue;
    const groups = {}, totals = Object.create(null);
    let pending = 0;
    for (const [key, row] of Object.entries(data)) {
      pending += row.pending;
      groups[key] = describe(row);
      if (!auxiliary.has(key)) merge(group(totals, key.split(".")[0]), row);
    }
    const business = Object.fromEntries(Object.entries(totals).map(([key, row]) => [key, describe(row)]));
    const closed = start >= session.wall && start + windowMs <= now && !pending;
    // Worker/poll losses invalidate evidence without inflating foreground traffic.
    const lost = new Set(Object.keys(groups).filter(key => groups[key].loss).map(key => key.split(".")[0]));
    const incomplete = ["login", "chat", "schedule", "note"].filter(key => !business[key]?.valid || lost.has(key));
    windows.push({ start, closed, incomplete, loss: lost.size > 0, business, groups });
  }
  return { windowMs, sampleRate: session.sampleRate, units: "ms", percentiles: "upper bounds", windows };
}

// One private, read-only capability for a specific closed slot. Do not build
// all historical histograms on the request thread to retrieve one interval.
// This bounds work and prevents repeat retrieval. It is not an acceptance
// decision: the reviewer must still check stage coverage and sample size.
function takeClosed(session, start) {
  if (active !== session || !Number.isSafeInteger(start)) return null;
  return guard(() => {
    if (current() !== session || start < session.wall ||
        start + windowMs > session.checkedAt || session.taken.has(start)) return null;
    const data = session.windows.get(start);
    if (!data || Object.values(data).some(row => row.pending)) return null;
    session.taken.add(start);
    const result = snapshot(session, start);
    const row = result?.windows[0];
    if (!row?.closed || row.loss || row.incomplete.length || current() !== session) return null;
    return result;
  }) ?? null;
}

// Only an explicit private caller can hold the control. No ambient switch.
// Handles and late completions from an older session cannot access a new one.
function start({ minutes = 60, sampleRate = 0.1 } = {}) {
  if (current()) throw Error("Observation already active");
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440 ||
      !Number.isFinite(sampleRate) || sampleRate < .01 || sampleRate > 1) throw RangeError("Invalid observation limits");
  const session = { generation: Symbol(), start: performance.now(), wall: Date.now(), ttl: minutes * 60_000,
    sampleRate, windows: new Map(), inflight: 0, second: -1, starts: 0, reason: null };
  session.taken = new Set();
  session.checkedAt = session.wall;
  session.age = 0;
  session.timer = setTimeout(() => stop(session, "expired"), session.ttl);
  session.timer.unref();
  active = session;
  return {
    // Full diagnostics stay with the owner. Never pass the owner handle to a reader.
    takeClosed: start => takeClosed(session, start),
    snapshot: () => active === session ? (guard(() => snapshot(session)) ?? null) : null,
    stop: () => stop(session, "manual"),
    get reason() { return session.reason; }
  };
}

// Diagnostics must not fail a write, a response or a cost settlement.
function guard(work) {
  if (!active) return;
  try { return work(); }
  catch { if (active) stop(active, "fault"); }
}

function begin(route, isRetry = false) {
  return guard(() => {
    const key = routes.get(route);
    if (!key || !current()) return;
    const second = Math.floor(active.age / 1000);
    if (active.second !== second) { active.starts = 0; active.second = second; }
    if (++active.starts > maxStartsPerSecond) return stop(active, "rate");
    const start = Math.floor(active.checkedAt / windowMs) * windowMs;
    if (!active.windows.has(start)) active.windows.set(start, Object.create(null));
    const row = group(active.windows.get(start), key);
    row.total++; row.pending++;
    if (isRetry && (route === "study.plan" || route === "study.batch")) row.retries++;
    let selection = "unsampled";
    if (active.sampleRate === 1 || Math.random() < active.sampleRate) {
      if (active.inflight < maxConcurrent) { selection = "sampled"; active.inflight++; }
      else selection = "dropped";
    }
    row[selection]++;
    return { generation: active.generation, start, key, selection,
      times: selection === "sampled" ? Object.create(null) : null };
  });
}

function add(ticket, name, ms) {
  if (!ticket?.times || ticket.generation !== active?.generation || !metrics.includes(name)) return;
  ticket.times[name] = (ticket.times[name] ?? 0) + (Number.isFinite(ms) && ms >= 0 ? ms : NaN);
}

function finish(ticket, code, duration) {
  if (!ticket || ticket.generation !== active?.generation) return;
  guard(() => {
    if (!current()) return;
    const { start, key, selection, times } = ticket;
    ticket.generation = null;
    ticket.times = null;
    const groups = active.windows.get(start);
    let row = groups[key];
    row.pending--;
    if (key === "chat.send" && code === 202) {
      row.total--; row[selection]--;
      if (!row.total) delete groups[key];
      row = group(groups, "chat.accepted");
      row.total++; row[selection]++;
    }
    if (times) active.inflight--;
    if (code === 499) { row.aborted++; return; }
    if (!Number.isInteger(code) || code < 200 || code >= 400) { row.failed++; return; }
    row.success++;
    if (!times) return;
    if (!Number.isFinite(duration) || duration < 0) { row.missing++; return; }
    row.valid++;
    record(row, "total", duration);
    for (const name of Object.keys(times)) {
      if (!Number.isFinite(times[name])) row.invalidStage++;
      else if (name !== "total") record(row, name, times[name]);
    }
  });
}

// Count only durable results from jobs created during this session. These are
// completion-window observations, never a denominator for all submitted jobs.
function settled(created, completed, code) {
  guard(() => {
    // completed is assigned before the durable update. Use the observed
    // post-commit instant for BOTH bucket assignment and end-to-end duration.
    if (!current() || !Number.isFinite(created) || created < active.wall ||
        !Number.isFinite(completed) || completed < created || completed > active.checkedAt) return;
    const ticket = begin("study.settled");
    if (ticket) finish(ticket, code, active.checkedAt - created);
  });
}

const templates = [...new Set([...routes.keys()].map(route => route.split(" ")[1]).filter(Boolean))];
module.exports = { start, begin, add, finish, guard, settled, templates: Object.freeze(templates), get enabled() { return !!active; } };
