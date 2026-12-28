"use strict";
const scheduleImport = require("../shared/calendar").scheduleImport;
const scheduleInput = require("./schedule-input");
const scheduleTranscription = require("./schedule-transcription");
const { timetableScope, calendarScopes } = require("./academic-calendar");
const { createScheduleWrites } = require("./schedule-writes");

function createScheduleApi(deps) {
  const { db, requireUser, readJson, sendJson, sendError, aiUsage, simpleAiModel, complexAiModel,
    callAiWithChatCompletions, listUserScheduleItems, academicCalendars, webSearchEnabled } = deps;
  const scheduleWrites = createScheduleWrites(deps);

  return async function handleSchedule(req, res, url, method) {
    if (url.pathname === "/api/schedule/items" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await db.readSchedule(user.id));
    }

    if (url.pathname === "/api/schedule/manage" && method === "POST") return scheduleWrites.manage(req, res);

    if (url.pathname === "/api/schedule/import" && method === "POST") return scheduleWrites.importItems(req, res);

    if (url.pathname === "/api/schedule/parse-text" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req, 32 * 1024);
      let context;
      try { context = scheduleInput.inputContext(body); }
      catch (error) { return sendError(res, 400, error.message); }
      if (!process.env.OPENAI_API_KEY) return sendError(res, 503, "AI 服务尚未配置，仍可手动填写安排。");
      const controller = new AbortController();
      const disconnect = () => { if (!res.writableEnded) controller.abort(); };
      res.on("close", disconnect);
      try {
        const messages = scheduleInput.inputMessages(context);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
        const recognize = (model) => callAiWithChatCompletions(messages, model, null, { signal, store: false });
        let content, parsed;
        try {
          content = await recognize(simpleAiModel);
          parsed = scheduleInput.parseInput(content, context.timeZone, context.text, context.today);
        } catch (error) {
          if (signal.aborted || simpleAiModel === complexAiModel || (content === undefined && error.finishReason !== "length")) throw error;
          parsed = scheduleInput.parseInput(await recognize(complexAiModel), context.timeZone, context.text, context.today);
        }
        const review = scheduleImport.reviewDuplicates(parsed.items, await listUserScheduleItems(user.id, { includeCompleted: true }), { timeZone: context.timeZone });
        return sendJson(res, 200, { ...review, clarification: parsed.clarification, timeZone: context.timeZone });
      } catch { if (!controller.signal.aborted) return sendError(res, 502, "AI 整理未成功，原文已保留。请重试或手动填写；尚未添加任何安排。"); }
      finally { res.off("close", disconnect); }
    }

    if (["/api/schedule/transcribe", "/api/study/transcribe"].includes(url.pathname) && method === "POST") {
      const studyVoice = url.pathname === "/api/study/transcribe";
      const user = await requireUser(req, res);
      if (!user) return;
      let file;
      const body = await readJson(req, 12 * 1024 * 1024);
      try { file = scheduleTranscription.audioUpload(body); }
      catch (error) { return sendError(res, 400, error.message); }
      if (!process.env.OPENAI_API_KEY) return sendError(res, 503, "AI 语音服务尚未配置，仍可使用文字或手机键盘语音输入。");
      try {
        const text = await scheduleTranscription.transcribeAudio(file, { studyVoice, courseName: body.courseName, request: (...args) => aiUsage.fetch(...args), apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-transcribe" });
        return sendJson(res, 200, { text });
      } catch (error) {
        if (studyVoice && file.type === "audio/webm" && error.usageError && error.code === "AUDIO_DURATION_UNAVAILABLE") {
          return sendJson(res, 400, { error: error.message, code: error.code });
        }
        if (error.usageError) throw error;
        return sendError(res, 502, error.name === "TimeoutError" ? "语音转写超时，请重试或输入文字。" : studyVoice ? "没有成功转成文字，请检查录音是否清晰后重试。" : "没有成功转成文字，请检查录音是否清晰后重试；尚未添加安排。");
      }
    }

    if (url.pathname === "/api/schedule/calendar" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req, 16000);
      if (!body || typeof body !== "object" || Array.isArray(body)) return sendError(res, 400, "校历匹配信息无效。");
      const scope = calendarScopes(user.profile?.school).find((item) => item.id === body.scopeId);
      if (!scope || !Number.isInteger(body.year) || body.year < 2000 || body.year > 2100 || !["fall", "winter", "spring", "summer", "full-year"].includes(body.season)) {
        return sendError(res, 400, "请选择课表所属校区 / 学院、年份和学期。");
      }
      if (!Array.isArray(body.courseCodes) || body.courseCodes.length > 200 || body.courseCodes.some((code) => typeof code !== "string" || code.length > 100)) return sendError(res, 400, "课程信息无效，请重试。");
      const termHint = timetableScope(user.profile?.school, { year: body.year, season: body.season, campus: scope.campus, faculty: scope.faculty }, body.courseCodes);
      if ((termHint.campus || "") !== scope.campus) return sendError(res, 400, "所选校区与课程代码不一致，或课表包含多个校区；请检查课程和校区后再匹配。");
      const result = await academicCalendars.lookup({ school: user.profile?.school, termHint, courseCodes: body.courseCodes,
        today: new Date().toISOString().slice(0, 10), model: complexAiModel, allowSearch: webSearchEnabled, revalidate: body.revalidate === true });
      return sendJson(res, 200, result, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/schedule/extract" && method === "POST") return scheduleWrites.extract(req, res);
    return sendError(res, 404, "API route not found.");
  };
}

module.exports = { createScheduleApi };
