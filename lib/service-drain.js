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
  function stop({ server, closeStreams, workers, store }) {
    if (shutdown) return shutdown;
    stopping = true;
    // Promises waiting on unref'ed timers do not by themselves keep Node alive.
    const keepAlive = setInterval(() => {}, 30000);
    shutdown = Promise.resolve().then(async () => {
      const closed = new Promise(resolve => server.close(resolve));
      closeStreams();
      // HTTP completion includes the application promise even on client disconnect.
      await Promise.allSettled([...requests]);
      server.closeIdleConnections?.();
      // Stop workers before awaiting their provider calls. Interruption can be
      // required for the provider to settle. Never truncate a settlement on a timer.
      const results = await Promise.allSettled(workers.map(fn => Promise.resolve().then(fn)));
      await closed;
      await flush(store);
      if (results.some(item => item.status === "rejected")) throw Error("Worker shutdown incomplete");
    }).finally(() => clearInterval(keepAlive));
    return shutdown;
  }
  return { request, track, later, stop, flush, get stopping() { return stopping; },
    get busy() { return requests.size + background.size > 0; } };
}

module.exports = { createServiceDrain };
