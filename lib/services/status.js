"use strict";

const fsSync = require("fs");
const os = require("os");
const path = require("path");

module.exports = function createStatus({
  aiCosts, complexAiModel, db, displayPath, localDatabaseFilePath, simpleAiModel, webSearchEnabled,
  appRoot
}) {
  let cachedAiHealth = null;

  function packageVersion() {
    try {
      const raw = fsSync.readFileSync(path.join(appRoot, "package.json"), "utf8").replace(/^\uFEFF/, "");
      const pkg = JSON.parse(raw);
      return String(pkg.version || "unknown");
    } catch {
      return "unknown";
    }
  }

  function fileIsoTime(filePath) {
    try {
      return fsSync.statSync(filePath).mtime.toISOString();
    } catch {
      return "";
    }
  }

  function autoSyncStatusClean() {
    const candidates = [
      path.join(os.homedir(), "studybridge-auto-deploy.sh"),
      "/home/ubuntu/studybridge-auto-deploy.sh"
    ];
    const scriptPath = candidates.find((item) => fsSync.existsSync(item)) || "";
    const logPath = path.join(os.homedir(), "studybridge-deploy.log");
    return {
      configured: Boolean(scriptPath),
      scriptPath: scriptPath ? scriptPath.replace(os.homedir(), "~") : "",
      lastLogAt: fileIsoTime(logPath),
      note: scriptPath ? "\u670d\u52a1\u5668\u81ea\u52a8\u540c\u6b65\u811a\u672c\u5df2\u5b58\u5728\u3002" : "\u672a\u68c0\u6d4b\u5230\u81ea\u52a8\u540c\u6b65\u811a\u672c\u3002"
    };
  }

  async function databaseStatusClean() {
    const mode = db.mode || process.env.STUDYBRIDGE_DB || "local";
    try {
      const users = await db.listUsers();
      const localFile = mode === "local" ? localDatabaseFilePath() : "";
      const localStat = localFile && fsSync.existsSync(localFile) ? fsSync.statSync(localFile) : null;
      return {
        mode,
        ready: true,
        userCount: Array.isArray(users) ? users.length : 0,
        dataSavedWithAccount: true,
        filePath: localFile ? displayPath(localFile) : "",
        fileExists: localStat ? true : mode !== "local",
        fileUpdatedAt: localStat ? localStat.mtime.toISOString() : "",
        fileBytes: localStat ? localStat.size : 0,
        note:
          mode === "local"
            ? "\u7528\u6237\u8d44\u6599\u3001\u8bfe\u7a0b\u3001\u804a\u5929\u548c deadline \u90fd\u6309\u8d26\u53f7\u4fdd\u5b58\u5728\u670d\u52a1\u5668\u672c\u5730\u6570\u636e\u5e93\u3002"
            : "\u4e91\u6570\u636e\u5e93\u8fde\u63a5\u6b63\u5e38\u3002"
      };
    } catch (error) {
      return {
        mode,
        ready: false,
        userCount: 0,
        note: error?.message || "\u6570\u636e\u5e93\u8bfb\u53d6\u5931\u8d25\u3002"
      };
    }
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
    aiHealthStatus, packageVersion, fileIsoTime, databaseStatusClean, autoSyncStatusClean
  };
};
