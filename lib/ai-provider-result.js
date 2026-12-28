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
// The text-only contract is selected by the server, never by a request body.
// Other callers may legitimately receive just tool calls or usage records.
function observeStream(body, replyKind) {
  if (replyKind === "chat" || replyKind === "responses") {
    const state = require("./ai-reply-stream").textReply(replyKind);
    const decode = require("../shared/study").chatStream.createEventDecoder(true);
    state.push = (value, done = false) => {
      for (const event of decode(value, done)) state.accept(event.data);
    };
    return state;
  }
  const state = streamResult(body), decoder = new TextDecoder();
  let buffer = "";
  state.push = (value, done = false) => {
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      state.line(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
    }
    if (buffer.length > 2 * 1024 * 1024) throw Error("AI stream packet is too large.");
    if (done && buffer.trim()) state.line(buffer);
  };
  return state;
}
module.exports = { failedPayload, streamResult, observeStream };
