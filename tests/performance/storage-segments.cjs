"use strict";
// Synthetic fixture only. These probes are installed in the standalone baseline
// process, never in the app. No file, network, HTTP request or log inputs.
const { AsyncLocalStorage } = require("node:async_hooks");
const { performance } = require("node:perf_hooks");

const flows = ["session", "message", "schedule", "note"];

function aggregate(stats, limit = 128) {
  const buckets = new Map(flows.map(name => [name, {
    total: 0, failed: 0, missing: 0, overflow: 0, totalMs: [], queuedMs: [], savedMs: []
  }]));
  function record(name, ok, totalMs, queuedMs, savedMs) {
    const entry = buckets.get(name);
    if (!entry) throw Error("Unknown fixture operation");
    entry.total++;
    if (!ok) { entry.failed++; return; }
    if (![totalMs, queuedMs, savedMs].every(x => Number.isFinite(x) && x >= 0)) {
      entry.missing++;
      return;
    }
    if (entry.totalMs.length >= limit) { entry.overflow++; return; }
    entry.totalMs.push(totalMs);
    entry.queuedMs.push(queuedMs);
    entry.savedMs.push(savedMs);
  }
  function summary() {
    const distribution = xs => xs.length ? stats(xs) : null;
    return Object.fromEntries([...buckets].map(([name, b]) => [name, {
      total: b.total, failed: b.failed, missing: b.missing, overflow: b.overflow,
      valid: b.totalMs.length, coverage: b.total ? b.totalMs.length / b.total : null,
      operation: distribution(b.totalMs), queue: distribution(b.queuedMs), save: distribution(b.savedMs)
    }]));
  }
  return { record, summary };
}

// Awaited operations can each issue several local writes. Attribute summed
// queue and save times to that operation. They are not wall-time components
// that can be added or subtracted from other percentiles.
function observe(trace, store, report) {
  const context = new AsyncLocalStorage();
  // Count the durable wait per caller. Several waits may share one physical save.
  const method = store.waitForCommit ? "waitForCommit" : "save";
  const storage = trace.storage, save = store[method];
  trace.storage = function(work, queuedAt) {
    const sample = context.getStore();
    if (sample && queuedAt !== undefined) {
      sample.wait += performance.now() - queuedAt;
      sample.queued++;
    }
    return storage.call(this, work, queuedAt);
  };
  store[method] = async function(...args) {
    const sample = context.getStore(), start = performance.now();
    const result = await save.apply(this, args);
    if (sample) {
      sample.saved += performance.now() - start;
      sample.writes++;
    }
    return result;
  };
  return {
    run(name, work) {
      const sample = { wait: 0, saved: 0, queued: 0, writes: 0 };
      return context.run(sample, async () => {
        const start = performance.now();
        let ok = false;
        try {
          const result = await work();
          ok = true;
          return result;
        } finally {
          report.record(name, ok, performance.now() - start,
            sample.queued ? sample.wait : null, sample.writes ? sample.saved : null);
        }
      });
    },
    close() {
      trace.storage = storage;
      store[method] = save;
      context.disable();
    }
  };
}
module.exports = { aggregate, observe };
