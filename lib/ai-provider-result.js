"use strict";
// Both financial ledgers consume the same completion semantics. Usage can arrive
// before failure or after the last content chunk, and remains a provider expense.
function failedPayload(payload) {
  return !payload || Boolean(payload.error) || ["failed", "cancelled", "incomplete"].includes(payload.status)
    || Boolean(payload.choices?.some(c => c.finish_reason && !["stop", "tool_calls"].includes(c.finish_reason)));
}
function streamResult(body = {}) {
  const functionTools = Array.isArray(body.tools) && body.tools.some(tool => tool?.type === "function");
  let payload = null, complete = false, failed = false;
  return {
    line(line) {
      line = line.trim();
      if (!line.startsWith('data:')) return;
      // [DONE] closes the transport. It cannot certify a successful reply.
      if (line.slice(5).trim() === '[DONE]') {
        if (!complete) failed = true;
        return;
      }
      try {
        const item = JSON.parse(line.slice(5));
        if (item.type === "response.completed" && item.response) complete = true;
        // Study consumes the first choice. An unsolicited tool call is not a text answer.
        const reason = item.choices?.[0]?.finish_reason;
        if (reason === "stop" || (reason === "tool_calls" && functionTools)) complete = true;
        else if (reason) failed = true;
        if (item.error || ['response.failed', 'response.incomplete', 'response.cancelled', 'error'].includes(item.type) || failedPayload(item.response || item)) failed = true;
        if (item.response?.usage) payload = item.response;
        else if (item.usage) payload = item;
      } catch { failed = true; }
    },
    get payload() { return payload; },
    get failed() { return failed || !complete; }
  };
}
module.exports = { failedPayload, streamResult };
