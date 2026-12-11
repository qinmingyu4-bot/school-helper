"use strict";

const { levels, defaultLevel } = require("../public/study-thinking");
const { studyAnswerDetail } = require("./study-answer-detail");

const CHAT_URL = "https://api.deepseek.com/chat/completions";
// Published USD peak rates per million tokens (uncached input, output, cached input).
const PEAK_PRICES = new Map([
  ["deepseek-flash", [0.30, 1.20, 0.006]],
  ["deepseek-v4-pro", [1.32, 3.96, 0.044]]
]);
const efforts = { medium: "low", high: "high", xhigh: "high", max: "max" };
const tokenCount = (value) => Number.isSafeInteger(value) && value >= 0;

function previewPrompt(message, { privateBeta, user, course, email, attachments, referencedFiles }) {
  const command = /^\/deepseek(?=\s|$)/i.exec(message);
  if (!command || !privateBeta || user.role !== "admin" || course.chatType !== "general" || email) return null;
  const prompt = message.slice(command[0].length).trim();
  if (!prompt || attachments.length || referencedFiles.length) {
    throw Object.assign(new Error("DeepSeek 试用只支持纯文本。请输入 /deepseek 加上你的问题。"), { statusCode: 400 });
  }
  return prompt;
}

async function requestPreview({ request, prompt, model, apiKey, thinkingEffort, stream, signal, userId }) {
  const level = Object.hasOwn(levels, thinkingEffort) ? thinkingEffort : defaultLevel;
  const effort = Object.hasOwn(efforts, level) ? efforts[level] : null;
  return request(CHAT_URL, {
    method: "POST",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000),
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: "You are StudyBridge. Answer in the user's requested language. Explain academic questions clearly and use Markdown and LaTeX where useful. Use the information in this request.\n" + studyAnswerDetail(level) },
        { role: "user", content: prompt }
      ],
      max_tokens: levels[level].maxOutputTokens,
      thinking: { type: effort ? "enabled" : "disabled" },
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {})
    })
  }, { payer: "platform", source: "study", action: "deepseek-preview", userId });
}

function estimatePeakMicros(body) {
  const rates = PEAK_PRICES.get(body.model);
  if (!rates || !Number.isSafeInteger(body.max_tokens) || body.max_tokens < 1) return null;
  // A UTF-8 byte per input token plus chat framing headroom is conservative for this text-only route.
  const input = Buffer.byteLength(JSON.stringify(body.messages)) + 256;
  return Math.ceil(input * rates[0] + body.max_tokens * rates[1]);
}

function peakCostMicros(model, usage) {
  const rates = PEAK_PRICES.get(model);
  const { prompt_tokens: input, completion_tokens: output, prompt_cache_hit_tokens: cached, prompt_cache_miss_tokens: uncached } = usage || {};
  if (!rates || ![input, output, cached, uncached].every(tokenCount) || cached + uncached !== input) return null;
  return Math.ceil(uncached * rates[0] + output * rates[1] + cached * rates[2]);
}

module.exports = { CHAT_URL, supportsModel: (model) => PEAK_PRICES.has(model), previewPrompt, requestPreview, estimatePeakMicros, peakCostMicros };
