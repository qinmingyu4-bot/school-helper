"use strict";
const trace = require("./request-trace");
const { isProviderRateLimit } = require("./ai-reply-stream");
const { randomUUID } = require("node:crypto");
const { failedPayload, observeStream } = require("./ai-provider-result");
const { cost } = require("./ai-usage");
const { reconcileCosts, settledMicros } = require("./ai-cost-reconciliation");
const DAY = 86400000;
const paths = new Set(["/v1/responses", "/v1/chat/completions", "/v1/images/generations", "/v1/images/edits", "/v1/audio/transcriptions"]);
const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;

const COST_PERIODS = ["7", "30", "90", "180", "365", "all"];
function costWindow(period, since, time = Date.now()) {
  if (!COST_PERIODS.includes(String(period))) throw Object.assign(new Error("Invalid AI cost period."), { statusCode: 400 });
  const through = new Date(time).toISOString().slice(0, 10);
  const from = period === "all" ? since.slice(0, 10)
    : new Date(Date.parse(through) - (Number(period) - 1) * DAY).toISOString().slice(0, 10);
  return { period: String(period), from, through, since };
}

// Independent of HTTP feature analytics and personal allowances: every provider call
// is persisted BEFORE dispatch. Missing settlements remain visible after a restart.
function createAiCosts({ db, request = (...args) => fetch(...args), now = Date.now, env = process.env }) {
  let since;
  const guard = require("./ai-cost-guard").createCostGuard({ db, now, env });
  let storageFailures = 0;
  const started = () => since ||= db.aiCostSince(new Date(now()).toISOString()).catch((e) => { since = null; throw e; });
  async function trackedFetch(url, { replyKind, ...options } = {}, attribution = {}) {
    const target = new URL(url);
    if (target.origin !== "https://api.openai.com" || options.method !== "POST" || ["/v1/responses/input_tokens", "/v1/files"].includes(target.pathname)) return request(url, options);
    if (!paths.has(target.pathname)) throw Object.assign(new Error("AI 请求暂时无法完成，请稍后重试。"), { statusCode: 503, code: "AI_COST_ROUTE_UNSUPPORTED" });
    const form = options.body instanceof FormData;
    const body = form ? { model: options.body.get("model") } : JSON.parse(options.body);
    if (!form && ["/v1/responses", "/v1/chat/completions"].includes(target.pathname)) {
      body.service_tier = "default";
      options = { ...options, body: JSON.stringify(body) };
    }
    const row = { id: randomUUID(), startedAt: new Date(now()).toISOString(), endpoint: target.pathname,
      model: String(body.model || "unknown").slice(0, 100), source: attribution.source || "unattributed",
      action: String(attribution.action || "unspecified").slice(0,80),
      trigger: attribution.trigger === "background" ? "background" : "interactive",
      payer: attribution.payer === "platform" ? "platform" : "user", userId: attribution.userId || null,
      operationId: attribution.operationId || null, status: "pending", amountMicros: null, estimateMicros: count(attribution.estimateMicros), pricingVersion: "2026-11-20" };
    const traceId = trace.id();
    if (traceId) row.traceId = traceId;
    if (trace.validId(attribution.holdId)) row.holdId = attribution.holdId;
    const audit = (reason, status) => trace.account("receipt", reason, {
      costId: row.id, holdId: row.holdId, status,
      estimateMicros: row.estimateMicros, amountMicros: row.amountMicros, model: row.model
    });
    const study = require("./study-recovery").attempt.getStore();
    if (study && row.source === "study" && row.payer === "user") {
      row.studyToken = study.token;
      row.studyRetry = study.retry;
      row.studyAttemptKind = study.kind;
      row.studyBatchId = study.batchId;
      // Continue an independently verified draft without buying the answer
      // again. A cleared budget hold alone never authorizes another generation.
      if (study.kind === "automatic" && !study.reviewingDraft && await db.unresolvedStudyCost(row, study.createdAt)) {
        throw Object.assign(Error("费用记录需要核对，任务暂缓恢复。请勿重复提交。"),
          {statusCode:409, usageError:true, costGuard:true});
      }
    }
    if (!row.estimateMicros && row.payer === "platform") {
      const rates = row.model === "gpt-6-luna" ? [0.1, 0.5] : [2, 10];
      row.estimateMicros = Math.ceil(JSON.stringify(body).length * rates[0] * 2.5 + (body.max_output_tokens || body.max_completion_tokens || 8192) * rates[1] + (body.tools?.length ? 60000 : 0));
    }
    let fingerprint;
    if (form) {
      const parts = [];
      for (const [key, value] of options.body.entries()) parts.push([key, typeof value === "string" ? value : guard.hash(Buffer.from(await value.arrayBuffer()))]);
      fingerprint = guard.hash(JSON.stringify(parts));
    } else {
      const identity = { ...body }; delete identity.max_output_tokens; delete identity.max_completion_tokens;
      fingerprint = guard.hash(JSON.stringify([target.pathname, identity]));
    }
    await started();
    const completeGuard = await guard.admit(row, fingerprint);
    try { await db.putAiCost(row); }
    catch (error) {
      audit("storage_error");
      await completeGuard(0, false);
      throw error; // Do not dispatch without a durable receipt.
    }
    const report = trace.dispatch(row.id, row.holdId);
    let finishing;
    function finish(status, payload, response, transport, failure) {
      if (finishing) return finishing;
      finishing = (async () => {
      if (row.studyToken && options.signal?.aborted) row.reason = "interrupted";
      const amount = payload ? cost(row.model, payload, { cacheTtl: body.prompt_cache_options?.ttl }) : null;
      row.amountMicros = amount ?? (status === "rejected" ? 0 : null);
      row.status = amount !== null ? "calculated" : status === "rejected" ? "rejected" : "unknown";
      row.finishedAt = new Date(now()).toISOString();
      row.httpStatus = response?.status || null;
      row.providerRequestId ||= response?.headers.get("x-request-id")?.slice(0, 150) || null;
      row.providerResponseId = typeof payload?.id === "string" ? payload.id.slice(0,150) : null;
      row.outcome = row.reason === "interrupted" ? "interrupted" : status === "failed" || status === "rejected" || failedPayload(payload) ? "failed" : "completed";
      const outcome = options.signal?.aborted ? "interrupted" : transport || (payload || status !== "unknown" ? row.outcome : "unknown");
      const reason = options.signal?.aborted ? "connection_interrupted" : failure ||
        (outcome === "failed" ? "provider_error" : outcome === "interrupted" ? "connection_interrupted" : undefined);
      if (reason) row.diagnosticReason = reason;
      report?.end(outcome, row.httpStatus, reason);
      const u = payload?.usage || {}, d = u.input_tokens_details || u.prompt_tokens_details || {};
      row.inputTokens = count(u.input_tokens ?? u.prompt_tokens);
      row.outputTokens = count(u.output_tokens ?? u.completion_tokens);
      row.cachedTokens = count(d.cached_tokens);
      row.cacheWriteTokens = count(d.cache_write_tokens);
      row.searchCalls = (payload?.output || []).filter((x) => x.type === "web_search_call").length;
      await completeGuard(row.amountMicros, row.outcome === "failed").catch(() => { storageFailures++; });
      try {
        await db.putAiCost(row);
        audit(row.status === "calculated" ? "charged" : row.status, row.httpStatus);
      }
      catch { audit("storage_error", row.httpStatus); storageFailures++; console.warn("AI cost settlement could not be saved; durable pending request requires reconciliation."); }
      })();
      return finishing;
    }
    function transportError(error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") return error;
      // Preserve the exception type for existing callers without exposing its
      // message in HTTP responses. Non-extensible transport errors are wrapped.
      if (error instanceof Error && Object.isExtensible(error) && !error.code) {
        return Object.assign(error, { code: "AI_CONNECTION_INTERRUPTED" });
      }
      return Object.assign(new Error("AI 连接中断，请先核对结果。"), { code: "AI_CONNECTION_INTERRUPTED", cause: error });
    }
    function missingBody(error, response) {
      report?.end("failed", response.status, "connection_interrupted");
      audit("pending", response.status);
      return transportError(error);
    }
    let response;
    try { response = await request(url, options); }
    catch (e) {
      await finish("unknown", null, null, "failed", "connection_interrupted");
      throw transportError(e);
    }
    report?.received();
    row.providerRequestId = response.headers.get("x-request-id")?.slice(0,150) || null;
    if (row.providerRequestId) await db.putAiCost(row).catch(() => { storageFailures++; audit("storage_error", response.status); });
    report?.resume();
    if (!response.ok) {
      // A missing error body is not a settlement. Keep the original pending
      // reservation in place so a blind retry cannot issue another paid call.
      let text, payload;
      try { text = await response.text(); }
      catch (e) { throw missingBody(e, response); }
      try { payload = JSON.parse(text); } catch {}
      const rejected = !payload?.usage && [400,401,403,404,413,422,429].includes(response.status);
      const throttled = response.status === 429 && isProviderRateLimit(payload?.error);
      await finish(rejected ? "rejected" : "failed", payload, response, undefined, throttled ? "provider_rate_limit" : "provider_error");
      return new Response(text, {status:response.status,headers:response.headers});
    }
    if (!body.stream) {
      // Reconstruct only JSON responses; image bytes are carried inside JSON unchanged.
      let text;
      try { text = await response.text(); }
      catch (e) { await finish("unknown", null, response, "failed", "connection_interrupted"); throw transportError(e); }
      let payload;
      try { payload = JSON.parse(text); } catch {}
      await finish("unknown", payload, response);
      return new Response(text, { status: response.status, headers: response.headers });
    }
    let reader;
    try { reader = response.body.getReader(); }
    catch (e) { throw missingBody(e, response); }
    const resultState = observeStream(body, attribution.replyKind || replyKind);
    const streamFailure = () => resultState.failed && resultState.failureCode
      ? trace.reason({code:resultState.failureCode}) : undefined;
    return new Response(new ReadableStream({
      async pull(controller) {
        try {
          const next = await reader.read();
          resultState.push(next.value, next.done);
          if (next.done) {
            await finish(resultState.failed ? "failed" : "unknown", resultState.payload, response, undefined, streamFailure()); controller.close(); return;
          }
          controller.enqueue(next.value);
        } catch (e) {
          await finish("failed", resultState.payload, response, "failed", "connection_interrupted");
          controller.error(transportError(e));
        }
      },
      async cancel() {
        // The text reader closes the connection as soon as a terminal event
        // arrives. Aborts and early cancellation still count as interruptions.
        const confirmed = resultState.terminal && !resultState.failed;
        await reader.cancel().catch(() => {});
        await finish(resultState.failed ? "failed" : "unknown", resultState.payload, response,
          confirmed && !options.signal?.aborted ? "completed" : "interrupted", streamFailure());
      }
    }), { status: response.status, headers: response.headers });
  }

  // Provider costs are a separate source, never added to calculated request costs.
  // Require an explicit project filter; an organization total may include other apps.
  const official = require("./ai-official-costs").createOfficialCosts({ db, request, now, env }).read;
  async function report(from, through, userId) {
    const first = await started(), days = [];
    for (let day = Math.max(Date.parse(from), Date.parse(first.slice(0, 10))); day <= Date.parse(through); day += DAY) days.push(new Date(day).toISOString().slice(0, 10));
    const rows = (await db.listAiCosts(days)).filter((r) => !userId || r.userId === userId && r.payer === "user");
    // Elapsed time changes reporting, not the receipt or its ownership.
    // Only the recovery path can attest an interrupted worker.
    const asOf = now();
    const control = !userId ? await db.getAiCostControl(`guard:${new Date(now()).toISOString().slice(0,10)}`) : null;
    const result = { controls: control ? { spentUsd: control.spent / 1e6, budgetUsd: control.budgetMicros / 1e6, blocked: control.blocked, coolingScopes: Object.values(control.failures).filter(f => f.count >= 3 && f.until > now()).length } : null, since: first, calculatedUsd: 0, userUsd: 0, platformUsd: 0, estimatedUsd: 0,
      unknownRequests: 0, pendingRequests: 0, failedUsd: 0, requests: rows.length, storageFailures, sources: [] };
    const recovery = result.studyRecovery = {
      interrupted: 0, retries: 0, automaticRetries: 0, manualRetries: 0, unclassifiedRetries: 0,
      interruptedUsd: 0, retryUsd: 0, unknownInterrupted: 0, unknownRetries: 0 };
    const sources = new Map();
    for (const r of rows) {
      const amount = settledMicros(r);
      const key = `${r.source}:${r.model}`, source = sources.get(key) || { source: r.source, model: r.model, requests: 0, calculatedUsd: 0, failedUsd: 0, unknownRequests: 0 };
      source.requests++;
      if (r.studyToken && r.reason === "interrupted") {
        recovery.interrupted++;
        if (amount == null) recovery.unknownInterrupted++;
        else recovery.interruptedUsd += amount;
      }
      if (r.studyRetry) {
        recovery.retries++;
        if (r.studyAttemptKind === "manual") recovery.manualRetries++;
        else if (r.studyAttemptKind === "automatic") recovery.automaticRetries++;
        else recovery.unclassifiedRetries++; // Old retry flags have no reliable origin.
        if (amount == null) recovery.unknownRetries++;
        else recovery.retryUsd += amount;
      }
      if (amount !== null) {
        if (r.outcome === "failed") { result.failedUsd += amount; source.failedUsd += amount; }
        result.calculatedUsd += amount; result[r.payer === "platform" ? "platformUsd" : "userUsd"] += amount; source.calculatedUsd += amount;
      } else if (r.status === "pending" && r.amountMicros == null && asOf >= Date.parse(r.startedAt) && asOf - Date.parse(r.startedAt) < 10 * 60000) result.pendingRequests++;
      else { result.unknownRequests++; source.unknownRequests++; result.estimatedUsd += count(r.estimateMicros) / 1e6; }
      sources.set(key, source);
    }
    recovery.interruptedUsd /= 1e6; recovery.retryUsd /= 1e6;
    result.failedUsd /= 1e6; result.calculatedUsd /= 1e6; result.userUsd /= 1e6; result.platformUsd /= 1e6;
    for (const source of sources.values()) { source.calculatedUsd /= 1e6; source.failedUsd /= 1e6; }
    result.sources = [...sources.values()].sort((a, b) => b.calculatedUsd - a.calculatedUsd);
    if (!userId) {
      result.official = await official(from, through).catch(() => ({ status: "unavailable" }));
      result.reconciliation = reconcileCosts(rows, result.official, first);
      const coveredUsd = result.calculatedUsd - (result.reconciliation.outsideCoverageUsd || 0);
      result.differenceUsd = result.official.status === "available" ? result.official.amountUsd - coveredUsd : null;
      result.unallocatedUsd = result.differenceUsd === null ? null : Math.max(0, result.differenceUsd);
      result.cash = { status: "not_connected", topupsUsd: null, taxesUsd: null, balanceUsd: null };
    }
    return result;
  }
  async function periodReport(period) {
    const window = costWindow(period, await started(), now());
    if (String(period) === "all" && env.OPENAI_COSTS_ADMIN_KEY && env.OPENAI_COSTS_PROJECT_ID) {
      const configured = env.OPENAI_COSTS_HISTORY_START || "2020-01-01";
      if (/^\d{4}-\d{2}-\d{2}$/.test(configured) && Number.isFinite(Date.parse(configured)) && configured <= window.through)
        window.from = configured < window.from ? configured : window.from;
    }
    return { ...window, aiCosts: await report(window.from, window.through) };
  }
  return { fetch: trackedFetch, report, periodReport, started, failedOperation: guard.failedOperation };
}
module.exports = { createAiCosts, costWindow };
