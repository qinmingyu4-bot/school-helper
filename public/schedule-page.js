(function (root, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else root.StudyBridgeSchedulePage = create;
})(globalThis, function createSchedulePage(deps) {
  "use strict";
  const {
    ui, state, esc, pageHeader, dailyChecklist, scheduleCalendarView, scheduleMonthModel,
    scheduleClockSignature, dueText, scheduleReviewHtml, scheduleVoiceRecorder
  } = deps;

  function schedulePage() {
    if (state.dailyView === "today") return ui.html`
      <header class="page-header checklist-page-header">
        <div><h1 id="dailyTimelineTitle" tabindex="-1">${ui.getLanguage() === "en" ? "Today’s timeline" : "今日时间线"}</h1></div>
        <button type="button" data-action="daily-back">返回月历</button>
      </header>
      ${dailyChecklist.render(state.scheduleItems, state.courses, deps.dailyOptions?.())}
    `;
    const model = scheduleMonthModel();
    state.scheduleMonth = model.month;
    state.scheduleSelectedDate = model.selectedDate;
    const draft = state.scheduleManualDraft;
    const parts = scheduleCalendarView.renderParts(model, { agendaView: state.scheduleAgendaView, agendaTypes: state.scheduleAgendaTypes, countdown: dueText });
    state.scheduleClockSignature = scheduleClockSignature(model);
    return ui.html`
      ${pageHeader("SCHEDULE", ui.text("日程"), ui.text("一个月历，收好你的课程、作业与生活安排。"))}
      <section class="schedule-layout">
        <div class="schedule-push-entry schedule-page-actions">
          <button type="button" data-action="open-push-settings">系统提醒设置</button>
        </div>
        <div id="scheduleCalendarView" class="planner-view">${parts.calendar}</div>
        ${scheduleCalendarView.courseManagementHtml(state.scheduleItems)}
        <details class="card schedule-manual" id="scheduleManual" ${state.scheduleManualOpen || state.scheduleDraftOrigin === "quick" && state.scheduleDrafts.length ? "open" : ""}>
          <summary><span><b>＋ 新增安排</b><small>${state.scheduleQuickText || state.scheduleDrafts.length ? ui.text("有本机草稿，展开继续核对") : ui.text("课程、作业截止、个人计划，都放在这里")}</small></span><span class="schedule-disclosure" aria-hidden="true">⌄</span></summary>
          ${scheduleQuickHtml(model)}
          ${state.scheduleDraftOrigin === "quick" ? scheduleReviewHtml() : ""}
          <details class="schedule-manual-fields" ${Object.entries(draft).some(([key, value]) => key !== "date" && value) ? "open" : ""}><summary>手动填写详细信息</summary>
          <div class="schedule-manual-form">
            <label class="schedule-field-wide">标题<input id="scheduleTitle" data-manual-field="title" maxlength="160" value="${esc(draft.title || "")}" placeholder="例如 复习 STA437 或 Essay 1 截止"></label>
            <label>类型<select id="scheduleKind" data-manual-field="kind">${[["EVENT", ui.text("个人安排")], ["DDL", ui.text("作业 / 截止")], ["LEC", "Lecture"], ["TUT", "Tutorial"]].map(([kind, label]) => `<option value="${kind}" ${(draft.kind || "EVENT") === kind ? "selected" : ""}>${label}</option>`).join("")}</select></label>
            <label>日期<input id="scheduleDate" data-manual-field="date" type="date" min="2000-01-01" max="2200-12-31" value="${esc(draft.date || model.selectedDate)}"></label>
            <label>开始 / 截止时间<input id="scheduleClock" data-manual-field="time" type="time" value="${esc(draft.time || "")}"></label>
            <label>结束时间（选填，当天）<input id="scheduleEndClock" data-manual-field="endTime" type="time" value="${esc(draft.endTime || "")}"></label>
            <label>课程（选填）<input id="scheduleCourse" data-manual-field="course" maxlength="80" value="${esc(draft.course || "")}" placeholder="例如 STA437"></label>
            <label>地点 / 链接（选填）<input id="scheduleLocation" data-manual-field="location" maxlength="160" value="${esc(draft.location || "")}" placeholder="教室、会议地点或提交入口"></label>
            <label class="schedule-field-wide">备注（选填）<textarea id="scheduleNotes" data-manual-field="notes" maxlength="600" placeholder="补充要求或备注">${esc(draft.notes || "")}</textarea></label>
            <div class="schedule-field-wide schedule-form-actions"><button class="primary" data-action="add-schedule" ${state.scheduleSaving ? "disabled" : ""}>${state.scheduleSaving ? ui.text("正在保存…") : ui.text("保存安排")}</button></div>
          </div>
          </details>
        </details>
        <details class="card planner-import" id="scheduleImportPanel" ${state.scheduleImportOpen || state.scheduleDraftOrigin === "file" && (state.scheduleImportBusy || state.scheduleDrafts.length) ? "open" : ""}>
          <summary><span>从课程文件导入</span><small>上传课表、syllabus 或课程资料，自动提取安排 ⌄</small></summary>
          <div class="schedule-upload">
          <div class="schedule-upload-intro">
            <span class="schedule-kicker">AI IMPORT</span>
            <h2>把课程文件变成日程</h2>
            <p>上传 syllabus 提取 quiz、考试和作业时间；已有课程会自动去重。课表按每周重复，并根据学校校历跳过停课日期。</p>
            <div class="schedule-steps" aria-label="导入步骤"><span><b>1</b> 上传文件</span><span><b>2</b> 核对时间</span><span><b>3</b> 开始倒计时</span></div>
          </div>
          <div class="schedule-upload-controls">
            <div class="schedule-file-row">
              <label class="schedule-file-picker ${state.scheduleImportBusy || state.scheduleDrafts.length ? "is-disabled" : ""}">
                <input id="scheduleFile" aria-label="选择课程文件" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.json" ${state.scheduleImportBusy || state.scheduleDrafts.length ? "disabled" : ""}>
                <span class="schedule-file-symbol" aria-hidden="true">↑</span>
                <span><strong id="scheduleFileName">${esc(state.scheduleUploadFile?.name || ui.text("选择课程文件"))}</strong><small>课表截图、PDF、Word、PPT、Excel 或文字文件</small></span>
              </label>
              <button type="button" class="schedule-remove-file" data-action="remove-schedule-file" ${state.scheduleUploadFile ? "" : "hidden"} ${state.scheduleImportBusy && !deps.extracting ? "disabled" : ""}>移除文件</button>
            </div>
            <div class="schedule-upload-bottom"><small>PDF ≤ 8 MB · 其他文件 ≤ 12 MB</small><button class="primary" data-action="extract-schedule" ${state.scheduleImportBusy || state.scheduleDrafts.length ? "disabled" : ""}>${state.scheduleImportBusy ? ui.text("处理中…") : ui.text("AI 提取时间")}</button></div>
          </div>
          ${state.scheduleImportStatus ? `<p class="schedule-import-status" role="status" aria-live="polite">${esc(state.scheduleImportStatus)}</p>` : ""}
          </div>
        ${state.scheduleDraftOrigin === "file" ? scheduleReviewHtml() : ""}
        </details>
        <div id="scheduleAgendaView" class="planner-view">${parts.agenda}</div>
        <p class="schedule-timezone">日程按录入的日期和钟点显示，出国或切换时区后保持一致。<br>Lecture / Tutorial 按结束时间自动完成；未填写结束时间时，按课表记录的开始时间处理。</p>
      </section>
    `;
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
        <button data-action="cancel-schedule-parse" ${deps.quickPending ? "" : "hidden"}>取消整理</button>
      </div>
      <p class="schedule-voice-hint">${scheduleVoiceRecorder.supported ? ui.text("结束录音后会转成文字，可修改后再整理。录音最多 2 分钟，语音文件最多 8 MB。") : ui.text("直接录音需要安全连接和浏览器支持；可导入语音文件，或点手机键盘的麦克风输入。")}</p>
      ${state.scheduleDrafts.length && state.scheduleDraftOrigin === "file" ? ui.html`<p>请先确认或取消课程文件的待加入项目，再整理新的安排。</p>` : ""}
      <p id="scheduleVoiceStatus" role="status" aria-live="polite" ${state.scheduleVoiceMessage ? "" : "hidden"}>${esc(state.scheduleVoiceMessage)}</p>
      <p id="scheduleQuickStatus" class="schedule-import-status" role="status" aria-live="polite" ${state.scheduleQuickStatus ? "" : "hidden"}>${esc(state.scheduleQuickStatus)}</p>
    </section>`;
  }

  return { schedulePage };
});
