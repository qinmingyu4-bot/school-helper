"use strict";

window.StudyBridgeModules.scheduleCalendar = function ({
  api, dailyChecklist, esc, features, root, runtime, scheduleCalendarView, scheduleDraftDisclosure,
  scheduleImport, state, ui
}) {
  function schedulePage() {
    if (state.dailyView === "today") return ui.html`
      <header class="page-header checklist-page-header">
        <div><h1 id="dailyTimelineTitle" tabindex="-1">${ui.getLanguage() === "en" ? "Today’s timeline" : "今日时间线"}</h1></div>
        <button type="button" data-action="daily-back">返回月历</button>
      </header>
      ${dailyChecklist.render(state.scheduleItems, state.courses, features.scheduleDaily.scheduleDailyOptions)}
    `;
    const model = features.scheduleQuick.scheduleMonthModel();
    state.scheduleMonth = model.month;
    state.scheduleSelectedDate = model.selectedDate;
    const draft = state.scheduleManualDraft;
    const parts = scheduleCalendarView.renderParts(model, { agendaView: state.scheduleAgendaView, agendaTypes: state.scheduleAgendaTypes, countdown: features.coreText.dueText });
    state.scheduleClockSignature = features.scheduleReview.scheduleClockSignature(model);
    return ui.html`
      ${features.coreShell.pageHeader("SCHEDULE", ui.text("日程"), ui.text("一个月历，收好你的课程、作业与生活安排。"))}
      <section class="schedule-layout">
        <div class="schedule-push-entry schedule-page-actions">
          <button type="button" data-action="open-push-settings">系统提醒设置</button>
        </div>
        <div id="scheduleCalendarView" class="planner-view">${parts.calendar}</div>
        ${scheduleCalendarView.courseManagementHtml(state.scheduleItems)}
        <details class="card schedule-manual" id="scheduleManual" ${state.scheduleManualOpen || state.scheduleDraftOrigin === "quick" && state.scheduleDrafts.length ? "open" : ""}>
          <summary><span><b>＋ 新增安排</b><small>${state.scheduleQuickText || state.scheduleDrafts.length ? ui.text("有本机草稿，展开继续核对") : ui.text("课程、作业截止、个人计划，都放在这里")}</small></span><span class="schedule-disclosure" aria-hidden="true">⌄</span></summary>
          ${features.scheduleQuick.scheduleQuickHtml(model)}
          ${state.scheduleDraftOrigin === "quick" ? features.scheduleReview.scheduleReviewHtml() : ""}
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
              <button type="button" class="schedule-remove-file" data-action="remove-schedule-file" ${state.scheduleUploadFile ? "" : "hidden"} ${state.scheduleImportBusy && !runtime.scheduleExtractionRequest ? "disabled" : ""}>移除文件</button>
            </div>
            <div class="schedule-upload-bottom"><small>PDF ≤ 8 MB · 其他文件 ≤ 12 MB</small><button class="primary" data-action="extract-schedule" ${state.scheduleImportBusy || state.scheduleDrafts.length ? "disabled" : ""}>${state.scheduleImportBusy ? ui.text("处理中…") : ui.text("AI 提取时间")}</button></div>
          </div>
          ${state.scheduleImportStatus ? `<p class="schedule-import-status" role="status" aria-live="polite">${esc(state.scheduleImportStatus)}</p>` : ""}
          </div>
        ${state.scheduleDraftOrigin === "file" ? features.scheduleReview.scheduleReviewHtml() : ""}
        </details>
        <div id="scheduleAgendaView" class="planner-view">${parts.agenda}</div>
        <p class="schedule-timezone">日程按录入的日期和钟点显示，出国或切换时区后保持一致。<br>Lecture / Tutorial 按结束时间自动完成；未填写结束时间时，按课表记录的开始时间处理。</p>
      </section>
    `;
  }

  function scheduleCalendarHtml() {
    const calendar = state.scheduleCalendar;
    const draft = state.scheduleCalendarDraft;
    let count = null;
    try { if (calendar) count = scheduleImport.deduplicate(scheduleImport.expandWeekly(state.scheduleDrafts.filter((item) => item.selected), calendar, { fromDate: state.scheduleFromDate }), state.scheduleItems).items.length; } catch {}
    return ui.html`<details class="schedule-calendar" id="scheduleCalendarDetails" ${state.scheduleCalendarOpen ? "open" : ""}>
      <summary class="schedule-calendar-summary"><span><strong>学期与停课规则</strong>${calendar?.campus || calendar?.faculty ? `<span class="schedule-calendar-count">${esc([calendar.campus, calendar.faculty].filter(Boolean).join(" · "))}</span>` : ""}<span class="schedule-calendar-range">${calendar ? calendar.teachingPeriods.map((period) => `${esc(period.startDate)} — ${esc(period.endDate)}`).join("；") : ui.text(state.scheduleCalendarScopes.length ? "待匹配校历" : "待补充学期范围")}</span><span class="schedule-calendar-count" data-schedule-preview-count>${calendar ? count !== null ? ui.message`新增 ${count} 次安排（自动跳过重复）` : ui.text("课程信息补齐后显示安排数量") : ui.text(state.scheduleCalendarScopes.length ? "补齐缺少的信息，即可读取校历存档。" : "所有每周课程共用，只需填写一次。")}</span></span><span class="schedule-review-toggle"><span class="schedule-review-edit-label">查看 / 修改</span><span class="schedule-review-close-label">收起</span><span class="schedule-review-chevron" aria-hidden="true">⌄</span></span></summary>
      <div class="schedule-calendar-details"><p>${esc(ui.text(!calendar && state.scheduleCalendarScopes.length ? "课程已识别。补齐下方信息，即可匹配校历存档。" : state.scheduleCalendarNotice))}</p>
      ${calendar ? ui.html`<p><strong>${esc([calendar.school, calendar.campus, calendar.faculty, calendar.label].filter(Boolean).join(" · "))}</strong></p><p>从 ${esc(state.scheduleFromDate)} 起生成；自动跳过停课日期。</p>
      <p>停课：${calendar.breaks.length ? calendar.breaks.map((pause) => `${esc(pause.startDate)}${pause.endDate !== pause.startDate ? ` — ${esc(pause.endDate)}` : ""} ${esc(pause.label)}`).join("；") : ui.text("本次校历未列出范围内的停课日")}</p>
      ${(calendar.sources || []).map((source) => `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)}</a>`).join(" · ")}` : !state.scheduleCalendarScopes.length ? ui.html`<p class="schedule-warning">只需填写一次学期范围，所有已识别的每周课程都会使用它。</p>` : ""}
      ${!calendar && state.scheduleCalendarScopes.length ? scheduleCalendarMatcherHtml() : ""}
      <details id="scheduleCalendarEditor" ${state.scheduleCalendarEditing || !calendar && !state.scheduleCalendarScopes.length ? "open" : ""}><summary>手动确认或调整本学期</summary><div class="inline-fields"><label>授课开始<input type="date" data-calendar-field="startDate" value="${esc(draft.startDate)}"></label><label>最后授课日<input type="date" data-calendar-field="endDate" value="${esc(draft.endDate)}"></label></div><label>停课日期（每行一个日期或起止范围）<textarea data-calendar-field="breaks" placeholder="2026-10-12&#10;2026-10-26 / 2026-10-30">${esc(draft.breaks)}</textarea></label></details>
      </div></details>${calendar?.notice ? `<p class="schedule-warning">${esc(ui.text(calendar.notice))}</p>` : ""}`;
  }

  function scheduleCalendarMatcherHtml() {
    const match = state.scheduleCalendarMatch;
    return ui.html`<div data-calendar-matcher>
      ${match.campus ? ui.html`<p>已确定校区 <strong>${esc(match.campus)}</strong></p>` : ""}
      <div class="inline-fields"><label>年份<input type="number" min="2000" max="2100" data-calendar-match="year" value="${esc(match.year)}" placeholder="2027"></label>
      <label>学期<select data-calendar-match="season"><option value="">请选择学期</option>${["winter", "spring", "summer", "fall", "full-year"].map((value) => `<option value="${value}" ${match.season === value ? "selected" : ""}>${{ winter: "Winter", spring: "Spring", summer: "Summer", fall: "Fall", "full-year": "Fall–Winter" }[value]}</option>`).join("")}</select></label></div>
      <label>${ui.text(match.campus ? "学院" : "校区 / 学院")}<select data-calendar-match="scopeId"><option value="">${ui.text(match.campus ? "请选择课表所属学院" : "请选择课表所属校区 / 学院")}</option>${state.scheduleCalendarScopes.map((scope) => `<option value="${esc(scope.id)}" ${match.scopeId === scope.id ? "selected" : ""}>${esc(match.campus ? scope.faculty : scope.label)}</option>`).join("")}</select></label>
      <p><button type="button" data-action="match-schedule-calendar" ${state.scheduleCalendarMatching ? "disabled" : ""}>${state.scheduleCalendarMatching ? ui.text("正在匹配存档…") : ui.text("匹配校历存档")}</button></p>
      ${state.scheduleCalendarMatchNotice ? `<p class="schedule-warning" role="status">${esc(ui.text(state.scheduleCalendarMatchNotice))}</p>` : ""}
      </div>`;
  }

  async function matchScheduleCalendar() {
    if (state.scheduleImportBusy || !state.scheduleDrafts.length) return;
    const match = state.scheduleCalendarMatch;
    if (!match.year || !match.season || !match.scopeId) {
      state.scheduleCalendarMatchNotice = ui.text("请补齐上方缺少的信息。");
      state.scheduleCalendarOpen = true;
      features.coreRender.render(); features.scheduleReview.focusScheduleDraftIssue(); return;
    }
    const userId = state.user.id;
    const drafts = state.scheduleDrafts;
    state.scheduleCalendarMatching = true;
    state.scheduleImportBusy = true;
    state.scheduleCalendarMatchNotice = "";
    features.coreRender.render();
    try {
      const courseCodes = [...new Set(drafts.map((item) => item.course).join(" ").match(/\b[A-Z]{2,4}\d{2,4}(?:[A-Z]\d[A-Z]?)?\b/g) || [])];
      const result = await api("/api/schedule/calendar", { method: "POST", body: { year: Number(match.year), season: match.season, scopeId: match.scopeId, courseCodes } });
      if (state.user?.id !== userId || state.scheduleDrafts !== drafts) return;
      if (!result.calendar) {
        state.scheduleCalendarMatchNotice = ui.text("存档中暂时没有这个学期的校历。请核对所选范围，或展开下方手动填写；已识别的课程仍保留。");
        return;
      }
      const calendar = result.calendar;
      state.scheduleCalendar = calendar;
      state.scheduleCalendarNotice = result.notice || "";
      state.scheduleCalendarDraft = { startDate: calendar.teachingPeriods[0].startDate, endDate: calendar.teachingPeriods.at(-1).endDate,
        breaks: scheduleImport.nonTeachingRanges(calendar).map((pause) => `${pause.startDate} / ${pause.endDate}`).join("\n"), timeZone: calendar.timeZone };
      state.scheduleCalendarOpen = false;
      state.scheduleCalendarEditing = false;
      state.scheduleReviewError = "";
      refreshScheduleDuplicateReview();
    } catch (error) {
      if (state.user?.id === userId && state.scheduleDrafts === drafts) state.scheduleCalendarMatchNotice = error.message;
    } finally {
      if (state.user?.id === userId) {
        state.scheduleCalendarMatching = false;
        state.scheduleImportBusy = false;
        features.coreRender.render();
      }
    }
  }

  function applyScheduleCalendarDraft() {
    const draft = state.scheduleCalendarDraft;
    try {
      const breaks = draft.breaks.split(/\n/).filter((line) => line.trim()).map((line) => {
        const dates = line.match(/\d{4}-\d{2}-\d{2}/g) || [];
        if (dates.length < 1 || dates.length > 2) throw new Error(ui.text("每行填写一个停课日期，或一个起止日期范围。"));
        return { startDate: dates[0], endDate: dates[1] || dates[0], label: ui.text("手动确认停课") };
      });
      state.scheduleCalendar = scheduleImport.normalizeCalendar({ label: ui.text("手动确认的学期"), timeZone: draft.timeZone, teachingPeriods: [{ startDate: draft.startDate, endDate: draft.endDate }], breaks, sources: [], replacements: [] });
      state.scheduleCalendarNotice = ui.text("学期范围已手动确认；按这些日期生成每周安排。");
      refreshScheduleDuplicateReview();
    } catch (error) { state.scheduleCalendar = null; state.scheduleCalendarNotice = error.message; }
    state.scheduleCalendarEditing = true;
    state.scheduleCalendarOpen = true;
    features.coreRender.render();
  }

  function refreshScheduleDuplicateReview() {
    const previous = state.scheduleDrafts;
    state.scheduleDrafts = scheduleImport.reviewDuplicates(previous, state.scheduleItems, { calendar: state.scheduleCalendar, fromDate: state.scheduleFromDate, timeZone: state.scheduleCalendar?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone, preserveSelection: true }).items;
    state.scheduleDrafts.forEach((item, index) => { if (scheduleDraftDisclosure.has(previous[index])) scheduleDraftDisclosure.set(item, scheduleDraftDisclosure.get(previous[index])); });
    root.querySelectorAll(".schedule-draft[data-draft]").forEach((section) => { const item = state.scheduleDrafts[Number(section.dataset.draft)]; if (item) section.querySelector('[data-draft-field="selected"]').checked = item.selected; });
  }

  function updateSchedulePreviewCount() {
    root.querySelectorAll(".schedule-draft[data-draft]").forEach((section) => {
      const draft = state.scheduleDrafts[Number(section.dataset.draft)];
      if (draft?.weekly && scheduleImport.validWeekly(draft.weekly) && draft.warning === "星期或上课时间未识别完整，请仅补充缺失信息。") {
        draft.warning = "";
        section.querySelector(".schedule-warning")?.remove();
      }
      if (draft && !draft.weekly && scheduleImport.validTime(draft.startsAt) && [ui.text("日期或时间不完整，请补全后确认。"), ui.text("日期已识别，请补充具体时间后确认。")].includes(draft.warning)) { draft.warning = ""; section.querySelector(".schedule-warning")?.remove(); }
      if (draft && draft.warning === "结束时间无效或早于开始时间，请核对。" && (!draft.endsAt || scheduleImport.validTime(draft.endsAt) && draft.endsAt > draft.startsAt)) { draft.warning = ""; section.querySelector(".schedule-warning")?.remove(); }
      features.scheduleReview.refreshScheduleDraftSummary(section, draft);
    });
    const selectedCount = state.scheduleDrafts.filter((item) => item.selected).length;
    root.querySelectorAll("[data-review-selected-count]").forEach((element) => { element.textContent = ui.message`已选 ${selectedCount} 项`; });
    const selectAll = root.querySelector("[data-review-select-all]");
    if (selectAll) { selectAll.checked = selectedCount === state.scheduleDrafts.length; selectAll.indeterminate = selectedCount > 0 && selectedCount < state.scheduleDrafts.length; }
    const preview = root.querySelector("[data-schedule-preview-count]");
    if (!preview || !state.scheduleCalendar) return;
    try { preview.textContent = ui.message`新增 ${scheduleImport.deduplicate(scheduleImport.expandWeekly(state.scheduleDrafts.filter((item) => item.selected), state.scheduleCalendar, { fromDate: state.scheduleFromDate }), state.scheduleItems).items.length} 次安排（自动跳过重复）`; }
    catch { preview.textContent = ui.text("课程信息补齐后显示安排数量"); }
  }

  return {
    schedulePage, scheduleCalendarHtml, matchScheduleCalendar, applyScheduleCalendarDraft,
    refreshScheduleDuplicateReview, updateSchedulePreviewCount
  };
};
