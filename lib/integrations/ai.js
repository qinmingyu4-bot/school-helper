"use strict";

const studyThinking = require("../../public/study-thinking");
const { readEvents } = require("../../public/chat-stream");

module.exports = function createAi({ aiCosts, aiUsage, simpleAiModel, webSearchEnabled }) {
  let lastAiRequest = null;
  const lastAiCompletion = () => lastAiRequest;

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

  function toResponsesContent(content) {
    if (!Array.isArray(content)) return content;
    return content.map((part) => {
      if (part.type === "file") return { type: "input_file", filename: part.file.filename, file_data: part.file.file_data };
      if (part.type === "image_url") {
        return {
          type: "input_image",
          ...(part.image_url?.detail ? { detail: part.image_url.detail } : {}),
          image_url: part.image_url?.url || part.image_url || ""
        };
      }
      return {
        type: "input_text",
        text: String(part.text || "")
      };
    });
  }

  function toChatContent(content) {
    if (!Array.isArray(content)) return content;
    return content.map((part) => {
      if (part.type === "file") return { type: "file", file: { filename: part.file.filename, file_data: part.file.file_data } };
      if (part.type === "image_url") {
        return {
          type: "image_url",
          image_url: {
            url: part.image_url?.url || part.image_url || "",
            ...(["auto", "low", "high"].includes(part.image_url?.detail) ? { detail: part.image_url.detail } : {})
          }
        };
      }
      return {
        type: "text",
        text: String(part.text || "")
      };
    });
  }

  async function readAiEvents(response, kind, stream) {
    let content = "";
    let completed = false;
    try {
      await readEvents(response, async ({ data }) => {
        if (data === "[DONE]") return false;
        const payload = JSON.parse(data);
        if (payload.error || ["error", "response.failed", "response.incomplete"].includes(payload.type)) {
          throw new Error(`AI stream failed: ${JSON.stringify(payload.error || payload.response?.error || payload.response?.incomplete_details || payload.type)}`);
        }
        let delta;
        if (kind === "responses") {
          if (["response.output_text.delta", "response.refusal.delta"].includes(payload.type)) delta = payload.delta;
          if (["response.web_search_call.in_progress", "response.web_search_call.searching"].includes(payload.type)) stream.onStatus("searching");
          if (payload.type === "response.web_search_call.completed") stream.onStatus("integrating");
          if (payload.type === "response.completed") {
            completed = true;
            const finalText = extractResponsesText(payload.response);
            if (!content && finalText) delta = finalText;
          }
        } else {
          const choice = payload.choices?.[0];
          delta = choice?.delta?.content;
          if (choice?.finish_reason) {
            if (choice.finish_reason !== "stop") throw new Error(`AI stream interrupted: ${choice.finish_reason}`);
            completed = true;
          }
        }
        if (typeof delta === "string" && delta) {
          content += delta;
          await stream.onDelta(delta);
        }
        if (completed && kind === "responses") return false;
      });
      if (!completed) throw new Error("AI stream ended before completion.");
      if (!content) {
        content = "AI 没有返回内容，请稍后再试。";
        await stream.onDelta(content);
      }
      return content;
    } catch (error) {
      error.delivered = Boolean(content);
      throw error;
    }
  }

  async function callAiWithResponses(messages, model, toolType = "web_search", stream = null, thinkingEffort) {
    const level = studyThinking.levels[thinkingEffort];
    const response = await aiUsage.fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      ...(level ? { requireReportedUsage: true } : {}),
      headers: {
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "content-type": "application/json"
      },
      ...(stream ? { signal: stream.signal } : {}),
      body: JSON.stringify({
        model,
        input: messages.map((item) => ({
          role: item.role,
          content: toResponsesContent(item.content)
        })),
        tools: [
            {
              type: toolType,
              search_context_size: "medium"
            }
        ],
        store: false,
        ...(level ? { reasoning: { effort: thinkingEffort }, max_output_tokens: level.maxOutputTokens } : {}),
        ...(stream ? { stream: true } : {})
      })
    });
    if (response.ok && stream) {
      const content = await readAiEvents(response, "responses", stream);
      lastAiRequest = { model, api: "Responses", completedAt: new Date().toISOString() };
      return content;
    }
    const text = await response.text();
    if (!response.ok) {
      let failure; try { failure = JSON.parse(text).error; } catch {}
      const unsupported = [400, 404, 422].includes(response.status) && ["unsupported_tool", "unsupported_parameter", "unknown_parameter", "unsupported_value"].includes(failure?.code) && /tool|web_search/.test(`${failure?.param || ""} ${failure?.message || ""}`);
      throw Object.assign(new Error("暂时无法完成，请稍后再试。"), { statusCode: response.status, unsupportedTool: unsupported });
    }
    const payload = JSON.parse(text);
    if (payload.status === "incomplete") throw new Error("AI answer was incomplete; please continue the unfinished parts.");
    lastAiRequest = { model, api: "Responses", completedAt: new Date().toISOString() };
    return extractResponsesText(payload) || "AI \u6ca1\u6709\u8fd4\u56de\u5185\u5bb9\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5\u3002";
  }

  async function callAiWithChatCompletions(messages, model, stream = null, { signal, store, maxCompletionTokens, platformFunded = false, thinkingEffort } = {}) {
    const level = studyThinking.levels[thinkingEffort];
    const outputLimit = level ? Math.min(maxCompletionTokens ?? Infinity, level.maxOutputTokens) : maxCompletionTokens;
    const response = await (platformFunded ? (url, options) => aiCosts.fetch(url, options, { payer: "platform", source: "product-help", action: "help" }) : aiUsage.fetch)("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      ...(level ? { requireReportedUsage: true } : {}),
      headers: {
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "content-type": "application/json"
      },
      ...(stream ? { signal: stream.signal } : signal ? { signal } : {}),
      body: JSON.stringify({
        model,
        ...(store === false ? { store: false } : {}),
        ...(level ? { reasoning_effort: thinkingEffort } : {}),
        ...(outputLimit ? { max_completion_tokens: outputLimit } : {}),
        ...(stream ? { stream: true } : {}),
        messages: messages.map((item) => ({
          role: item.role,
          content: toChatContent(item.content)
        }))
      })
    });
    if (response.ok && stream) {
      const content = await readAiEvents(response, "chat", stream);
      lastAiRequest = { model, api: "Chat Completions", completedAt: new Date().toISOString() };
      return content;
    }
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error("暂时无法完成，请稍后再试。"), { statusCode: response.status });
    const payload = JSON.parse(text);
    const finishReason = payload.choices?.[0]?.finish_reason;
    if (finishReason && finishReason !== "stop") throw Object.assign(new Error("AI answer was incomplete; please continue the unfinished parts."), { finishReason });
    lastAiRequest = { model, api: "Chat Completions", completedAt: new Date().toISOString() };
    return payload.choices?.[0]?.message?.content || "AI \u6ca1\u6709\u8fd4\u56de\u5185\u5bb9\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5\u3002";
  }

  async function callAi(messages, model = simpleAiModel, stream = null, thinkingEffort) {
    if (!process.env.OPENAI_API_KEY) {
      return "\u6211\u5df2\u7ecf\u628a\u4f60\u7684\u95ee\u9898\u4fdd\u5b58\u5230\u4e91\u7aef\u4e86\u3002\u73b0\u5728\u670d\u52a1\u5668\u8fd8\u6ca1\u6709\u914d\u7f6e OPENAI_API_KEY\uff0c\u6240\u4ee5\u5148\u7528\u5185\u7f6e\u5b66\u4e60\u52a9\u624b\u56de\u590d\uff1a\u8bf7\u5148\u4e0a\u4f20 syllabus \u6216 lecture notes\uff0c\u6211\u53ef\u4ee5\u6839\u636e\u8bfe\u7a0b\u8d44\u6599\u5e2e\u4f60\u505a\u9884\u4e60\u3001\u590d\u4e60\u3001deadline \u6c47\u603b\u548c\u6a21\u62df\u51fa\u9898\u3002";
    }

    if (webSearchEnabled) {
      try {
        return await callAiWithResponses(messages, model, "web_search", stream, thinkingEffort);
      } catch (error) {
        if (!error.unsupportedTool || error.usageError || stream?.signal.aborted || error.delivered) throw error;
        // A rejected unsupported tool did not execute. Fall back once, without
        // replaying potentially paid timeouts/rate failures or trying a third API.
      }
    }

    return callAiWithChatCompletions(messages, model, stream, { thinkingEffort });
  }

  return { callAiWithChatCompletions, callAi, lastAiCompletion };
};
