"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const observer = require("../lib/performance-observation");

const login = "POST /api/auth/login", chat = "POST /api/courses/:id/chat";
const slot = 30 * 60_000;
function clock(t) {
  let elapsed = 0;
  t.mock.method(Date, "now", () => slot + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  return delta => { elapsed += delta; };
}
function run(t, options = {}) {
  const control = observer.start({ sampleRate: 1, ...options });
  t.after(() => control.stop());
  return control;
}

test("private controller is opt-in, mutually exclusive and has hard limits", t => {
  assert.equal(observer.enabled, false);
  assert.equal(observer.begin(login), undefined);
  for (const minutes of [0, 1.2, 1441, Infinity, NaN]) assert.throws(() => observer.start({ minutes }), RangeError);
  for (const sampleRate of [0, -1, .009, 1.01, "1", NaN]) assert.throws(() => observer.start({ sampleRate }), RangeError);
  const control = run(t);
  assert.throws(() => observer.start(), /active/);
  assert.equal(observer.begin("POST /api/auth/login?token=secret"), undefined);
  assert.equal(observer.begin("constructor"), undefined);
  control.stop();
  const next = run(t);
  control.stop();
  assert.equal(control.snapshot(), null);
  assert.deepEqual(next.snapshot().windows, []);
  assert.equal(control.reason, "manual");
});

test("counts combine before percentiles, not after, and exclude polls and worker attempts", t => {
  const advance = clock(t);
  const control = run(t, { minutes: 180 });
  for (let i = 0; i < 19; i++) observer.finish(observer.begin(chat), 201, 1);
  observer.finish(observer.begin(chat), 202, 1024);
  observer.finish(observer.begin("study.batch"), 200, 2048);
  observer.finish(observer.begin("GET /api/courses/:id/study-jobs/:id"), 200, 128);
  for (const route of [login, "POST /api/schedule/manage", "PUT /api/courses/:id/notes/:id"]) {
    observer.finish(observer.begin(route), 200, 12);
  }
  const pending = observer.begin(login);
  advance(slot);
  assert.equal(control.snapshot().windows[0].closed, false);
  observer.finish(pending, 200, 1);
  observer.finish(pending, 500, 10);
  observer.finish(observer.begin(chat), 201, 10.1);
  const [first, second] = control.snapshot().windows;
  assert.equal(first.closed, true);
  assert.deepEqual(first.incomplete, []);
  assert.equal(first.business.login.total, 2);
  assert.equal(first.business.chat.total, 20);
  assert.equal(first.groups["chat.accepted"].metrics.total.p95, 1024);
  assert.equal(first.business.chat.metrics.total.p95, 1);
  assert.equal(second.business.chat.metrics.total.p50, 12);
  assert.equal(second.closed, false);
  assert.deepEqual(second.incomplete, ["login", "schedule", "note"]);
  first.groups.login.metrics.total.n = 300;
  assert.equal(control.snapshot().windows[0].groups.login.metrics.total.n, 2);
});

test("partial windows cannot close, lifetime uses both clocks and old tickets stay invalid", t => {
  const advance = clock(t);
  advance(1000);
  const control = run(t, { minutes: 60 });
  const late = observer.begin(login);
  observer.finish(observer.begin(login), 200, 1);
  advance(slot);
  observer.finish(late, 200, slot);
  assert.equal(control.snapshot().windows[0].closed, false);
  const old = observer.begin(chat);
  advance(slot);
  assert.equal(control.snapshot(), null);
  assert.equal(control.reason, "expired");
  const next = run(t);
  observer.finish(old, 202, 10);
  assert.deepEqual(next.snapshot().windows, []);
  Date.now.mock.mockImplementation(() => slot * 4);
  assert.equal(next.snapshot(), null);
  assert.equal(next.reason, "clock");
});

test("missing, real zero, bad durations, summed writes and saturating overflow remain distinct", t => {
  clock(t);
  const control = run(t);
  const ticket = observer.begin(login);
  observer.add(ticket, "queue", 0);
  observer.add(ticket, "save", 2);
  observer.add(ticket, "save", 3);
  observer.add(ticket, "file", -2);
  observer.add(ticket, "private text", 42);
  observer.finish(ticket, 200, 0);
  observer.finish(observer.begin(login), 200, NaN);
  observer.finish(observer.begin(login), 200, 9_000_000);
  const row = control.snapshot().windows[0].groups.login;
  assert.equal(row.valid, 2);
  assert.equal(row.missing, 1);
  assert.equal(row.invalidStage, 1);
  assert.equal(row.loss, true);
  assert.equal(row.metrics.total.p95, null);
  assert.equal(row.metrics.total.overflow, 1);
  assert.equal(row.metrics.queue.p50, 0);
  assert.equal(row.metrics.save.p50, 5);
  assert.equal(row.metrics.file, null);
  assert.equal(row.metrics.headers, null);
  assert.doesNotMatch(JSON.stringify(row), /private text/);
});

test("counts include unsampled and dropped starts, but only sampled successes contribute durations", t => {
  clock(t);
  const control = run(t, { sampleRate: .1 });
  const random = t.mock.method(Math, "random", () => .8);
  observer.finish(observer.begin(login), 200, 12);
  random.mock.mockImplementation(() => .02);
  const tickets = Array.from({ length: 129 }, () => observer.begin(login));
  tickets.forEach(ticket => observer.finish(ticket, 200, 1));
  observer.finish(observer.begin(login), 401, 5);
  observer.finish(observer.begin(login), 499, 5);
  const row = control.snapshot().windows[0].groups.login;
  assert.equal(row.total, 132);
  assert.equal(row.success, 130);
  assert.equal(row.sampled, 130);
  assert.equal(row.unsampled, 1);
  assert.equal(row.dropped, 1);
  assert.equal(row.loss, true);
  assert.equal(row.valid, 128);
  assert.equal(row.metrics.total.n, 128);
  assert.equal(row.coverage, 128 / 132);
  assert.equal(row.total, row.pending + row.success + row.failed + row.aborted);
});

test("rate limit resets on the next second and overload shuts down only observation", t => {
  const advance = clock(t);
  const control = run(t);
  for (let i = 0; i < 2000; i++) observer.finish(observer.begin(login), 200, 1);
  advance(1000);
  for (let i = 0; i < 2000; i++) observer.finish(observer.begin(chat), 200, 1);
  assert.ok(control.snapshot());
  observer.begin(login);
  assert.equal(control.snapshot(), null);
  assert.equal(control.reason, "rate");
  assert.equal(observer.enabled, false);
});

test("settled jobs are attributed to completion, never to acceptance, polling or previous sessions", t => {
  const advance = clock(t);
  const control = run(t, { minutes: 180 });
  advance(slot);
  observer.settled(slot - 1, slot * 2, 200);
  observer.settled(slot + 1, slot, 200);
  observer.settled(slot * 2 - 50, slot * 2, 200);
  observer.settled(slot * 2 - 22, slot * 2, 502);
  const [window] = control.snapshot().windows;
  assert.equal(window.start, slot * 2);
  assert.deepEqual(window.business, {});
  assert.equal(window.groups["chat.settled"].total, 2);
  assert.equal(window.groups["chat.settled"].metrics.total.n, 1);
  assert.equal(window.groups["chat.settled"].failed, 1);
});
