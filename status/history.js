"use strict";
const { services, INTERVAL, DAY, SLOW } = require("./monitor");
const HALF = DAY / 48;
const periods = {
  live: [INTERVAL, 60],
  day: [HALF, 48],
  week: [6 * HALF, 56],
  month: [DAY / 2, 60],
  quarter: [DAY, 90],
};
const rank = ["unknown", "ok", "slow", "down"];
const worst = (a, b) => (rank.indexOf(a) >= rank.indexOf(b) ? a : b);
const blank = () => ({ state: "unknown", checked: 0, down: 0, total: 0, timed: 0 });
function merge(bucket, row) {
  if (!row) return;
  bucket.state = worst(bucket.state, row.state);
  for (const key of ["checked", "down", "total", "timed"]) bucket[key] += row[key];
}
const mean = (b) => (b.timed ? Math.round(b.total / b.timed) : null);

// Read new observations once, even when many visitors switch ranges.
// Compact older samples in memory and rebuild from SQLite after a restart.
function history(db) {
  const halfHours = new Map(),
    recent = new Map(),
    open = new Map();
  let events = [],
    last = 0,
    first = 0,
    current = {};
  const query = db.prepare("SELECT * FROM samples WHERE t > ? ORDER BY t");
  function end(key, at, lost = false) {
    const event = open.get(key);
    if (!event) return;
    event.end = at;
    event.lost = lost;
    open.delete(key);
  }
  function append(t, sample) {
    const boundary = Math.floor(t / HALF) * HALF;
    const group = halfHours.get(boundary) || {};
    halfHours.set(boundary, group);
    if (t - last > 2 * INTERVAL) for (const key of open.keys()) end(key, last, true);
    const tick = {};
    for (const key of services) {
      const { state, ms } = sample[key];
      tick[key] = {
        state,
        checked: +(state !== "unknown"),
        down: +(state === "down"),
        total: ms || 0,
        timed: +(ms > 0),
      };
      merge((group[key] ||= blank()), tick[key]);
      if (open.get(key)?.state !== state) {
        end(key, state === "unknown" ? last : t, state === "unknown");
        if (state === "down" || state === "slow") {
          const event = { key, state, start: t, end: null };
          events.push(event);
          open.set(key, event);
        }
      }
    }
    recent.set(Math.floor(t / INTERVAL) * INTERVAL, tick);
    if (recent.size > 60) recent.delete(recent.keys().next().value);
    first ||= t;
    last = t;
    current = sample;
  }

  function read(range, now = Date.now()) {
    if (!Object.hasOwn(periods, range)) throw Error("Unknown period");
    for (const { t, payload } of query.iterate(Math.max(last, now - 91 * DAY)))
      append(t, JSON.parse(payload));
    for (const t of halfHours.keys()) {
      if (t >= now - 91 * DAY) break;
      halfHours.delete(t);
    }
    events = events.filter((e) => !e.end || e.end >= now - 90 * DAY);
    const stale = !last || now - last > 2 * INTERVAL;
    const [width, size] = periods[range];
    const offset = 8 * 3600_000; // calendar boundaries in Asia/Shanghai
    const anchor = !stale && range === "live" ? last : now;
    const until = (Math.floor((anchor + offset) / width) + 1) * width - offset;
    const from = until - size * width;
    const bins = Array.from({ length: (until - from) / width }, (_, i) => from + i * width);
    const source = range === "live" ? recent : halfHours;
    const rows = services.map((key) => {
      const total = blank();
      const bars = bins.map((t) => {
        const b = blank();
        for (let x = t; x < t + width; x += Math.min(HALF, width)) merge(b, source.get(x)?.[key]);
        merge(total, b);
        return [b.state, mean(b), b.checked, b.down];
      });
      return {
        key,
        state: stale ? "unknown" : current[key].state,
        ms: stale ? null : current[key].ms,
        checked: total.checked,
        down: total.down,
        average: mean(total),
        bars,
      };
    });
    const maintenance = db
      .prepare("SELECT start, end, zh, en FROM maintenance WHERE end >= ? ORDER BY start DESC LIMIT 100")
      .all(now - DAY * 90);
    const state = rows.some((r) => r.state === "down")
      ? "down"
      : rows.some((r) => r.state === "slow")
        ? "slow"
        : rows.every((r) => r.state === "ok")
          ? "ok"
          : "unknown";
    return {
      now,
      first,
      last,
      stale,
      state,
      slow: SLOW,
      bins,
      width,
      rows,
      maintenance,
      incidents: events
        .slice(-200)
        .reverse()
        .map((e) => (stale && !e.end ? { ...e, lost: true, end: last } : e)),
      truncated: events.length > 200,
    };
  }
  return read;
}
module.exports = { history, periods };
