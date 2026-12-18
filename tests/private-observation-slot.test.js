"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { openSlot } = require("../scripts/private-observation-slot");
const observer = require("../lib/performance-observation");
const slot = 1800000;

function clock(t) {
  let now = slot - 1000;
  t.mock.method(Date, "now", () => now);
  t.mock.method(performance, "now", () => now);
  return value => { now = value; };
}

function issue(t) {
  const operator = new AbortController();
  t.after(() => operator.abort());
  const reader = openSlot({ signal: operator.signal, start: slot, sampleRate: 1 });
  return { operator, reader };
}

function sample() {
  for (const route of ["POST /api/auth/login", "POST /api/courses/:id/chat",
    "POST /api/schedule/import", "POST /api/courses/:id/notes"]) {
    const ticket = observer.begin(route);
    observer.finish(ticket, 200, 9);
  }
}

test("only the nominated half hour is available once, with no operator handle or full snapshot", t => {
  const move = clock(t);
  assert.equal(observer.enabled, false);
  const { reader } = issue(t);
  assert.deepEqual(Object.keys(reader), ["read"]);
  assert.ok(Object.isFrozen(reader));
  sample();
  move(slot);
  sample();
  assert.equal(reader.read(), null);
  move(slot * 2 + 1);
  sample();
  const summary = reader.read();
  assert.equal(summary.windows.length, 1);
  assert.equal(summary.windows[0].start, slot);
  assert.equal(summary.windows[0].business.login.total, 1);
  assert.equal(reader.read(), null);
  assert.equal(observer.enabled, false);
});

test("controller abort, expiry and late readers are isolated across sessions", t => {
  const move = clock(t);
  const first = issue(t);
  first.operator.abort();
  assert.equal(observer.enabled, false);
  const next = issue(t);
  assert.equal(first.reader.read(), null);
  assert.equal(observer.enabled, true);
  move(slot);
  sample();
  move(slot * 2 + 300000);
  assert.equal(next.reader.read(), null);
  assert.equal(observer.enabled, false);
});

test("late, excessively early, unaligned and unowned slots cannot start", t => {
  const move = clock(t);
  const args = { start: slot, sampleRate: 1, signal: new AbortController().signal };
  for (const override of [{ start: slot + 1 }, { start: slot * 2 }, { signal: null },
    { sampleRate: undefined }, { sampleRate: 0 }, { signal: AbortSignal.abort() }]) {
    assert.throws(() => openSlot({ ...args, ...override }));
    assert.equal(observer.enabled, false);
  }
  move(slot + 1);
  assert.throws(() => openSlot(args));
  assert.equal(observer.enabled, false);
});

test("pending requests discard the whole slot, a late finish never amends it", t => {
  const move = clock(t);
  const { reader } = issue(t);
  move(slot);
  sample();
  const pending = observer.begin("POST /api/auth/login");
  move(slot * 2);
  assert.equal(reader.read(), null);
  assert.equal(observer.enabled, false);
  observer.finish(pending, 200, 10);
  assert.equal(reader.read(), null);
});

test("read exceeding rehearsal budget stops and discards instead of retrying", t => {
  const move = clock(t);
  const start = observer.start;
  t.mock.method(observer, "start", options => {
    const control = start(options);
    const read = control.takeClosed;
    control.takeClosed = time => {
      const result = read(time);
      assert.ok(result);
      move(slot * 2 + 6);
      return result;
    };
    return control;
  });
  const { reader } = issue(t);
  move(slot);
  sample();
  move(slot * 2);
  assert.equal(reader.read(), null);
  assert.equal(observer.enabled, false);
});
