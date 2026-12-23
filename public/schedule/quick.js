"use strict";

window.StudyBridgeModules.scheduleQuick = function ({
  $, api, esc, features, root, runtime, scheduleCalendarView, scheduleVoiceRecorder, state, ui
}) {
  function scheduleMonthModel() {
    return scheduleCalendarView.buildModel({ items: state.scheduleItems || [], month: state.scheduleMonth, selectedDate: state.scheduleSelectedDate });
  }

  function scheduleQuickHtml(model) {
    const blocked = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    const voiceBusy = state.scheduleVoicePhase !== "idle" || state.scheduleVoicePending;
    return ui.html`<section class="schedule-quick" aria-label="白话或语音新增安排" aria-busy="${Boolean(state.scheduleImportBusy && state.scheduleDraftOrigin === "quick")}">
      <label for="scheduleQuickText">说说你的安排</label><p>可以一次描述多件事。未提日期时使用所选的 ${esc(model.selectedDate)}；“明天、下周”按今天计算。</p>
      <textarea id="scheduleQuickText" maxlength="6000" placeholder="比如：明天下午三点到四点在图书馆讨论作业；周五晚上八点交 STA437 作业。" ${blocked ? "disabled" : ""}>${esc(state.scheduleQuickText)}</textarea>
      <div class="schedule-quick-actions"><button class="${state.scheduleVoicePhase === "recording" ? "is-recording" : ""}" data-action="schedule-voice" ${state.scheduleVoicePhase === "stopping" || state.scheduleVoicePending || state.scheduleVoicePhase === "idle" && (blocked || !scheduleVoiceRecorder.supported) ? "disabled" : ""}>${state.scheduleVoicePhase === "recording" ? ui.text("结束录音") : state.scheduleVoicePhase === "requesting" ? ui.text("取消录音") : ui.text("语音输入")}</button>
        <label class="schedule-audio-picker ${blocked || voiceBusy ? "is-disabled" : ""}">导入语音<input id="scheduleAudioFile" type="file" aria-label="导入语音文件" accept=".mp3,.mp4,.m4a,.wav,.webm,.mpeg,.mpga" ${blocked || voiceBusy ? "disabled" : ""}></label>
        <button data-action="schedule-voice-retry" ${state.scheduleVoiceFile && !voiceBusy ? "" : "hidden"} ${blocked ? "disabled" : ""}>重试转写</button>
        <button class="primary" data-action="parse-schedule-text" ${blocked || voiceBusy ? "disabled" : ""}>${state.scheduleImportBusy && state.scheduleDraftOrigin === "quick" ? ui.text("正在整理…") : ui.text("AI 整理安排")}</button>
        <button data-action="cancel-schedule-parse" ${runtime.scheduleQuickRequest ? "" : "hidden"}>取消整理</button>
      </div>
      <p class="schedule-voice-hint">${scheduleVoiceRecorder.supported ? ui.text("结束录音后会转成文字，可修改后再整理。录音最多 2 分钟，语音文件最多 8 MB。") : ui.text("直接录音需要安全连接和浏览器支持；可导入语音文件，或点手机键盘的麦克风输入。")}</p>
      ${state.scheduleDrafts.length && state.scheduleDraftOrigin === "file" ? ui.html`<p>请先确认或取消课程文件的待加入项目，再整理新的安排。</p>` : ""}
      <p id="scheduleVoiceStatus" role="status" aria-live="polite" ${state.scheduleVoiceMessage ? "" : "hidden"}>${esc(state.scheduleVoiceMessage)}</p>
      <p id="scheduleQuickStatus" class="schedule-import-status" role="status" aria-live="polite" ${state.scheduleQuickStatus ? "" : "hidden"}>${esc(state.scheduleQuickStatus)}</p>
    </section>`;
  }

  function updateScheduleVoiceUi() {
    const button = root.querySelector('[data-action="schedule-voice"]');
    if (!button) return;
    const busy = state.scheduleVoicePhase !== "idle" || state.scheduleVoicePending;
    const blocked = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    button.textContent = state.scheduleVoicePhase === "recording" ? ui.text("结束录音") : state.scheduleVoicePhase === "requesting" ? ui.text("取消录音") : ui.text("语音输入");
    button.disabled = state.scheduleVoicePending || state.scheduleVoicePhase === "stopping" || state.scheduleVoicePhase === "idle" && (blocked || !scheduleVoiceRecorder.supported);
    button.classList.toggle("is-recording", state.scheduleVoicePhase === "recording");
    const status = $("scheduleVoiceStatus");
    status.textContent = state.scheduleVoiceMessage; status.hidden = !state.scheduleVoiceMessage;
    root.querySelector('[data-action="parse-schedule-text"]').disabled = blocked || busy;
    $("scheduleAudioFile").disabled = blocked || busy;
    $("scheduleAudioFile").closest("label").classList.toggle("is-disabled", blocked || busy);
    const retry = root.querySelector('[data-action="schedule-voice-retry"]');
    retry.hidden = !state.scheduleVoiceFile || busy; retry.disabled = blocked;
  }

  function cancelScheduleVoice() {
    if (runtime.scheduleVoiceRequest) state.scheduleVoiceMessage = ui.text("已取消语音转写，原有文字已保留。");
    runtime.scheduleVoiceRequest?.abort(); runtime.scheduleVoiceRequest = null;
    state.scheduleVoicePending = false;
    if (scheduleVoiceRecorder.phase !== "idle") scheduleVoiceRecorder.cancel();
    updateScheduleVoiceUi();
  }

  async function transcribeScheduleVoice(file) {
    if (!file || state.scheduleImportBusy || state.scheduleDrafts.length || state.scheduleVoicePending) return;
    const userId = state.user?.id;
    if (!userId) return;
    const controller = new AbortController();
    runtime.scheduleVoiceRequest = controller;
    state.scheduleVoiceFile = file; state.scheduleVoicePending = true;
    state.scheduleVoiceMessage = ui.text("正在把语音转成文字…"); updateScheduleVoiceUi();
    try {
      const [payload] = await features.studyUploads.readFiles([file], 8 * 1024 * 1024);
      if (controller.signal.aborted) return;
      const result = await api("/api/schedule/transcribe", { method: "POST", signal: controller.signal, body: payload });
      if (controller.signal.aborted || state.user?.id !== userId) return;
      const text = [state.scheduleQuickText.trim(), result.text].filter(Boolean).join("\n");
      if (text.length > 6000) throw new Error(ui.text("合并后的文字超过 6000 字，请先缩短输入内容，再重试转写。"));
      state.scheduleQuickText = text;
      if ($("scheduleQuickText")) $("scheduleQuickText").value = text;
      state.scheduleVoiceFile = null;
      state.scheduleVoiceMessage = ui.text("已转成文字，可修改后点击“AI 整理安排”。");
    } catch (error) { if (!controller.signal.aborted && state.user?.id === userId) state.scheduleVoiceMessage = error.message || ui.text("语音转写失败，可以重试。"); }
    finally {
      if (runtime.scheduleVoiceRequest === controller) { runtime.scheduleVoiceRequest = null; state.scheduleVoicePending = false; updateScheduleVoiceUi(); }
    }
  }

  function setScheduleImportStatus(message) {
    if (state.scheduleDraftOrigin === "quick") state.scheduleQuickStatus = message;
    else state.scheduleImportStatus = message;
  }

  function updateScheduleQuickUi() {
    const section = root.querySelector(".schedule-quick");
    if (!section) return;
    const busy = state.scheduleImportBusy && state.scheduleDraftOrigin === "quick";
    section.setAttribute("aria-busy", String(busy));
    const status = $("scheduleQuickStatus");
    status.hidden = !state.scheduleQuickStatus;
    status.textContent = state.scheduleQuickStatus;
    $("scheduleQuickText").disabled = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    const button = section.querySelector('[data-action="parse-schedule-text"]');
    button.textContent = busy ? ui.text("正在整理…") : ui.text("AI 整理安排");
    section.querySelector('[data-action="cancel-schedule-parse"]').hidden = !runtime.scheduleQuickRequest;
    updateScheduleVoiceUi();
  }

  function revealScheduleReview() {
    requestAnimationFrame(() => {
      if (state.page !== "schedule") return;
      const heading = root.querySelector(".schedule-review > h2");
      if (!heading) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  }

  async function parseScheduleQuick() {
    if (state.scheduleImportBusy || state.scheduleVoicePending || state.scheduleVoicePhase !== "idle" || state.scheduleDrafts.length) return;
    const text = state.scheduleQuickText.trim();
    if (!text) throw new Error(ui.text("先写下或说出你的安排，例如“明天下午三点去图书馆”。"));
    const userId = state.user.id;
    const controller = new AbortController();
    runtime.scheduleQuickRequest = controller;
    const started = Date.now();
    state.scheduleDraftOrigin = "quick"; state.scheduleImportBusy = true;
    state.scheduleQuickStatus = ui.text("正在整理日期、时间和安排内容…"); updateScheduleQuickUi();
    const progress = window.setInterval(() => {
      if (state.user?.id !== userId) { controller.abort(); return; }
      const seconds = Math.floor((Date.now() - started) / 1000);
      state.scheduleQuickStatus = ui.message`${seconds >= 12 ? ui.text("AI 仍在整理，请稍候；也可取消后重试。") : ui.text("正在整理日期、时间和安排内容…")}（已等待 ${seconds} 秒）`;
      const status = $("scheduleQuickStatus");
      if (status) status.textContent = state.scheduleQuickStatus;
    }, 1000);
    const timeout = window.setTimeout(() => controller.abort("timeout"), 65000);
    let reveal = false;
    try {
      const result = await api("/api/schedule/parse-text", { method: "POST", signal: controller.signal, body: { text, selectedDate: state.scheduleSelectedDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      if (state.user?.id !== userId || controller.signal.aborted) return;
      state.scheduleReviewError = "";
      state.scheduleDrafts = result.items; state.scheduleSource = ui.text("白话 / 语音输入");
      state.scheduleCalendar = null; state.scheduleFromDate = "";
      state.scheduleQuickStatus = result.items.length ? ui.message`整理出 ${result.items.length} 条安排，请核对后确认加入。${result.duplicateCount ? ui.message`${result.duplicateCount} 条重复安排已标记，默认不勾选。` : ""}${result.clarification || ""}` : result.clarification || (result.duplicateCount ? ui.text("这些安排已存在，已跳过重复项目。") : ui.text("还没有找到明确安排，请补充日期、时间或事情内容。"));
      reveal = Boolean(result.items.length);
    } catch (error) {
      if (state.user?.id === userId) state.scheduleQuickStatus = controller.signal.aborted
        ? controller.signal.reason === "timeout" ? ui.text("整理超时，原文已保留，可重试或手动填写。") : ui.text("已取消整理，原文已保留。")
        : error.message;
    } finally {
      window.clearInterval(progress); window.clearTimeout(timeout);
      if (runtime.scheduleQuickRequest === controller) runtime.scheduleQuickRequest = null;
      if (state.user?.id === userId) {
        state.scheduleImportBusy = false;
        if (state.page === "schedule") { features.coreRender.render(); if (reveal) revealScheduleReview(); }
      }
    }
  }

  return {
    scheduleMonthModel, scheduleQuickHtml, updateScheduleVoiceUi, cancelScheduleVoice, transcribeScheduleVoice,
    setScheduleImportStatus, revealScheduleReview, parseScheduleQuick
  };
};
