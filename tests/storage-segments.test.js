"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregate, observe } = require("./performance/storage-segments.cjs");
const { performance } = require("node:perf_hooks");

const stats = xs => ({ n: xs.length, max: Math.max(...xs) });

test("a real zero differs from a missing measurement and an empty bucket", () => {
  const meter = aggregate(stats);
  meter.record("session", true, 1, 0, 1);
  meter.record("session", true, 2, null, 1);
  meter.record("session", true, NaN, 1, 1);
  meter.record("session", true, 3, 1, -1);
  meter.record("session", false, 4, 2, null);
  const { session, note } = meter.summary();
  assert.deepEqual(session, {total:5, failed:1, missing:3, overflow:0, valid:1, coverage:.2,
    operation:{n:1,max:1}, queue:{n:1,max:0}, save:{n:1,max:1}});
  assert.equal(note.coverage, null);
  assert.equal(note.operation, null);
});

test("bounded summaries report dropped samples and reject arbitrary labels", () => {
  const meter = aggregate(stats, 2);
  assert.throws(() => meter.record("private-id", true, 2, 1, 1), /^Error: Unknown fixture operation$/);
  for (const time of [1, 2, 1000]) meter.record("message", true, time, 0, time);
  const report = meter.summary();
  assert.equal(report.message.overflow, 1);
  assert.equal(report.message.valid, 2);
  assert.equal(report.message.total, 3);
  assert.equal(report.message.coverage, 2/3);
  assert.doesNotMatch(JSON.stringify(report), /private-id|1000/);
});

test("concurrent writes keep their attribution, errors and results, then detach", async () => {
  const storage = work => work();
  const save = async value => value;
  const trace = { storage }, store = { save };
  const meter = aggregate(stats);
  const observer = observe(trace, store, meter);
  const write = value => trace.storage(() => store.save(value), performance.now());
  try {
    const [a, b] = await Promise.all([
      observer.run("message", async () => { await write("private-content"); return write("private-a"); }),
      observer.run("note", () => trace.storage(() => "private-b"))
    ]);
    assert.equal(a, "private-a");
    assert.equal(b, "private-b");
    const failure = new Error("private-failure");
    await assert.rejects(observer.run("schedule", async () => { throw failure; }), e => e === failure);
    await write("outside");
    const report = meter.summary();
    assert.equal(report.message.valid, 1);
    assert.equal(report.note.missing, 1);
    assert.equal(report.note.save, null);
    assert.equal(report.schedule.failed, 1);
    assert.equal(report.session.total, 0);
    assert.doesNotMatch(JSON.stringify(report), /private|outside/);
  } finally { observer.close(); }
  assert.equal(store.save, save);
  assert.equal(trace.storage, storage);
});
