"use strict";
// Compatibility hooks for the local-storage release. No account/request objects
// are stored in this context. Only the fixed route template reaches the counters.
const { AsyncLocalStorage } = require("node:async_hooks");
const { performance } = require("node:perf_hooks");
const counters = require("./performance-observation");
const scope = new AsyncLocalStorage();
const routes = counters.templates.map(name => [name, new RegExp("^" + name.replaceAll(":id", "[^/]+") + "$")]);

function open(route, retry) {
  const ticket = counters.begin(route, retry);
  if (ticket) return { ticket, start: performance.now() };
}

function close(ctx, status) {
  if (ctx.done) return;
  ctx.done = true;
  counters.guard(() => counters.finish(ctx.ticket, ctx.failure || status, performance.now() - ctx.start));
}

function request(req, res, work) {
  if (!counters.enabled) return work();
  const ctx = counters.guard(() => {
    const path = req.url.split("?", 1)[0];
    const match = routes.find(([, pattern]) => pattern.test(path));
    if (!match) return;
    const entry = open(req.method + " " + match[0]);
    if (!entry) return;
    res.once("finish", () => close(entry, res.statusCode));
    res.once("close", () => close(entry, res.writableFinished ? res.statusCode : 499));
    return entry;
  });
  // Application work is never inside the diagnostic catch or retried on error.
  return ctx ? scope.run(ctx, work) : work();
}

function outcome(status) {
  if (!counters.enabled) return;
  const ctx = scope.getStore();
  if (ctx && !ctx.done && Number.isInteger(status) && status >= 400) ctx.failure = status;
}

function timer(name) {
  if (!counters.enabled) return;
  const ticket = scope.getStore()?.ticket;
  if (!ticket?.times) return;
  return counters.guard(() => {
    const start = performance.now();
    return () => counters.guard(() => counters.add(ticket, name, performance.now() - start));
  });
}

function firstDelta() {
  if (!counters.enabled) return;
  const ctx = scope.getStore();
  if (!ctx?.ticket.times || ctx.delta) return;
  ctx.delta = true;
  counters.guard(() => counters.add(ctx.ticket, "firstDelta", performance.now() - ctx.start));
}

// Capture once at dispatch. A stream can finish outside its original async context.
// Exclude the provider receipt write, as it is local storage time.
function provider() {
  if (!counters.enabled) return;
  const ticket = scope.getStore()?.ticket;
  if (!ticket?.times) return;
  return counters.guard(() => {
    const start = performance.now();
    let headers, paused, ended = false;
    return {
      received() { counters.guard(() => { headers = performance.now(); }); },
      resume() { counters.guard(() => { paused = performance.now() - headers; }); },
      end() {
        if (ended) return;
        ended = true;
        counters.guard(() => {
          if (headers !== undefined) counters.add(ticket, "headers", headers - start);
          counters.add(ticket, "provider", performance.now() - start - (paused ?? 0));
        });
      }
    };
  });
}

function detached(work) {
  return scope.getStore() ? scope.exit(work) : work();
}

function worker(route, work, retry = false, createdAt, startedAt) {
  if (!counters.enabled) return work();
  const ctx = counters.guard(() => {
    const entry = open(route, retry);
    if (entry && !retry && route === "study.plan") {
      const wait = Date.parse(startedAt) - Date.parse(createdAt);
      if (Number.isFinite(wait) && wait >= 0) counters.add(entry.ticket, "jobQueue", wait);
    }
    return entry;
  });
  if (!ctx) return detached(work);
  return scope.run(ctx, async () => {
    try { return await work(); }
    catch (error) { outcome(500); throw error; }
    finally { close(ctx, 200); }
  });
}

function settled(createdAt, completedAt, status) {
  if (counters.enabled) counters.guard(() => counters.settled(Date.parse(createdAt), Date.parse(completedAt), status));
}

module.exports = { request, outcome, timer, firstDelta, provider, detached, worker, settled };
