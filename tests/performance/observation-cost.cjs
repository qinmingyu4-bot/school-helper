"use strict";
// Non-gating microbenchmark for the hooks, not a load test or HTTP latency.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { performance } = require("node:perf_hooks");
const observation = require("../../lib/performance-observation");
const hooks = require("../../lib/observation-hooks");

if (require.main !== module || process.argv.length !== 2) {
  throw Error("Run standalone");
}
const denied = () => { throw Error("No external traffic"); };
global.fetch = require("node:net").Socket.prototype.connect = denied;
const fixture = [
  ["POST", "/api/auth/login"], ["GET", "/api/courses/synthetic/messages"],
  ["POST", "/api/schedule/manage"], ["PUT", "/api/courses/synthetic/notes/page"]
].map(([method, url]) => ({ method, url }));
const count = 1024, rounds = 12;
async function fakeStorage() {
  const read = hooks.timer("query");
  await Promise.resolve();
  read?.();
  const save = hooks.timer("save");
  await Promise.resolve();
  save?.();
  return 1;
}
async function measure(rate) {
  const session = rate ? observation.start({ sampleRate: rate }) : null;
  try {
    const started = performance.now();
    let finished = 0;
    for (let i = 0; i < count; i++) {
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setHeader = () => {};
      finished += await hooks.request(fixture[i % 4], res, fakeStorage);
      res.emit("finish");
      res.emit("close");
    }
    const us = (performance.now() - started) * 1000 / count;
    assert.equal(finished, count);
    if (session) {
      const rows = session.snapshot().windows.flatMap(w => Object.values(w.business));
      assert.equal(rows.reduce((n, row) => n + row.total, 0), count);
      assert.ok(rows.every(row => !row.pending && !row.loss && row.success === row.total));
    }
    return us;
  } finally { session?.stop(); }
}
async function main() {
  const modes = { off: 0, tenPercent: .1, all: 1 };
  const samples = { off: [], tenPercent: [], all: [] };
  const order = Object.keys(modes);
  for (let i = -3; i < rounds; i++) {
    for (const mode of order) {
      const us = await measure(modes[mode]);
      if (i >= 0) samples[mode].push(us);
    }
    order.push(order.shift());
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    return +((sorted[mid - 1] + sorted[mid]) / 2).toFixed(3);
  };
  const summary = Object.fromEntries(Object.entries(samples).map(([mode, values]) =>
    [mode, { median: median(values), pairedDelta: median(values.map((x, i) => x - samples.off[i])) }]));
  console.log(JSON.stringify({ synthetic: true, unit: "microseconds per operation", count, rounds, summary }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
