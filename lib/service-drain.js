"use strict";

// Response completion is not completion of usage persistence or background work.
function createServiceDrain() {
  const requests = new Set(), background = new Set();
  let stopping = false, shutdown;
  function follow(set, work) {
    const task = Promise.resolve(work);
    set.add(task);
    const done = () => set.delete(task);
    task.then(done, done);
    return task;
  }
  const track = task => follow(background, task);
  const later = fn => track(new Promise(resolve => setImmediate(resolve)).then(fn));
  function request(res, work) {
    if (stopping) {
      res.writeHead(503, { "connection": "close", "retry-after": "2", "cache-control": "no-store" });
      return res.end();
    }
    return follow(requests, work());
  }
  async function flush(store) {
    // A completed producer can have queued more writes or deferred work.
    for (;;) {
      const writes = store?.pending;
      await Promise.allSettled([...requests, ...background, writes]);
      if (!requests.size && !background.size && store?.pending === writes) return;
    }
  }
  function stop({ server, closeStreams, workers, store, graceMs = 15000, cleanupMs = 15000 }) {
    if (shutdown) return shutdown;
    stopping = true;
    const saveFailures = store?.saveFailures;
    // Keep an explicit upper bound even for stalled handlers or workers.
    // A forced close must never be reported as a successful handover.
    let grace, limit, expired = false;
    const expire = new Promise(resolve => {
      grace = setTimeout(() => {
        expired = true;
        server.closeAllConnections?.();
        resolve();
      }, graceMs);
    });
    const deadline = new Promise((_, reject) => {
      limit = setTimeout(() => reject(Error("Service shutdown incomplete")), graceMs + cleanupMs);
    });
    const drain = async () => {
      const closed = new Promise(resolve => server.close(resolve));
      closeStreams();
      await Promise.race([Promise.allSettled([...requests]), expire]);
      server.closeIdleConnections?.();
      const results = await Promise.allSettled(workers.map(fn => Promise.resolve().then(fn)));
      const closeError = await closed;
      await flush(store);
      if (expired || closeError || store?.lastSaveFailed || store?.saveFailures !== saveFailures || results.some(item => item.status === "rejected")) throw Error("Worker shutdown incomplete");
    };
    shutdown = Promise.race([Promise.resolve().then(drain), deadline]).finally(() => {
      clearTimeout(grace);
      clearTimeout(limit);
    });
    return shutdown;
  }
  return { request, track, later, stop, flush, get stopping() { return stopping; },
    get busy() { return requests.size + background.size > 0; } };
}

module.exports = { createServiceDrain };
