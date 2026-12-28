"use strict";

window.StudyBridgeModules.scheduleReview = function ({
  $, api, esc, features, root, runtime, scheduleDraftDisclosure, scheduleImport, state, ui
}) {
  function scheduleClockSignature(model) {
    return JSON.stringify([model.today, model.next?.docId, model.upcoming.length, model.completed.length, model.overdue.length, model.ongoing.map((item) => item.docId)]);
  }

  function scheduleReviewHtml() {
    if (!state.scheduleDrafts.length) return "";
    return ui.html`<article class="card schedule-review"><p data-draft-storage role="status">${ui.text(runtime.draftSaveError ? "本机草稿保存失败，请保留页面。" : "草稿仅保存在本机，确认后才加入账号日程。")}</p><h2 tabindex="-1">核对提取结果（${state.scheduleDrafts.length} 条）</h2>
      <p>${esc(state.scheduleSource)} · ${ui.text("先看课程和时间，勾选要加入的项目；需要更改时再点「修改」。")}</p>
      <fieldset ${state.scheduleImportBusy ? "disabled" : ""}>
      ${state.scheduleDrafts.some((item) => item.weekly) ? scheduleCalendarHtml() : ""}
      <div class="schedule-review-toolbar"><label><input type="checkbox" data-review-select-all>全选</label><span data-review-selected-count aria-live="polite">已选 ${state.scheduleDrafts.filter((item) => item.selected).length} 项</span><button type="button" data-action="collapse-schedule-review">收起全部</button></div>
      <div class="schedule-review-validation" data-review-validation role="status" aria-live="polite" hidden><b data-review-validation-text></b><button type="button" data-action="focus-schedule-issue">定位待补充项</button></div>
      ${state.scheduleDrafts.map((item, index) => scheduleDraftHtml(item, index)).join("")}
      <div class="schedule-review-actions">${features.scheduleImport.scheduleSaveProgressHtml()}<span data-review-selected-count aria-live="polite">已选 ${state.scheduleDrafts.filter((item) => item.selected).length} 项</span><button class="primary" data-action="confirm-schedule">${state.scheduleImportProgress ? ui.text("正在加入…") : ui.text("确认加入")}</button><button data-action="cancel-schedule">取消</button></div>
      </fieldset>
      ${state.scheduleDraftOrigin === "file" && state.scheduleImportedCourses.length ? ui.html`<p class="schedule-review-footnote">已识别的课程已自动加入「对话与课程」，取消预览不会删除课程。</p>` : ""}
      </article>`;
  }

  function scheduleDraftSummary(item) {
    const valid = item.weekly ? scheduleImport.validWeekly(item.weekly) : scheduleImport.validTime(item.startsAt);
    const parts = scheduleImport.draftDateTime(item);
    return {
      title: item.title.trim() || ui.text("未命名项目"), kind: item.kind === "EVENT" ? ui.text("个人安排") : item.kind,
      time: item.weekly ? ui.message`每周${item.weekly.weekdays.map((weekday) => (ui.getLanguage() === "en" ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["日", "一", "二", "三", "四", "五", "六"])[weekday]).join("、") || ui.text("（待补星期）")} ${item.weekly.startTime || ui.text("时间待补充")}${item.weekly.endTime ? `–${item.weekly.endTime}` : ""}` : valid ? `${item.startsAt.replace("T", " ")}${item.endsAt ? ` → ${item.endsAt.replace("T", " ")}` : ""}` : parts.date ? `${parts.date} · ${item.timeAmbiguity ? ui.message`“${item.timeAmbiguity.text}”待确认时段` : ui.text("时间待补充")}` : parts.time ? ui.message`日期待补充 · ${parts.time}` : ui.text("日期 / 时间待补充"),
      context: [item.course, item.location].filter(Boolean).join(" · "), notes: item.notes.trim(),
      warning: item.warning || ""
    };
  }

  function scheduleDraftHtml(item, index) {
    const summary = scheduleDraftSummary(item);
    const parts = scheduleImport.draftDateTime(item);
    const open = scheduleDraftDisclosure.get(item) === true;
    return ui.html`<section class="schedule-draft" data-draft="${index}">
      <label class="schedule-review-select"><input type="checkbox" data-draft-field="selected" aria-label="加入日程：${esc(summary.title)}" ${item.selected ? "checked" : ""}></label>
      <details class="schedule-draft-editor" data-review-editor="${index}" ${open ? "open" : ""}>
        <summary class="schedule-draft-summary"><b data-review-title>${esc(summary.title)}</b><span class="schedule-review-toggle"><span class="schedule-review-edit-label">修改</span><span class="schedule-review-close-label">收起</span><span class="schedule-review-chevron" aria-hidden="true">⌄</span></span>
          <span class="schedule-review-meta"><span data-review-kind>${esc(summary.kind)}</span><span data-review-time>${esc(summary.time)}</span></span>
          <span class="schedule-review-context" data-review-context ${summary.context ? "" : "hidden"}>${esc(summary.context)}</span>
          <span class="schedule-review-required" data-review-required hidden></span>
          <span class="schedule-review-duplicate" data-review-duplicate ${scheduleImport.duplicateNotice(item) ? "" : "hidden"}>${esc(scheduleDraftDuplicateSummary(item))}</span>
          <span class="schedule-review-warning" data-review-warning ${summary.warning ? "" : "hidden"}>有待核对信息，展开查看</span>
        </summary>
        <div class="schedule-draft-fields">
        ${item.timeAmbiguity ? ui.html`<div class="schedule-time-choices" role="group" aria-label="确认原文时间" data-review-time-choices><p>已识别“${esc(item.timeAmbiguity.text)}”，请选择时段（均为上述日期）：</p>${item.timeAmbiguity.options.map((time) => `<button type="button" data-action="choose-schedule-time" data-time="${esc(time)}" aria-pressed="${parts.time === time}">${time.startsWith("00:") ? ui.text("当天凌晨") : time.startsWith("12:") ? ui.text("中午") : Number(time.slice(0, 2)) < 12 ? ui.text("上午") : Number(time.slice(0, 2)) < 18 ? ui.text("下午") : ui.text("晚上")} ${esc(time)}</button>`).join("")}</div>` : ""}
        <div class="inline-fields"><label>类型<select data-draft-field="kind">${(item.weekly ? ["LEC", "TUT"] : ["EVENT", "DDL", "LEC", "TUT"]).map((kind) => `<option value="${kind}" ${item.kind === kind ? "selected" : ""}>${kind === "EVENT" ? ui.text("个人安排") : kind}</option>`).join("")}</select></label>
        ${item.weekly ? ui.html`<label>每周上课时间<input type="time" data-weekly-field="startTime" value="${esc(item.weekly.startTime)}"></label><label>结束时间<input type="time" data-weekly-field="endTime" value="${esc(item.weekly.endTime)}"></label>` : ui.html`<label>日期<input type="date" data-draft-field="date" value="${esc(parts.date)}"></label><label><span data-review-time-label>时间${!parts.time ? item.timeAmbiguity ? ui.text("（待确认时段）") : ui.text("（待补充）") : ""}</span><input type="time" data-draft-field="time" value="${esc(parts.time)}"></label><label>结束日期与时间（选填）<input type="datetime-local" data-draft-field="endsAt" value="${esc(item.endsAt || "")}"></label>`}</div>
        ${item.weekly ? ui.html`<div class="schedule-weekdays" aria-label="每周上课日">${["日", "一", "二", "三", "四", "五", "六"].map((day, weekday) => ui.html`<label><input type="checkbox" data-weekday="${weekday}" ${item.weekly.weekdays.includes(weekday) ? "checked" : ""}>周${day}</label>`).join("")}</div><p class="muted">每周重复；只在授课日安排，跳过官网停课日期。</p>` : ""}
        <label>标题<input data-draft-field="title" value="${esc(item.title)}" maxlength="160"></label>
        <div class="inline-fields"><label>课程<input data-draft-field="course" value="${esc(item.course)}"></label><label>地点 / 链接<input data-draft-field="location" value="${esc(item.location)}"></label></div>
        <label>备注<textarea data-draft-field="notes">${esc(item.notes)}</textarea></label>
        ${item.evidence ? ui.html`<p class="muted">原文：${esc(item.evidence)}</p>` : ""}
        <p class="schedule-review-duplicate" data-review-detail-duplicate ${scheduleImport.duplicateNotice(item) ? "" : "hidden"}>${esc(ui.text(scheduleImport.duplicateNotice(item)))}</p>
        <p class="schedule-warning" data-review-detail-warning ${item.warning ? "" : "hidden"}>${item.warning ? ui.message`需核对：${esc(item.warning)}` : ""}</p>
        </div>
      </details>
    </section>`;
  }

  function refreshScheduleDraftSummary(section, item) {
    if (!section || !item) return;
    const summary = scheduleDraftSummary(item);
    for (const key of ["title", "kind", "time", "context"]) {
      const element = section.querySelector(`[data-review-${key}]`);
      if (!element) continue;
      const value = summary[key];
      element.textContent = value || "";
      element.hidden = !value;
    }
    const warning = section.querySelector("[data-review-warning]");
    if (warning) warning.hidden = !summary.warning || scheduleImport.draftIssues(item).length > 0;
    const detailWarning = section.querySelector("[data-review-detail-warning]");
    if (detailWarning) { detailWarning.textContent = summary.warning ? ui.message`需核对：${summary.warning}` : ""; detailWarning.hidden = !summary.warning; }
    section.querySelectorAll('[data-action="choose-schedule-time"]').forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.time === scheduleImport.draftDateTime(item).time)));
    applyScheduleDraftValidation(section, item);
    updateScheduleReviewValidationNotice();
    const duplicate = section.querySelector("[data-review-duplicate]");
    if (duplicate) { duplicate.textContent = scheduleDraftDuplicateSummary(item); duplicate.hidden = !duplicate.textContent; }
    const detailDuplicate = section.querySelector("[data-review-detail-duplicate]");
    if (detailDuplicate) { detailDuplicate.textContent = ui.text(scheduleImport.duplicateNotice(item)); detailDuplicate.hidden = !detailDuplicate.textContent; }
    section.querySelector('[data-draft-field="selected"]').setAttribute("aria-label", ui.message`加入日程：${summary.title}`);
  }

  function scheduleDraftDuplicateSummary(item) {
    if (!scheduleImport.duplicateNotice(item)) return "";
    const review = item.duplicateReview;
    return review.duplicate ? ui.text("已有安排，默认不选") : review.coverageUnknown ? ui.text("有重复安排，学期范围待核对") : ui.message`仅添加 ${review.newCount} 次新增安排`;
  }

  function applyScheduleDraftValidation(section, item) {
    const allIssues = scheduleImport.draftIssues(item);
    const issues = item.selected ? allIssues : [];
    const timeLabel = section.querySelector("[data-review-time-label]");
    if (timeLabel) timeLabel.textContent = scheduleImport.draftDateTime(item).time ? ui.text("时间") : item.timeAmbiguity ? ui.text("时间（待确认时段）") : ui.text("时间（待补充）");
    section.classList.toggle("has-input-issues", issues.length > 0);
    const badge = section.querySelector("[data-review-required]");
    if (badge) { badge.textContent = allIssues.length ? ui.message`待补充：${allIssues.map((issue) => ui.text(issue.label)).join("、")}` : ""; badge.hidden = !allIssues.length; }
    section.querySelectorAll('.schedule-draft-fields [data-draft-field], [data-weekly-field], .schedule-weekdays').forEach((control) => {
      const field = control.dataset.draftField || control.dataset.weeklyField || "weekdays";
      const issue = issues.find((entry) => entry.field === field);
      const id = `schedule-issue-${section.dataset.draft}-${field}`;
      let hint = section.querySelector(`#${id}`);
      if (issue) {
        control.setAttribute("aria-invalid", "true"); control.setAttribute("aria-describedby", id);
        if (field === "weekdays") control.setAttribute("tabindex", "-1");
        if (!hint) { hint = document.createElement("small"); hint.id = id; hint.className = "schedule-field-error"; (control.closest("label") || control).append(hint); }
        hint.textContent = issue.message;
      } else { control.removeAttribute("aria-invalid"); control.removeAttribute("aria-describedby"); hint?.remove(); }
    });
  }

  function updateScheduleReviewValidationNotice() {
    const notice = root.querySelector("[data-review-validation]");
    if (!notice) return;
    const pending = state.scheduleDrafts.filter((item) => item.selected && scheduleImport.draftIssues(item).length);
    const needsCalendar = !state.scheduleCalendar && state.scheduleDrafts.some((item) => item.selected && item.weekly);
    notice.hidden = !pending.length && !needsCalendar && !state.scheduleReviewError;
    notice.querySelector("[data-review-validation-text]").textContent = state.scheduleReviewError || (needsCalendar ? ui.text(state.scheduleCalendarScopes.length ? "请先匹配校历，或手动确认学期范围，再加入每周课程。" : "请补充一次学期范围，再加入每周课程。") : pending.length ? ui.message`已选项目中有 ${pending.length} 项待补充，点开修改或取消勾选。` : "");
    notice.querySelector('[data-action="focus-schedule-issue"]').hidden = !pending.length && !needsCalendar;
  }

  function focusScheduleDraftIssue() {
    if (!state.scheduleCalendar && state.scheduleDrafts.some((item) => item.selected && item.weekly)) {
      const calendar = root.querySelector("#scheduleCalendarDetails");
      if (calendar) {
        state.scheduleCalendarOpen = true;
        calendar.open = true;
        const matcher = calendar.querySelector("[data-calendar-matcher]");
        if (!matcher) { state.scheduleCalendarEditing = true; calendar.querySelector("details").open = true; }
        const fields = [...(matcher || calendar).querySelectorAll("input, select")];
        (fields.find((field) => !field.value) || fields[0])?.focus({ preventScroll: true });
        calendar.scrollIntoView({ block: "center" }); return;
      }
    }
    const section = root.querySelector(".schedule-draft.has-input-issues");
    if (!section) { root.querySelector("[data-review-validation]")?.scrollIntoView({ block: "center" }); return; }
    const details = section.querySelector("details");
    details.open = true;
    const item = state.scheduleDrafts[Number(section.dataset.draft)];
    scheduleDraftDisclosure.set(item, true);
    const field = section.querySelector('[aria-invalid="true"]');
    field?.focus({ preventScroll: true });
    (field || section).scrollIntoView({ block: "center" });
  }

  function collapseScheduleReview() {
    state.scheduleDrafts.forEach((item) => scheduleDraftDisclosure.set(item, false));
    state.scheduleCalendarOpen = false;
    root.querySelectorAll("[data-review-editor], #scheduleCalendarDetails").forEach((details) => { details.open = false; });
  }

  function selectScheduleDrafts(selected) {
    if (state.scheduleImportBusy) return;
    state.scheduleReviewError = "";
    state.scheduleDrafts.forEach((item) => { item.selected = selected; item.selectionTouched = true; });
    root.querySelectorAll('[data-draft-field="selected"]').forEach((input) => { input.checked = selected; });
    updateSchedulePreviewCount();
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
      features.coreRender.render(); focusScheduleDraftIssue(); return;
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
      refreshScheduleDraftSummary(section, draft);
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

  function clearScheduleFilePreview() {
    state.scheduleDrafts = [];
    state.scheduleSource = "";
    state.scheduleImportedCourses = [];
    state.scheduleReviewError = "";
    state.scheduleCalendar = null;
    state.scheduleCalendarNotice = "";
    state.scheduleCalendarScopes = [];
    state.scheduleCalendarMatch = { year: "", season: "", scopeId: "" };
    state.scheduleCalendarMatchNotice = "";
    state.scheduleCalendarDraft = { startDate: "", endDate: "", breaks: "", timeZone: "" };
    state.scheduleCalendarEditing = false;
    state.scheduleCalendarOpen = false;
    state.scheduleFromDate = "";
  }

  function removeScheduleFile() {
    if (state.scheduleImportBusy && !runtime.scheduleExtractionRequest) return;
    if (runtime.scheduleExtractionRequest) {
      runtime.scheduleExtractionRequest.abort();
      runtime.scheduleExtractionRequest = null;
      state.scheduleImportBusy = false;
    }
    const hadImportedCourses = state.scheduleDraftOrigin === "file" && state.scheduleImportedCourses.length;
    state.scheduleUploadFile = null;
    if (state.scheduleDraftOrigin === "file") clearScheduleFilePreview();
    state.scheduleImportOpen = true;
    state.scheduleImportStatus = hadImportedCourses
      ? ui.text("已移除文件和导入预览。已识别并加入的课程仍可在「对话与课程」中管理。")
      : ui.text("已移除文件，可以重新选择。");
    features.coreRender.render();
    $("scheduleFile")?.focus({ preventScroll: true });
  }

  return {
    applyScheduleCalendarDraft, clearScheduleFilePreview, collapseScheduleReview, focusScheduleDraftIssue,
    matchScheduleCalendar, refreshScheduleDraftSummary, refreshScheduleDuplicateReview,
    removeScheduleFile, scheduleClockSignature, scheduleReviewHtml, selectScheduleDrafts,
    updateSchedulePreviewCount, updateScheduleReviewValidationNotice
  };
};
