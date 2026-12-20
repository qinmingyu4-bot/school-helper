"use strict";
const { readEvents } = require("../public/chat-stream");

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
  let completed = false, hasText = false, failure, terminal = false, payload;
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
  return { accept, get terminal() { return terminal; }, get failure() { return failure; },
    get payload() { return payload; }, get failed() { return !!failure || !completed || !hasText; } };
}

async function readAiEvents(response, kind, stream) {
  const reply = textReply(kind);
  let content = "";
  try {
    await readEvents(response, async ({ data }) => {
      const event = reply.accept(data, content);
      if (reply.failure) throw Error(reply.failure);
      if (event?.status) stream.onStatus(event.status);
      if (event?.delta) {
        content += event.delta;
        await stream.onDelta(event.delta);
      }
      if (reply.terminal) return false;
    }, { flushLast: true });
    if (reply.failed) throw Error("AI stream ended before completion.");
    return content;
  } catch (error) {
    error.delivered = Boolean(content);
    throw error;
  }
}
module.exports = { readAiEvents, extractResponsesText, textReply };
