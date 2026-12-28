"use strict";
const { readEvents } = require("../shared/study").chatStream;

// An upstream HTTP 429 identifies the rejecting service, not the cause.
// Billing, access and unclassified refusals must not be called throttling.
function isProviderRateLimit(error) {
  return (error?.code ?? error?.type) === "rate_limit_exceeded" &&
    error?.type !== "insufficient_quota";
}

function extractResponsesText(payload) {
  if (typeof payload?.output_text === "string" && payload.output_text.trim()) return payload.output_text;
  const parts = [];
  for (const item of payload?.output || []) {
    for (const content of item.content || []) {
      if (typeof content.text === "string") parts.push(content.text);
      if (typeof content.output_text === "string") parts.push(content.output_text);
    }
  }
  return parts.join("\n").trim();
}

// A text reply and its two accounting observers must agree about the same
// events. Track only presence of text here, never the user's reply in a ledger.
function textReply(kind) {
  let completed = false, hasText = false, failure, terminal = false, payload, code = "AI_PROVIDER_ERROR";
  function accept(data, delivered) {
    if (terminal) return;
    if (data.trim() === "[DONE]") { terminal = true; return; }
    let item;
    try { item = JSON.parse(data); }
    catch { failure = "Malformed AI stream event"; return; }
    if (item?.response?.usage) payload = item.response;
    else if (item?.usage) payload = item;
    if (failure) return;
    if (!item || item.error || item.response?.error ||
        ["error", "response.failed", "response.incomplete", "response.cancelled"].includes(item.type) ||
        ["failed", "incomplete", "cancelled"].includes(item.response?.status || item.status)) {
      if (isProviderRateLimit(item?.error || item?.response?.error || item)) code = "AI_PROVIDER_RATE_LIMITED";
      failure = "AI stream failed";
      return;
    }
    let delta, status;
    if (kind === "responses") {
      if (["response.output_text.delta", "response.refusal.delta"].includes(item.type)) delta = item.delta;
      if (["response.web_search_call.in_progress", "response.web_search_call.searching"].includes(item.type)) status = "searching";
      if (item.type === "response.web_search_call.completed") status = "integrating";
      if (item.type === "response.completed") {
        if (!item.response || (item.response.status && item.response.status !== "completed")) {
          failure = "Invalid AI completion";
          return;
        }
        if (!hasText) delta = extractResponsesText(item.response);
        else if (delivered) {
          // Only the display reader holds text. Never splice unrelated parts
          // or store a copy of the answer in either accounting observer.
          const full = extractResponsesText(item.response);
          if (full.startsWith(delivered)) delta = full.slice(delivered.length);
        }
        completed = terminal = true;
      }
    } else {
      const choice = item.choices?.[0];
      if (choice?.finish_reason && choice.finish_reason !== "stop") {
        failure = "AI stream interrupted: " + choice.finish_reason;
        return;
      }
      if (choice?.finish_reason === "stop") completed = true;
      delta = choice?.delta?.content;
    }
    if (typeof delta !== "string") delta = "";
    if (delta.trim()) hasText = true;
    return { delta, status };
  }
  return { accept, get failureCode() { return failure ? code : !completed ? "AI_CONNECTION_INTERRUPTED" : "AI_PROVIDER_ERROR"; }, get terminal() { return terminal; }, get failure() { return failure; },
    get payload() { return payload; }, get failed() { return !!failure || !completed || !hasText; } };
}

async function readAiEvents(response, kind, stream) {
  const reply = textReply(kind);
  let content = "";
  try {
    await readEvents(response, async ({ data }) => {
      const event = reply.accept(data, content);
      if (reply.failure) throw Object.assign(Error(reply.failure), {code: reply.failureCode});
      if (event?.status) stream.onStatus(event.status);
      if (event?.delta) {
        content += event.delta;
        await stream.onDelta(event.delta);
      }
      if (reply.terminal) return false;
    }, { flushLast: true });
    if (reply.failed) throw Object.assign(Error("AI stream ended before completion."), {code: reply.failureCode});
    return content;
  } catch (error) {
    if (error instanceof TypeError && !error.code) error.code = "AI_CONNECTION_INTERRUPTED";
    if (error.code === "AI_PROVIDER_RATE_LIMITED") error.statusCode = 429;
    error.delivered = Boolean(content);
    throw error;
  }
}
module.exports = { isProviderRateLimit, readAiEvents, extractResponsesText, textReply };
