"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const observer = require("../lib/performance-observation");
const { compareWindows } = require("../scripts/review-storage-windows");
const slot = 30 * 60000;
const routes = [
  ["POST /api/auth/login", "auth", "session"],
  ["POST /api/courses/:id/chat", "provider", "firstDelta"],
  ["POST /api/schedule/import"], ["POST /api/courses/:id/notes"]
];

function pair(t) {
  let age = 0;
  t.mock.method(Date, "now", () => slot + age);
  t.mock.method(performance, "now", () => age);
  const control = observer.start({ minutes: 95, sampleRate: 1 });
  t.after(() => control.stop());
  for (const size of [2, 4]) {
    for (const [route, ...stages] of routes) {
      for (let n = 0; n < size; n++) {
        const ticket = observer.begin(route);
        for (const stage of ["queue", "save", ...stages]) observer.add(ticket, stage, n);
        observer.finish(ticket, 200, n + 1);
      }
    }
    observer.finish(observer.begin(routes[0][0]), 401, 1);
    observer.finish(observer.begin(routes[1][0]), 499, 1);
    if (size === 2) for (let i = 0; i < 15; i++) observer.finish(observer.begin("GET /api/courses/:id/study-jobs/:id"), 200, 1);
    age += slot;
  }
  return [slot * 2, slot].map(start => ({ start, interference: false, mode: "local", zone: "UTC",
    commit: "a".repeat(40), summary: control.takeClosed(start) }));
}

test("offline comparison checks traffic order without polls and separates missing metrics from zero", t => {
  const [high, normal] = pair(t);
  high.summary.windows[0].internal = "test-private";
  high.summary.windows[0].business.chat.metrics.provider.tag = "test-private";
  const result = compareWindows(high, normal, 2);
  assert.equal(result.comparable, true);
  assert.equal(result.peak.volume, 18);
  assert.equal(result.ordinary.volume, 10);
  assert.equal(result.peak.business.login.failed, 1);
  assert.equal(result.peak.business.chat.aborted, 1);
  assert.equal(result.ordinary.business.note.metrics.queue.p50, 0);
  assert.equal(result.ordinary.business.note.metrics.provider, null);
  assert.doesNotMatch(JSON.stringify(result), /test-private/);
  assert.equal(compareWindows(normal, high, 2).comparable, false);
  assert.equal(compareWindows(high, normal, 3).comparable, false);
  assert.equal(compareWindows(high, normal).comparable, false);
});

test("offline comparison withholds incomplete, interrupted or mismatched windows", t => {
  const [high, normal] = pair(t);
  for (const change of [
    e => { e.zone = "unknown"; }, e => { e.commit = "b".repeat(40); }, e => { e.mode = "dynamodb"; },
    e => { e.interference = true; }, e => { delete e.interference; }, e => { e.summary.sampleRate = .1; },
    e => { e.summary.windowMs--; }, e => { e.start = e.summary.windows[0].start = normal.start; }
  ]) {
    const copy = structuredClone(high);
    change(copy);
    assert.equal(compareWindows(copy, normal, 2).comparable, false);
  }
  for (const change of [
    s => { s.closed = false; }, s => { s.loss = true; }, s => { s.incomplete.push("login"); },
    s => { s.business.note.pending++; }, s => { s.business.chat.total++; }, s => { s.business.chat.valid--; },
    s => { s.business.login.metrics.auth = null; }, s => { s.business.chat.metrics.firstDelta.n = 1; },
    s => { s.business.note.metrics.save.overflow = 1; }, s => { s.business.schedule.metrics.queue.p95 = NaN; }
  ]) {
    const copy = structuredClone(high);
    change(copy.summary.windows[0]);
    assert.equal(compareWindows(copy, normal, 2).comparable, false);
  }
  assert.equal(compareWindows(null, normal, 2).comparable, false);
});
