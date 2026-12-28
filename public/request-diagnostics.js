(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeRequestDiagnostics = factory();
})(globalThis, function () {
  "use strict";
  // These are transport diagnostics. A submission's requestId may be reused on
  // retry and must never be displayed in place of a particular HTTP attempt.
  const identifier = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : "";
  // randomUUID is restricted to secure contexts. getRandomValues is also
  // available to browsers opening the local app through an HTTP dev address.
  function randomUUID() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }
  const labels = {
    allowance_exceeded: ["本次请求的预估用量超过个人可用额度。请查看剩余额度和恢复时间。", "This request is estimated to exceed your available allowance. Check your balance and reset time."],
    allowance_pending: ["其他请求正在预留额度，请等处理结束后再试。", "Other requests have reserved some of your allowance. Wait for them to finish before retrying."],
    cost_guard: ["平台暂时限制了 AI 调用，请稍后再试。", "StudyBridge has temporarily limited AI requests. Try again later."],
    provider_rate_limit: ["AI 供应商暂时限制了请求频率，请稍后再试。", "The AI provider is rate limiting requests. Try again later."],
    provider_error: ["AI 服务未能完成请求，请稍后再试。", "The AI service could not complete this request. Try again later."],
    connection_interrupted: ["连接中断，请先核对最新记录，避免重复提交。", "Connection lost. Check the latest records before resubmitting."],
    unknown: ["请求被拒绝，具体原因尚不明确。", "The request was declined. The reason is unknown."]
  };
  function reasonOf(reason, status) {
    if (reason !== "unknown" && Object.hasOwn(labels, reason)) return reason;
    return status === 429 ? "unknown" : "";
  }
  function describe({ reason, status, traceId, entryOnly }, fallback, language) {
    const key = reasonOf(reason, status);
    const message = key ? labels[key][language === "en" ? 1 : 0] : fallback;
    const id = identifier(traceId);
    if (!id) return message;
    const label = language === "en" ? (entryOnly ? "Client request ID" : "Request ID") : (entryOnly ? "入口请求号" : "请求号");
    return [message, label + " " + id].filter(Boolean).join(" · ");
  }

  // A successful SSE handshake can still end in a server-declared failure.
  function streamError(packet, fallback) {
    return Object.assign(new Error(packet.error || fallback), {
      status: packet.diagnosticStatus, reason: packet.reason, traceId: identifier(packet.traceId), streamError: true
    });
  }

  async function request(send, path, init, { attempt = {}, language, text = value => value, read, fallback } = {}) {
    const headers = new Headers(init.headers);
    const entry = randomUUID();
    headers.set("x-request-id", entry);
    let response, serverId;
    try {
      response = await send(path, { ...init, headers });
      serverId = identifier(response.headers.get("x-request-id"));
      attempt.stream = Boolean(response.ok && response.headers.get("content-type")?.includes("text/event-stream"));
      if (response.ok) {
        return read ? await read(response) : await response.json();
      }
      const data = await response.json().catch(() => null);
      const message = data?.error || data?.message || fallback ||
        (language === "en" ? "Request failed" : "请求失败") + " (" + response.status + ")";
      throw Object.assign(new Error(text(message)), {
        status: response.status, reason: data?.reason, traceId: identifier(data?.traceId),
        code: data?.code, storage: data?.code === "UPLOAD_STORAGE_LIMIT" ? data.storage : undefined,
        retryAfter: Number(response.headers.get("retry-after")) || 0
      });
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      // An explicit error frame outranks the outer 200. On a failed connection
      // there may be no response headers, and the server may never have seen it.
      const status = cause.status || 0;
      const reason = !response || (response.ok && !cause.streamError && ["TypeError", "AbortError", "NetworkError"].includes(cause.name))
        ? "connection_interrupted" : reasonOf(cause.reason, status);
      const remote = serverId || identifier(cause.traceId);
      const traceId = remote || entry;
      const info = { reason, status, traceId, entryOnly: !remote };
      Object.assign(attempt, { reason, requestId: traceId, entryOnly: !remote });
      // Do not expose fragments of data from a JSON parser error to the user.
      const invalid = language === "en" ? "Incomplete response. Check the latest records." : "未收到完整响应，请先核对最新记录。";
      const message = describe(info, cause.name === "SyntaxError" ? invalid : cause.message, language);
      throw Object.assign(new Error(message), info, {
        code: cause.code, storage: cause.storage, retryAfter: cause.retryAfter
      });
    }
  }
  return { request, describe, streamError, randomUUID };
});
