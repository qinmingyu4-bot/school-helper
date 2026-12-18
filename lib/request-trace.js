"use strict";
const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const observation = require("./performance-observation");
const scope = new AsyncLocalStorage();
const elapsed = start => Math.max(0, Math.round((performance.now() - start) * 10) / 10);
const statusOf = value => Number.isInteger(value) && value >= 400 && value < 600 ? value : 500;

// Emit fixed route names only. Never interpolate an ID, query parameter or unknown path.
const patternFor = name => [name, new RegExp("^" + name.replaceAll(":id", "[^/]+") + "$")];
const routes = [
  "/api/courses/:id/study-jobs/:id", "/api/courses/:id/study-jobs", "/api/courses/:id/chat",
  "/api/courses/:id/chat-summary", "/api/courses/:id/messages", "/api/courses/:id/conversations",
  "/api/courses/:id/documents", "/api/courses/:id/learning-loop/:id", "/api/courses/:id", "/api/courses",
  "/api/note-imports/:id", "/api/note-imports", "/api/note-import", "/api/courses/:id/notes/:id",
  "/api/billing", "/api/billing/webhook", "/api/billing/alipay/webhook", "/api/billing/checkout",
  "/api/billing/alipay/checkout", "/api/admin/ai-costs", "/api/admin/usage",
  "/api/me/ai-usage", "/api/me", "/api/auth/login", "/api/auth/register", "/api/auth/logout",
  "/api/creative", "/api/creative/:id", "/api/creative/:id/cancel", "/api/office/assist", "/api/office/import", "/api/office/export",
  "/api/office/:id", "/api/schedule/extract", "/api/schedule/parse-text", "/api/schedule/transcribe",
  "/api/grade-planner/:id", "/api/feedback", "/api/health"
].map(patternFor);
// Extend the observer's allowlist without changing existing diagnostic log labels.
const extra = observation.templates.filter(path => !routes.some(([name]) => name === path)).map(patternFor);
function observedRoute(req, route) {
  if (!route.endsWith("/*")) return route;
  const path = req.url.split("?", 1)[0];
  const fixed = extra.find(([, pattern]) => pattern.test(path));
  return fixed ? req.method + " " + fixed[0] : route;
}
const families = new Set(["admin", "me", "auth", "billing", "alipay", "stripe", "schedule", "courses",
  "office", "creative", "mailbox", "classmates", "community", "grade-planner", "notes"]);
function endpoint(req) {
  const path = req.url.split("?", 1)[0];
  const family = path.split("/", 3)[2];
  const route = routes.find(([, pattern]) => pattern.test(path))?.[0] ||
    (families.has(family) ? "/api/" + family + "/*" : "/api/other");
  return (["GET","HEAD","POST","PUT","PATCH","DELETE"].includes(req.method) ? req.method : "OTHER") + " " + route;
}

function context(route) {
  return { requestId: randomUUID(), route, start: performance.now(), storageMs: 0, storageWaitMs: 0, storageCalls: 0 };
}

// No request, error, provider response or user object ever enters the serialized record.
function emit(ctx, event, fields) {
  if (!ctx || process.env.STUDY_REQUEST_TRACE === "off") return;
  try {
    if (process.stdout.writableNeedDrain) return;
    const { requestId, route, jobId, action, batchId, attemptKind } = ctx;
    console.log(JSON.stringify({ event, at: new Date().toISOString(), requestId, route, jobId, action, batchId, attemptKind, ...fields }));
  } catch { /* A diagnostic sink must not fail a request or change its accounting. */ }
}

function outcome(status) {
  const ctx = scope.getStore();
  if (ctx && status >= 400) ctx.failure = statusOf(status);
}

function complete(ctx, event, status) {
  if (ctx.done) return;
  ctx.done = true;
  const code = ctx.failure || status;
  if (ctx.observation) observation.guard(() => observation.finish(ctx.observation, code, performance.now() - ctx.start));
  if (code < 400 && !ctx.action && !ctx.attemptKind && !ctx.calls &&
      !ctx.storageError && process.env.STUDY_REQUEST_TRACE !== "all") return;
  emit(ctx, event, { status: code, durationMs: elapsed(ctx.start), stage: ctx.stage || "request",
    queueMs: ctx.queueMs, storageMs: Math.round(ctx.storageMs * 10) / 10,
    storageWaitMs: Math.round(ctx.storageWaitMs * 10) / 10, storageCalls: ctx.storageCalls,
    storageError: ctx.storageError });
}

function request(req, res, work) {
  if (!req.url.startsWith("/api/") || process.env.STUDY_REQUEST_TRACE === "off") return work();
  const ctx = context(endpoint(req));
  if (observation.enabled) ctx.observation = observation.guard(() => observation.begin(observedRoute(req, ctx.route)));
  res.setHeader("x-request-id", ctx.requestId);
  res.once("finish", () => complete(ctx, "request", res.statusCode));
  res.once("close", () => complete(ctx, "request", res.writableFinished ? res.statusCode : 499));
  return scope.run(ctx, work);
}

function errorResponse(error) {
  const status = statusOf(error?.statusCode);
  // Keep deliberate validation errors and retry instructions. Never expose raw
  // internal exceptions (including a provider body or a database error).
  const message = status === 500 ? "服务暂时无法完成请求，请先刷新核对结果，避免重复提交。" :
    error?.message || "请求未完成，请稍后重试。";
  return { status, message };
}

// A repeated submission can resolve to an earlier job. Link only the ID the
// server resolved, never the idempotency key or an unverified URL component.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function link(jobId, action) {
  const ctx = scope.getStore();
  if (!ctx || typeof jobId !== "string" || !(/^(?:task|import)_[a-f0-9]{40}$/.test(jobId) || uuid.test(jobId))) return;
  ctx.jobId = jobId;
  if (["submit", "cancel", "retry"].includes(action)) ctx.action = action;
}

function stage(name) {
  const ctx = scope.getStore();
  if (ctx && ["plan", "answer", "review", "save", "read", "provider"].includes(name)) ctx.stage = name;
}

// Each worker gets a fresh ID, even when the scheduler inherited the context of
// an unrelated request. The stable server job ID survives retries and restarts.
function background(feature, jobId, work) {
  if (process.env.STUDY_REQUEST_TRACE === "off") return work();
  const ctx = context(["study", "office", "mailbox", "import"].includes(feature) ? feature + ".worker" : "worker");
  return scope.run(ctx, async () => {
    link(jobId);
    if (feature === "import") {
      ctx.action = "prepare";
      if (observation.enabled) ctx.observation = observation.guard(() => observation.begin(ctx.route));
    }
    try { return await work(); }
    catch (error) { outcome(statusOf(error?.statusCode)); throw error; }
    finally { complete(ctx, "job", 200); }
  });
}

function attempt(job, info) {
  const ctx = scope.getStore();
  if (!ctx || ctx.jobId !== job.id || !["initial","automatic","manual"].includes(info.kind)) return;
  ctx.attemptKind = info.kind;
  if (typeof info.batchId === "string" && /^(plan|b\d{1,6})$/.test(info.batchId)) ctx.batchId = info.batchId;
  stage(ctx.batchId === "plan" ? "plan" : "answer");
  if (ctx.batchId === "plan" && info.kind === "initial") {
    const ms = Date.parse(job.startedAt) - Date.parse(job.createdAt);
    if (Number.isFinite(ms) && ms >= 0) ctx.queueMs = ms;
  }
  // The scheduler also enters study.worker for checks that execute no attempt.
  if (observation.enabled && ctx.route === "study.worker" && ctx.batchId && !ctx.observation) {
    observation.guard(() => {
      ctx.observation = observation.begin(ctx.batchId === "plan" ? "study.plan" : "study.batch", info.kind !== "initial");
      if (ctx.queueMs !== undefined) observation.add(ctx.observation, "jobQueue", ctx.queueMs);
    });
  }
}

// Measure the first non-empty answer fragment made available to delivery.
// This is server time. It does not measure the network or screen paint.
function firstDelta() {
  if (!observation.enabled) return;
  const ctx = scope.getStore();
  if (!ctx?.observation?.times || ctx.done || ctx.hasDelta) return;
  ctx.hasDelta = true;
  observation.guard(() => observation.add(ctx.observation, "firstDelta", performance.now() - ctx.start));
}

function timer(name) {
  if (!observation.enabled) return;
  const ticket = scope.getStore()?.observation;
  if (!ticket?.times) return;
  return observation.guard(() => {
    const start = performance.now();
    return () => observation.guard(() => observation.add(ticket, name, performance.now() - start));
  });
}

function settled(createdAt, completedAt, code) {
  if (observation.enabled && process.env.STUDY_REQUEST_TRACE !== "off") {
    observation.guard(() => observation.settled(Date.parse(createdAt), Date.parse(completedAt), code));
  }
}

// Local serialization wait is not storage time. Concurrent operations add
// their own durations, so these totals need not sum to wall-clock duration.
async function storage(work, queuedAt, kind) {
  const ctx = scope.getStore();
  if (!ctx || ctx.done) return work();
  const start = performance.now();
  if (queuedAt !== undefined) {
    ctx.storageWaitMs += start - queuedAt;
    if (ctx.observation) observation.guard(() => observation.add(ctx.observation, "queue", start - queuedAt));
  }
  ctx.storageCalls++;
  try { return await work(); }
  catch (error) { ctx.storageError = true; throw error; }
  finally {
    const ms = performance.now() - start;
    ctx.storageMs += ms;
    if (ctx.observation && kind === "localRead") observation.guard(() => observation.add(ctx.observation, "query", ms));
  }
}

// Start only after the existing durable charge reservation. The terminal event
// shares its ledger UUID and is emitted even if the stream settles in another context.
function dispatch(costId) {
  const ctx = scope.getStore();
  if (!ctx || typeof costId !== "string" || !uuid.test(costId)) return;
  const phase = ctx.stage || "provider";
  ctx.calls = true;
  ctx.stage ||= "provider";
  emit(ctx, "dispatch", { costId, stage: phase });
  const start = performance.now();
  let headersMs, pausedAt, receiptWaitMs = 0, measured = false;
  return {
    received() { headersMs = elapsed(start); pausedAt = performance.now(); },
    resume() { receiptWaitMs = performance.now() - pausedAt; },
    end(outcome, status) {
      const providerMs = elapsed(start + receiptWaitMs);
      if (ctx.observation && !measured) {
        measured = true;
        observation.guard(() => {
          if (headersMs !== undefined) observation.add(ctx.observation, "headers", headersMs);
          observation.add(ctx.observation, "provider", providerMs);
        });
      }
      emit(ctx, "provider", { costId, stage: phase, headersMs, providerMs,
        status: Number.isInteger(status) ? status : undefined,
        outcome: ["interrupted", "failed", "completed"].includes(outcome) ? outcome : "unknown" });
    }
  };
}

module.exports = { request, outcome, errorResponse, id: () => scope.getStore()?.requestId,
  background, link, stage, attempt, storage, timer, firstDelta, settled, dispatch, detached: work => scope.exit(work) };
