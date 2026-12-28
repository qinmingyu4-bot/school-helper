"use strict";
const studyThinking = require("../../shared/study").studyThinking;
const { isProviderRateLimit, readAiEvents, extractResponsesText } = require("../ai-reply-stream");

function createModel({
  aiUsage, aiCosts, simpleAiModel, webSearchEnabled, complexAiModel
}) {
  let cachedAiHealth = null;
  let lastAiRequest = null;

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

  function aiHttpError(status, failure, unsupportedTool = false) {
    const code = status === 429 && isProviderRateLimit(failure) ? "AI_PROVIDER_RATE_LIMITED" : "AI_PROVIDER_ERROR";
    return Object.assign(new Error("暂时无法完成，请稍后再试。"), { statusCode: status, code, unsupportedTool });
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
      ...(stream ? { signal: stream.signal, replyKind: "responses" } : {}),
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
      throw aiHttpError(response.status, failure, unsupported);
    }
    const payload = JSON.parse(text);
    if (payload.status === "incomplete") throw new Error("AI answer was incomplete; please continue the unfinished parts.");
    lastAiRequest = { model, api: "Responses", completedAt: new Date().toISOString() };
    return extractResponsesText(payload) || "AI \u6ca1\u6709\u8fd4\u56de\u5185\u5bb9\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5\u3002";
  }

  async function callAiWithChatCompletions(messages, model, stream = null, { signal, store, maxCompletionTokens, platformFunded = false, thinkingEffort, requireContent = false } = {}) {
    const level = studyThinking.levels[thinkingEffort];
    const outputLimit = level ? Math.min(maxCompletionTokens ?? Infinity, level.maxOutputTokens) : maxCompletionTokens;
    const response = await (platformFunded ? (url, options) => aiCosts.fetch(url, options, { payer: "platform", source: "product-help", action: "help" }) : aiUsage.fetch)("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      ...(level ? { requireReportedUsage: true } : {}),
      headers: {
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "content-type": "application/json"
      },
      ...(stream ? { signal: stream.signal, replyKind: "chat" } : signal ? { signal } : {}),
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
    if (!response.ok) {
      let failure; try { failure = JSON.parse(text).error; } catch {}
      throw aiHttpError(response.status, failure);
    }
    const payload = JSON.parse(text);
    const finishReason = payload.choices?.[0]?.finish_reason;
    if (finishReason && finishReason !== "stop") throw Object.assign(new Error("AI answer was incomplete; please continue the unfinished parts."), { finishReason });
    lastAiRequest = { model, api: "Chat Completions", completedAt: new Date().toISOString() };
    if (requireContent && !payload.choices?.[0]?.message?.content?.trim()) throw new Error("Empty study source reading");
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

  async function requestOpenAiChatHealth(model) {
    if (!process.env.OPENAI_API_KEY) return { configured: false, ok: false, detail: "未配置 OPENAI_API_KEY。" };
    try {
      const response = await aiCosts.fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST", signal: AbortSignal.timeout(4500),
        headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ model, service_tier: "default", messages: [{ role: "user", content: "Reply with OK only." }],
          max_completion_tokens: 64,
          ...(/^gpt-6(?:[.-]|$)/i.test(model) ? { reasoning_effort: /^gpt-6-(?:luna|sol)(?:-|$)/i.test(model) ? "none" : "low" } : {}) })
      }, { payer: "platform", source: "health-check", action: "manual-diagnostic" });
      return { configured: true, ok: response.ok, statusCode: response.status,
        detail: response.ok ? `当前模型 ${model} 可以正常回复。` : `当前模型 ${model} 检测失败。` };
    } catch { return { configured: true, ok: false, detail: "AI 连接失败或检测超时。" }; }
  }

  let pendingAiHealth;
  async function aiHealthStatus(probe = false) {
    if (!probe) return cachedAiHealth?.payload || { configured: Boolean(process.env.OPENAI_API_KEY), ok: process.env.OPENAI_API_KEY ? null : false, detail: "尚未主动检测；查看页面不会调用模型。", simpleModel: simpleAiModel, complexModel: complexAiModel, complexRoutePercent: 100, routing: "task-complexity", webSearchEnabled, webModelRouting: "selected-task-model" };
    if (cachedAiHealth && Date.now() - cachedAiHealth.checkedAtMs < 60000) return cachedAiHealth.payload;
    if (pendingAiHealth) return pendingAiHealth;
    pendingAiHealth = (async () => {
      const health = await requestOpenAiChatHealth(simpleAiModel);
      const payload = {
        ...health,
        simpleModel: simpleAiModel,
        complexModel: complexAiModel,
        complexRoutePercent: 100,
        routing: "task-complexity",
        webSearchEnabled,
        webModelRouting: "selected-task-model",
        checkedAt: new Date().toISOString()
      };
      cachedAiHealth = { checkedAtMs: Date.now(), payload };
      return payload;
    })().finally(() => { pendingAiHealth = null; });
    return pendingAiHealth;
  }

  return {
    callAiWithChatCompletions, callAi, aiHealthStatus, getLastAiRequest: () => lastAiRequest
  };
}

module.exports = { createModel };
