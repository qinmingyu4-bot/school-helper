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
    const { requestId, entryId, route, jobId, action, batchId, attemptKind } = ctx;
    console.log(JSON.stringify({ event, at: new Date().toISOString(), requestId, entryId, route, jobId, action, batchId, attemptKind, ...fields }));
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
  if (code < 400 && !ctx.metered && !ctx.action && !ctx.attemptKind && !ctx.calls &&
      !ctx.storageError && process.env.STUDY_REQUEST_TRACE !== "all") return;
  const reason = code === 499 ? "connection_interrupted" : ctx.reason;
  emit(ctx, event, { status: code, reason, durationMs: elapsed(ctx.start), stage: ctx.stage || "request",
    queueMs: ctx.queueMs, storageMs: Math.round(ctx.storageMs * 10) / 10,
    storageWaitMs: Math.round(ctx.storageWaitMs * 10) / 10, storageCalls: ctx.storageCalls,
    storageError: ctx.storageError });
}

function request(req, res, work) {
  if (!req.url.startsWith("/api/") || process.env.STUDY_REQUEST_TRACE === "off") return work();
  const ctx = context(endpoint(req));
  // The client can only supply a correlation hint. Never use it to authorize,
  // settle, deduplicate or identify a server attempt (including a replay).
  const entry = req.headers?.["x-request-id"];
  if (typeof entry === "string" && v4.test(entry)) ctx.entryId = entry;
  if (ctx.entryId && req.method === "POST") emit(ctx, "entry", { stage: "request" });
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
const v4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const validId = value => typeof value === "string" && v4.test(value);
const providerId = value => typeof value === "string" && (/^req[_-][A-Za-z0-9_-]{1,128}$/.test(value) || uuid.test(value)) ? value : undefined;
const codes = new Map([
  ["AI_ALLOWANCE_INSUFFICIENT","allowance_exceeded"], ["AI_ALLOWANCE_PENDING","allowance_pending"],
  ["AI_PROVIDER_RATE_LIMITED","provider_rate_limit"], ["AI_PROVIDER_ERROR","provider_error"],
  ["AI_CONNECTION_INTERRUPTED","connection_interrupted"]
]);
function reason(error) {
  if (error?.costGuard) return "cost_guard";
  if (codes.has(error?.code)) return codes.get(error.code);
  if (error?.name === "TimeoutError" || error?.name === "AbortError" ||
      ["ECONNRESET", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET"].includes(error?.cause?.code || error?.code)) return "connection_interrupted";
  return "unknown";
}
const messages = {
  allowance_exceeded: "暂时无法开始新的 AI 请求。本次请求的预估用量超过当前可用额度，请减少重复资料或等待额度重置。",
  allowance_pending: "其他请求正在预留额度，请等结算完成后查看可用额度。",
  provider_rate_limit: "AI 服务商暂时限流，请稍后再试。",
  connection_interrupted: "连接中断，请先查看已保存的回答，避免重复提交。",
  provider_error: "AI 服务暂未完成回答，请先核对结果。"
};
function failure(error, status) {
  const ctx = scope.getStore();
  const kind = reason(error);
  if (ctx) ctx.reason = kind;
  outcome(status);
  return { reason: kind, diagnosticStatus: statusOf(status), ...(ctx && { traceId: ctx.requestId }) };
}
function failureMessage(kind, fallback) {
  return Object.hasOwn(messages,kind) ? messages[kind] : fallback;
}
// Background polls must not invent a request ID for historical failures.
function storedFailure(value) {
  if (!validId(value?.traceId)) return {};
  const { traceId, diagnosticStatus } = value;
  const reason = Object.hasOwn(messages,value.reason) || value.reason === "cost_guard" ? value.reason : "unknown";
  return { traceId, diagnosticStatus: statusOf(diagnosticStatus), reason };
}
const stages = new Set(["estimate","reserve","settle","release","receipt"]);
const outcomes = new Set(["ok","unknown","cost_guard","estimated","held","charged","released",
  "storage_error","rejected","failed","pending",...Object.keys(messages)]);
const models = new Set(["gpt-6-luna","gpt-6.2-sol","gpt-6.1-sol","gpt-6.1-terra",
  "gpt-image-2","gpt-image-2.6-sunburst","gpt-image-2.6-flare","gpt-transcribe"]);
function account(stage, reason, fields = {}) {
  const ctx = scope.getStore();
  if (!ctx || !stages.has(stage) || !outcomes.has(reason)) return;
  ctx.metered = true;
  // Paid calls keep the raw upstream reference in the restricted cost
  // ledger. Only token counts without a cost row need their own reference.
  const safe = { stage, reason, phase: ctx.stage };
  if (stage === "estimate") safe.providerRequestId = providerId(fields.providerRequestId);
  if (["platform","user"].includes(fields.scope)) safe.scope = fields.scope;
  if (models.has(fields.model)) safe.model = fields.model;
  if (typeof fields.web === "boolean") safe.web = fields.web;
  for (const key of ["holdId","costId"]) if (validId(fields[key])) safe[key] = fields[key];
  for (const key of ["status","inputTokens","outputTokens","estimateMicros","availableMicros","amountMicros"]) {
    if (Number.isSafeInteger(fields[key]) && fields[key] >= 0) safe[key] = fields[key];
  }
  emit(ctx, "meter", safe);
}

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
function dispatch(costId, holdId) {
  const ctx = scope.getStore();
  if (!ctx || typeof costId !== "string" || !uuid.test(costId)) return;
  const phase = ctx.stage || "provider";
  ctx.calls = true;
  ctx.stage ||= "provider";
  emit(ctx, "dispatch", { costId, stage: phase, ...(validId(holdId) && { holdId }) });
  const start = performance.now();
  let headersMs, pausedAt, receiptWaitMs = 0, measured = false;
  return {
    received() { headersMs = elapsed(start); pausedAt = performance.now(); },
    resume() { receiptWaitMs = performance.now() - pausedAt; },
    end(outcome, status, reason) {
      const providerMs = elapsed(start + receiptWaitMs);
      if (ctx.observation && !measured) {
        measured = true;
        observation.guard(() => {
          if (headersMs !== undefined) observation.add(ctx.observation, "headers", headersMs);
          observation.add(ctx.observation, "provider", providerMs);
        });
      }
      emit(ctx, "provider", { costId, stage: phase, headersMs, providerMs,
        reason: outcomes.has(reason) ? reason : undefined,
        status: Number.isInteger(status) ? status : undefined,
        outcome: ["interrupted", "failed", "completed"].includes(outcome) ? outcome : "unknown" });
    }
  };
}

module.exports = { request, outcome, errorResponse, failure, failureMessage, storedFailure, reason, account, validId, id: () => scope.getStore()?.requestId,
  background, link, stage, attempt, storage, timer, firstDelta, settled, dispatch, detached: work => scope.exit(work) };
