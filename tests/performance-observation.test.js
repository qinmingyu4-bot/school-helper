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

test("small backward wall and monotonic steps cannot reopen or amend a closed window", t => {
  let wall = slot, mono = 0;
  t.mock.method(Date, "now", () => wall);
  t.mock.method(performance, "now", () => mono);
  for (const key of ["wall", "monotonic"]) {
    const control = run(t);
    observer.finish(observer.begin(login), 200, 8);
    wall += slot + 10;
    mono += slot + 10;
    const read = control.snapshot().windows[0];
    assert.equal(read.closed, true);
    wall += key === "wall" ? -20 : 10;
    mono += key === "wall" ? 10 : -20;
    assert.equal(observer.begin(login), undefined);
    assert.equal(control.reason, "clock");
    assert.equal(control.snapshot(), null);
    assert.equal(read.business.login.total, 1);
    wall = slot * 3;
    mono = slot * 2;
  }
});

test("a lost worker sample disqualifies evidence without changing foreground volume", t => {
  const advance = clock(t);
  const control = run(t);
  for (const route of [login, chat, "GET /api/schedule/items", "PUT /api/courses/:id/notes/:id"]) {
    observer.finish(observer.begin(route), 200, 20);
  }
  const attempts = Array.from({ length: 129 }, () => observer.begin("study.batch"));
  for (const attempt of attempts) observer.finish(attempt, 200, 8);
  advance(slot);
  const [w] = control.snapshot().windows;
  assert.equal(w.closed, true);
  assert.equal(w.business.chat.total, 1);
  assert.equal(w.business.chat.loss, false);
  assert.equal(w.groups["chat.batch"].dropped, 1);
  assert.equal(w.loss, true);
  assert.deepEqual(w.incomplete, ["chat"]);
});

test("the durable settlement and duration include a save spanning two observation windows", t => {
  const advance = clock(t);
  const control = run(t);
  advance(slot + 10);
  // Created 22ms before the boundary, stamped 10ms before, durable 10ms after.
  observer.settled(2 * slot - 22, 2 * slot - 10, 200);
  const [w] = control.snapshot().windows;
  assert.equal(w.start, 2 * slot);
  assert.equal(w.groups["chat.settled"].metrics.total.p95, 32);
});

test("a 60 minute lifetime cannot provide two complete slots before expiry", t => {
  let elapsed = 0;
  t.mock.method(Date, "now", () => slot + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  for (const minutes of [60, 95]) {
    for (const start of [0, 1, 999, 130000, 900000, slot - 1]) {
      elapsed = start;
      const ctl = run(t, { minutes });
      for (let i = 0; i < minutes; i++) {
        observer.finish(observer.begin(login), 200, 2);
        elapsed += 60000;
      }
      elapsed--;
      const closed = ctl.snapshot().windows.filter(w => w.closed).length;
      assert.ok(minutes === 60 ? closed === 1 : closed >= 2);
      elapsed++;
      assert.equal(ctl.snapshot(), null);
      assert.equal(ctl.reason, "expired");
    }
  }
});

test("private read accepts only the complete case across 128 combinations", t => {
  const routes = [login, chat, "POST /api/schedule/manage", "PUT /api/courses/:id/notes/:id"];
  let wall, mono;
  t.mock.method(Date, "now", () => wall);
  t.mock.method(performance, "now", () => mono);
  let accepted = 0;
  for (let mask = 0; mask < 128; mask++) {
    // Bits: partial start, four missing successes, worker loss, backward clock.
    wall = slot + (mask & 1);
    mono = 0;
    const control = observer.start({ sampleRate: 1, minutes: 90 });
    try {
      routes.forEach((route, i) => {
        observer.finish(observer.begin(route), mask & (2 << i) ? 500 : 200, 10);
      });
      const pending = observer.begin(chat);
      if (mask & 32) {
        const tasks = Array.from({ length: 129 }, () => observer.begin("study.batch"));
        tasks.forEach(task => observer.finish(task, 200, 1));
      }
      wall += slot;
      mono += slot;
      assert.equal(control.takeClosed(slot), null);
      observer.finish(pending, 500, 1);
      if (mask & 64) wall--;
      const result = control.takeClosed(slot);
      if (result) accepted++;
      assert.equal(Boolean(result), mask === 0, "combination " + mask);
      assert.equal(control.takeClosed(slot), null);
    } finally { control.stop(); }
    assert.equal(control.snapshot(), null);
  }
  assert.equal(accepted, 1);
});

test("expiry during private read suppresses delivery even when assembly started in time", t => {
  let wall = slot, calls = 0;
  t.mock.method(Date, "now", () => {
    // Enforce the deadline even if a synchronous summary crosses it.
    if (wall === 3 * slot - 1 && ++calls === 3) wall++;
    return wall;
  });
  t.mock.method(performance, "now", () => wall - slot);
  const ctl = run(t);
  for (const route of [login, chat, "POST /api/schedule/manage", "PUT /api/courses/:id/notes/:id"]) {
    observer.finish(observer.begin(route), 200, 1);
  }
  wall = 3 * slot - 1;
  assert.equal(ctl.takeClosed(slot), null);
  assert.equal(ctl.reason, "expired");
});

test("late cancellation unblocks one private read without adding a successful latency", t => {
  const advance = clock(t);
  const control = run(t);
  for (const route of [login, chat, "POST /api/schedule/manage", "GET /api/courses/:id/notes/:id"]) {
    observer.finish(observer.begin(route), 200, 4);
  }
  const active = observer.begin(chat);
  advance(slot);
  assert.equal(control.takeClosed(slot), null);
  observer.finish(active, 499, 400);
  observer.finish(active, 200, 401);
  const [window] = control.takeClosed(slot).windows;
  const row = window.business.chat;
  assert.equal(row.total, 2);
  assert.equal(row.pending, 0);
  assert.equal(row.aborted, 1);
  assert.equal(row.success, 1);
  assert.equal(row.metrics.total.n, 1);
  assert.equal(row.metrics.total.p95, 4);
  assert.equal(control.takeClosed(slot), null);
});
