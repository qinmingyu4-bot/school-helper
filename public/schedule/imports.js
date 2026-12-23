"use strict";

window.StudyBridgeModules.scheduleImports = function ({
  $, api, esc, features, root, runtime, scheduleImport, setToast, state, ui
}) {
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

  async function extractScheduleFile() {
    if (state.scheduleImportBusy || state.scheduleDrafts.length) return;
    features.scheduleQuick.cancelScheduleVoice();
    const file = $("scheduleFile")?.files?.[0] || state.scheduleUploadFile;
    if (!file) throw new Error(ui.text("请先选择一个文件。"));
    features.studyUploads.validateUploadFile(file);
    if (/\.pdf$/i.test(file.name) && file.size > 8 * 1024 * 1024) throw new Error(ui.text("PDF 最大支持 8 MB。"));
    state.scheduleDraftOrigin = "file";
    state.scheduleImportBusy = true;
    const controller = new AbortController();
    runtime.scheduleExtractionRequest = controller;
    const started = Date.now();
    let phase = "uploading";
    const messages = {
      uploading: ui.text("正在上传文件…"),
      recognizing: ui.text("正在识别课程和时间；图片识别需要一些时间…"),
      "recognizing-deeper": ui.text("首次识别结果不完整，正在仔细核对课程和时间…"),
      "calendar-cache": ui.text("课程已识别，正在匹配校历存档…"),
      "calendar-cached": ui.text("已找到匹配的校历存档，正在整理预览…"),
      "calendar-search": ui.text("课程已识别，存档未匹配，正在核对学校官网校历…"),
      reviewing: ui.text("正在检查重复安排并准备预览…")
    };
    const progress = (next = phase) => {
      if (controller.signal.aborted) return;
      if (messages[next]) phase = next;
      state.scheduleImportStatus = ui.message`${messages[phase]} 已等待 ${Math.floor((Date.now() - started) / 1000)} 秒`;
      const status = root.querySelector("#scheduleImportPanel .schedule-import-status");
      if (status) status.textContent = state.scheduleImportStatus;
    };
    progress();
    const timer = setInterval(progress, 1000);
    features.coreRender.render();
    try {
      const [payload] = await features.studyUploads.readFiles([file]);
      controller.signal.throwIfAborted();
      const result = await api("/api/schedule/extract", { method: "POST", signal: controller.signal,
        headers: { accept: "text/event-stream" }, onProgress: progress,
        body: { ...payload, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      if (controller.signal.aborted) return;
      for (const course of result.courses || []) if (!state.courses.some((item) => item.id === course.id)) state.courses.push(course);
      state.scheduleImportedCourses = result.courses || [];
      state.scheduleReviewError = "";
      state.scheduleDrafts = result.items;
      state.scheduleSource = result.fileName;
      state.scheduleCalendar = result.calendar || null;
      state.scheduleCalendarNotice = result.calendarNotice || "";
      state.scheduleCalendarScopes = result.calendarScopes || [];
      const hint = result.termHint || {};
      state.scheduleCalendarMatch = result.calendarMatch || { year: hint.year || "", season: hint.season || "", scopeId: state.scheduleCalendarScopes.find((scope) => scope.campus === hint.campus && scope.faculty === hint.faculty)?.id || "" };
      state.scheduleCalendarMatchNotice = "";
      state.scheduleFromDate = result.importFromDate || scheduleImport.todayInZone(result.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
      state.scheduleCalendarEditing = false;
      state.scheduleCalendarOpen = false;
      state.scheduleCalendarDraft = { startDate: result.calendar?.teachingPeriods[0]?.startDate || "", endDate: result.calendar?.teachingPeriods.at(-1)?.endDate || "", breaks: (result.calendar ? scheduleImport.nonTeachingRanges(result.calendar) : []).map((pause) => `${pause.startDate} / ${pause.endDate}`).join("\n"), timeZone: result.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone };
      state.scheduleImportStatus = result.items.length ? ui.message`提取到 ${result.items.length} 条待核对安排${result.duplicateCount ? ui.message`，发现 ${result.duplicateCount} 项重复，已标记已有安排并默认取消勾选` : ""}。请在下方核对并确认。` : result.duplicateCount ? ui.message`识别的安排已存在，已跳过 ${result.duplicateCount} 项重复，无需再次添加。` : ui.text("未找到可提取的时间点。请尝试更清晰的文件或分批上传，也可以手动添加。");
      if (result.courses?.length) state.scheduleImportStatus += ui.message` ${result.createdCourses?.length ? ui.message`已自动添加 ${result.createdCourses.length} 门课程；` : ""}已识别课程可直接在「对话与课程」中打开。`;
    } catch (error) {
      if (!controller.signal.aborted) state.scheduleImportStatus = error.message;
    } finally {
      clearInterval(timer);
      if (runtime.scheduleExtractionRequest === controller) {
        runtime.scheduleExtractionRequest = null;
        state.scheduleImportBusy = false;
        features.coreRender.render();
        if (state.scheduleDrafts.length) features.scheduleQuick.revealScheduleReview();
      }
    }
  }

  function scheduleSaveProgressHtml() {
    const progress = state.scheduleImportProgress;
    if (!progress) return "";
    return ui.html`<div class="schedule-save-progress" data-save-progress role="status" aria-live="polite"><span data-save-progress-text>${esc(progress.message)}</span><progress aria-label="加入日历进度" max="${progress.total || 1}" value="${progress.processed}"></progress></div>`;
  }

  function updateScheduleSaveProgress(progress) {
    state.scheduleImportProgress = { ...state.scheduleImportProgress, ...progress };
    const value = state.scheduleImportProgress;
    root.querySelectorAll("[data-save-progress-text]").forEach((element) => { element.textContent = value.message; });
    root.querySelectorAll("[data-save-progress] progress").forEach((element) => { element.max = value.total || 1; element.value = value.processed; });
  }

  async function confirmScheduleImport() {
    if (state.scheduleImportBusy) return;
    state.scheduleReviewError = "";
    features.scheduleCalendar.updateSchedulePreviewCount();
    const selectedDrafts = state.scheduleDrafts.filter((item) => item.selected);
    if (!selectedDrafts.length) {
      state.scheduleReviewError = ui.text("请至少勾选一个要加入的项目。"); features.scheduleReview.updateScheduleReviewValidationNotice(); features.scheduleReview.focusScheduleDraftIssue(); return;
    }
    if (selectedDrafts.some((item) => scheduleImport.draftIssues(item).length)) { features.scheduleReview.focusScheduleDraftIssue(); return; }
    if (selectedDrafts.some((item) => item.weekly) && !state.scheduleCalendar) { features.scheduleReview.focusScheduleDraftIssue(); return; }
    const userId = state.user.id;
    state.scheduleImportBusy = true;
    state.scheduleImportProgress = { processed: 0, total: 0, message: ui.text("正在整理课程日期，准备批量保存…") };
    features.coreRender.render();
    let saved = 0, duplicates = 0;
    try {
      // Paint the busy state before expanding a full semester on a phone.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const selectedDrafts = state.scheduleDrafts.filter((item) => item.selected);
      const selected = scheduleImport.expandWeekly(selectedDrafts, state.scheduleCalendar, { fromDate: state.scheduleFromDate });
      if (!selected.length) throw new Error(selectedDrafts.length ? ui.text("本学期已无可生成的未来上课日期，请核对学期范围。") : ui.text("请至少勾选一个项目。"));
      if (selected.some((item) => !item.title.trim() || !scheduleImport.validTime(item.startsAt))) throw new Error(ui.text("请为所选项目补全有效的标题、日期和时间。"));
      if (selected.some((item) => item.endsAt && (!scheduleImport.validTime(item.endsAt) || item.endsAt <= item.startsAt))) throw new Error(ui.text("结束时间应晚于开始时间。"));
      updateScheduleSaveProgress({ total: selected.length, message: ui.message`正在检查重复并批量保存：0 / ${selected.length} 条…` });
      for (let offset = 0; offset < selected.length; offset += 80) {
        if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变化，请重新确认安排。"));
        const result = await api("/api/schedule/import", { method: "POST", body: {
          items: selected.slice(offset, offset + 80), source: state.scheduleSource, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
        } });
        if (state.user?.id !== userId) return;
        saved += result.saved;
        duplicates += result.duplicates;
        for (const course of result.courses || (result.course ? [result.course] : [])) if (!state.courses.some((item) => item.id === course.id)) state.courses.push(course);
        const known = new Set(state.scheduleItems.map((item) => item.docId));
        state.scheduleItems.push(...result.items.filter((item) => !known.has(item.docId)));
        const processed = Math.min(offset + 80, selected.length);
        updateScheduleSaveProgress({ processed, message: ui.message`已处理 ${processed} / ${selected.length} 条 · 已保存 ${saved} 条 · 跳过重复 ${duplicates} 条` });
        if (processed < selected.length) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      state.scheduleDrafts = [];
      state.scheduleUploadFile = null;
      features.scheduleQuick.setScheduleImportStatus(ui.message`已添加 ${saved} 条安排${duplicates ? ui.message`，跳过 ${duplicates} 条重复项目` : ""}。`);
      if (state.scheduleDraftOrigin === "quick") {
        const message = state.scheduleQuickStatus;
        features.scheduleQuick.cancelScheduleVoice();
        state.scheduleQuickText = "";
        state.scheduleQuickStatus = "";
        state.scheduleVoiceFile = null;
        state.scheduleVoiceMessage = "";
        state.scheduleVoicePhase = "idle";
        state.scheduleSource = "";
        state.scheduleManualOpen = false;
        setToast(message);
      } else {
        const message = state.scheduleImportStatus;
        state.scheduleImportOpen = false;
        state.scheduleImportStatus = "";
        clearScheduleFilePreview();
        setToast(message);
      }
    } catch (error) {
      if (state.user?.id === userId) {
        state.scheduleReviewError = ui.message`${error.message} 本次已保存 ${saved} 条，跳过重复 ${duplicates} 条；预览已保留，可修改后重试。`;
        features.scheduleQuick.setScheduleImportStatus(state.scheduleReviewError);
      }
    }
    finally {
      if (state.user?.id === userId) {
        updateScheduleSaveProgress({ message: ui.text("正在同步日历，已保存的安排不会丢失…") });
        await features.scheduleUpcoming.loadScheduleItems().catch(() => { features.scheduleQuick.setScheduleImportStatus(ui.message`${state.scheduleDraftOrigin === "quick" ? state.scheduleQuickStatus : state.scheduleImportStatus} 日历同步暂未完成，请刷新；重试添加会自动跳过重复项目。`); });
        state.scheduleImportBusy = false;
        state.scheduleImportProgress = null;
        if (state.page === "schedule") { features.coreRender.render(); if (state.scheduleReviewError) root.querySelector("[data-review-validation]")?.scrollIntoView({ block: "center" }); }
      }
    }
  }

  return {
    removeScheduleFile, extractScheduleFile, scheduleSaveProgressHtml, confirmScheduleImport
  };
};
