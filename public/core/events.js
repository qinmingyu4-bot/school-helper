"use strict";

window.StudyBridgeModules.coreEvents = function ({
  $, activeStudyReply, activeStudyTask, api, classmateNotifications, communityEditor, communityReplies,
  dmAttachments, emailDraft, esc, features, handleAction, mailboxView, profile, root,
  scheduleDraftDisclosure, scheduleImport, selectSidebarPage, setToast, state, studyModes, studyReplyKey,
  studyThinking, studyThinkingByAccount, ui
}) {
  document.addEventListener("click", async (event) => {
    const upcoming = $("studyUpcoming");
    if (upcoming?.open && !upcoming.contains(event.target)) upcoming.open = false;

    const citation = event.target.closest("a[data-study-source]");
    if (citation) {
      event.preventDefault();
      const job = citation.closest(".study-workspace .message.ai[data-study-job]")?.dataset.studyJob;
      const href = citation.getAttribute("href");
      const expected = `/api/courses/${encodeURIComponent(state.activeCourseId)}/study-source/${job}?`;
      if (state.user && state.page === "study" && job && href?.startsWith(expected))
        window.StudyBridgeStudySource?.open({ href, trigger: citation, api,
          currentKey: () => state.user && state.page === "study" ? studyReplyKey() : null });
      return;
    }
    const pageTarget = event.target.closest("[data-page]");
    if (pageTarget) {
      event.preventDefault();
      await selectSidebarPage(pageTarget.dataset.page);
      return;
    }
    const copyTarget = event.target.closest("[data-copy]");
    if (copyTarget) {
      event.preventDefault();
      try {
        await window.StudyBridgeClipboard.copyText(copyTarget.dataset.copy || "");
        setToast(ui.text("邀请码已复制。"));
      } catch (error) {
        setToast(error.message || ui.text("复制失败，请直接选中邀请码手动复制。"));
      }
      root.querySelector(".toast")?.remove();
      root.insertAdjacentHTML("beforeend", `<div class="toast" role="status" aria-live="polite">${esc(state.toast)}</div>`);
      return;
    }
    const actionTarget = event.target.closest("[data-action]");
    if (actionTarget) {
      event.preventDefault();
      await handleAction(actionTarget);
    }
  });

  document.addEventListener("input", (event) => mailboxView.input(event));
  document.addEventListener("change", (event) => mailboxView.input(event));
  setInterval(() => {
    if (!state.user || state.page !== "email" || state.busy || emailDraft.generating || document.hidden || document.querySelector(".settings-dialog[open]") || document.activeElement?.closest(".mailbox-review, .mailbox-reply")) return;
    void mailboxView.poll().catch(() => {});
  }, 15000);

  document.addEventListener("input", (event) => {
    if (event.target.id === "authEmail") {
      state.toast = "";
      if ($("authEmailCode")) $("authEmailCode").value = "";
      features.accountAuth.authMessage("");
      features.accountAuth.updateEmailCooldown();
    }
  });

  document.addEventListener("toggle", (event) => {
    if (event.target.isConnected && event.target.classList?.contains("community-notifications")) state.communityNoticesOpen = event.target.open;
  }, true);

  document.addEventListener("change", (event) => {
    if (event.target.id === "studyUpcomingType") {
      const selected = event.target.value;
      try { localStorage.setItem(features.scheduleUpcoming.upcomingKey(), selected); } catch { /* Still filter this view. */ }
      $("studyUpcoming").outerHTML = features.scheduleUpcoming.upcomingBanner(selected);
      $("studyUpcomingType")?.focus({ preventScroll: true });
      return;
    }
    if (event.target === $("docFile")) {
      const files = Array.from(event.target.files);
      event.target.value = "";
      void features.studyUploads.uploadCourseFiles(files);
      return;
    }
    if (event.target.matches?.("[data-release-acceptance]")) {
      void features.adminReleases.saveReleaseAcceptance(event.target);
      return;
    }
    if (event.target.matches?.("[data-course-history]")) {
      const picker = event.target;
      const conversationId = picker.value;
      picker.value = "";
      if (conversationId && picker.dataset.courseHistory === state.activeCourseId) {
        void features.studyHistory.selectConversation(state.activeCourseId, conversationId);
      }
      return;
    }
    if (event.target.matches?.("[data-user-level]")) {
      event.target.closest("[data-membership-user-row]").querySelector('[data-action="set-user-membership"]').disabled =
        event.target.value === event.target.dataset.current;
      return;
    }
    if (event.target?.id === "profileSchool") {
      const options = $("campusOptions");
      if (options) options.innerHTML = /^(?:university of toronto|toronto university|uoft|u of t|多伦多大学)$/i.test(event.target.value.trim()) ? '<option value="St. George"></option><option value="Mississauga"></option><option value="Scarborough"></option>' : "";
      if (event.target.value.trim() !== (profile().school || "")) {
        if ($("profileCampus")) $("profileCampus").value = "";
        if ($("profileFaculty")) $("profileFaculty").value = "";
      }
    }
    if (event.target.dataset?.communityEditChannel) {
      const draft = communityEditor.snapshot(), type = event.target.dataset.communityEditChannel;
      if (draft && !draft.saving) { communityEditor.set("channels", event.target.checked ? [...new Set([...draft.channels, type])] : draft.channels.filter((entry) => entry !== type)); features.coreRender.render(); }
      return;
    }
    if (event.target.hasAttribute?.("data-community-edit-anonymous")) { communityEditor.set("anonymous", event.target.checked); return; }
    if (event.target?.id === "dmFiles") {
      try { dmAttachments.add(event.target.files); } catch (error) { setToast(error.message); }
      event.target.value = "";
      features.coreRender.render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (event.target?.id === "scheduleAudioFile") { void features.scheduleQuick.transcribeScheduleVoice(event.target.files?.[0]); event.target.value = ""; return; }
    if (event.target?.id === "scheduleMonthPicker") {
      if (scheduleImport.validDate(`${event.target.value}-01`)) { state.scheduleMonth = event.target.value; state.scheduleSelectedDate = `${event.target.value}-01`; features.coreRender.render(); $("scheduleMonthPicker")?.focus({ preventScroll: true }); }
      return;
    }
    if (event.target.dataset?.calendarMatch) { state.scheduleCalendarMatch[event.target.dataset.calendarMatch] = event.target.value; return; }
    if (event.target.dataset?.calendarField) { state.scheduleCalendarDraft[event.target.dataset.calendarField] = event.target.value; features.scheduleCalendar.applyScheduleCalendarDraft(); return; }
    if (event.target.dataset?.weekday) {
      const draft = state.scheduleDrafts[Number(event.target.closest("[data-draft]")?.dataset.draft)];
      if (draft?.weekly) { const day = Number(event.target.dataset.weekday); draft.weekly.weekdays = event.target.checked ? [...new Set([...draft.weekly.weekdays, day])] : draft.weekly.weekdays.filter((value) => value !== day); }
      features.scheduleCalendar.refreshScheduleDuplicateReview(); features.scheduleCalendar.updateSchedulePreviewCount();
      return;
    }
    if (event.target.dataset?.weeklyField || event.target.dataset?.draftField) {
      if (event.target.dataset?.draftField !== "selected") {
        features.scheduleCalendar.refreshScheduleDuplicateReview();
      }
      features.scheduleCalendar.updateSchedulePreviewCount(); return;
    }
    if (event.target.dataset?.communityDestination) { const type = event.target.dataset.communityDestination; state.communityDraft.channels = event.target.checked ? [...new Set([...state.communityDraft.channels, type])] : state.communityDraft.channels.filter((entry) => entry !== type); const postButton = root.querySelector('[data-action="community-post"]'); if (postButton) postButton.disabled = state.communityPosting || !state.communityDraft.channels.length; return; }
    if (event.target.dataset?.communityReplyAnon) { const postId = event.target.dataset.communityReplyAnon; communityReplies.thread(postId).anonymous = event.target.checked; features.communityView.updateCommunityThread(postId); return; }
    if (event.target?.id === "postAnon") { state.communityDraft.anonymous = event.target.checked; return; }
    if (["englishTerms", "englishAnswers", "chineseExplanations"].includes(event.target?.id)) { features.accountProfile.scheduleLearningStyleSave(); return; }
    if (event.target?.id === "scheduleFile") {
      const file = event.target.files?.[0];
      if (!file) return;
      state.scheduleUploadFile = file;
      state.scheduleImportStatus = "";
      $("scheduleFileName").textContent = file.name;
      root.querySelector('[data-action="remove-schedule-file"]').hidden = false;
      root.querySelector("#scheduleImportPanel .schedule-import-status")?.remove();
      return;
    }
    if (event.target?.id === "studyThinkingEffort" && state.user) {
      const effort = event.target.value;
      if (!Object.hasOwn(studyThinking.levels, effort) || (studyThinking.levels[effort].plusOnly && !features.studyComposer.canUseAdvancedThinking())) {
        event.target.value = features.studyComposer.studyThinkingEffort();
        return;
      }
      const key = features.studyComposer.studyThinkingStorageKey();
      studyThinkingByAccount.set(key, effort);
      try { localStorage.setItem(key, effort); } catch { /* Keep the selection for this session. */ }
      return;
    }
    if (event.target?.id === "studyMode") {
      const mode = event.target.value;
      if (!studyModes.getMode(mode)) return;
      state.studyMode = mode;
      try { localStorage.setItem(features.studyComposer.studyModeStorageKey(), mode); } catch { /* Keep the selection for this session. */ }
      root.querySelector(".quick-prompts").innerHTML = features.studyComposer.quickPromptsHtml();
      return;
    }
    if (event.target?.id === "chatFile") {
      try {
        if (features.studyUploads.addChatFiles(event.target.files)) features.coreRender.render();
      } catch (error) {
        setToast(error.message || ui.text("文件读取失败。"));
        features.coreRender.render();
      } finally {
        event.target.value = "";
      }
    }
  });

  document.addEventListener("input", (event) => {
    if (event.target.matches?.("[data-review-select-all]")) { features.scheduleReview.selectScheduleDrafts(event.target.checked); return; }
    if (event.target.dataset?.communityEditField) { communityEditor.set(event.target.dataset.communityEditField, event.target.value); return; }
    if (event.target.dataset?.communityEditValue) {
      const draft = communityEditor.snapshot();
      if (draft) communityEditor.set("values", { ...draft.values, [event.target.dataset.communityEditValue]: event.target.value });
      return;
    }
    if (event.target?.id === "scheduleQuickText") { state.scheduleQuickText = event.target.value; return; }
    if (event.target.dataset?.calendarMatch) { state.scheduleCalendarMatch[event.target.dataset.calendarMatch] = event.target.value; return; }
    if (event.target.dataset?.calendarField) { state.scheduleCalendarDraft[event.target.dataset.calendarField] = event.target.value; return; }
    if (event.target.dataset?.weeklyField) { const section = event.target.closest("[data-draft]"); const draft = state.scheduleDrafts[Number(section?.dataset.draft)]; if (draft?.weekly) { draft.weekly[event.target.dataset.weeklyField] = event.target.value; features.scheduleReview.refreshScheduleDraftSummary(section, draft); } return; }
    if (event.target.dataset?.communityReply) { communityReplies.thread(event.target.dataset.communityReply).draft = event.target.value; return; }
    if (event.target?.id === "communitySearchInput") { state.communitySearchDraft = event.target.value; return; }
    if (event.target?.id === "postTopic") { state.communityDraft.topic = event.target.value; return; }
    if (event.target?.id === "postContent") { state.communityDraft.content = event.target.value; return; }
    if (event.target?.id === "customInstruction") { features.accountProfile.scheduleLearningStyleSave(); return; }
    const manualField = event.target.dataset?.manualField;
    if (manualField) { state.scheduleManualDraft[manualField] = event.target.value; return; }
    const field = event.target.dataset?.draftField;
    if (!field) return;
    const item = state.scheduleDrafts[Number(event.target.closest("[data-draft]")?.dataset.draft)];
    if (item) { state.scheduleReviewError = ""; if (field === "selected") item.selectionTouched = true; if (["date", "time"].includes(field)) Object.assign(item, scheduleImport.withDatePart(item, field, event.target.value)); else item[field] = field === "selected" ? event.target.checked : event.target.value; features.scheduleReview.refreshScheduleDraftSummary(event.target.closest("[data-draft]"), item); }
  });

  const composingChatInputs = new WeakSet();
  document.addEventListener("compositionstart", (event) => {
    if (event.target?.id === "chatInput") composingChatInputs.add(event.target);
  });
  document.addEventListener("compositionend", (event) => {
    composingChatInputs.delete(event.target);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      const daily = features.scheduleDaily.currentStudyDaily();
      if (daily?.panel.contains(event.target)) {
        event.preventDefault();
        features.scheduleDaily.handleStudyDaily(daily.timeline ? "daily-study-side" : "daily-study-close");
        return;
      }
      const upcoming = event.target.closest?.("#studyUpcoming[open]");
      if (upcoming) {
        event.preventDefault();
        upcoming.open = false;
        upcoming.querySelector("summary").focus({ preventScroll: true });
        return;
      }
    }
    if (!state.user && state.authMode === "reset" && event.key === "Enter" && !event.isComposing
      && event.target?.matches?.(".auth-card input")) {
      event.preventDefault();
      root.querySelector('[data-action="confirm-password-reset"]')?.click();
      return;
    }
    if (event.target?.id === "chatInput" && event.key === "Enter") {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingChatInputs.has(event.target)) return;
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat || !state.user || state.page !== "study" || state.busy || activeStudyReply() || activeStudyTask()) return;
      if (!event.target.value.trim() && !state.uploadFiles.length) return;
      root.querySelector('[data-action="send-chat"]')?.click();
      return;
    }
    if (event.target?.id === "communitySearchInput" && event.key === "Enter") { event.preventDefault(); root.querySelector('[data-action="community-search"]')?.click(); return; }
    if (event.target?.id === "communityChannelValue" && event.key === "Enter") {
      event.preventDefault();
      root.querySelector('[data-action="community-select"]')?.click();
    }
  });

  document.addEventListener("toggle", (event) => {
    const daily = event.target.dataset?.dailyState;
    if (daily && event.target.isConnected) {
      const options = features.scheduleDaily.currentStudyDaily()?.options || features.scheduleDaily.scheduleDailyOptions;
      options[daily === "completed" ? "completedOpen" : "pastOpen"] = event.target.open;
    }
    if (event.target?.id === "scheduleCalendarDetails" && event.target.isConnected) state.scheduleCalendarOpen = event.target.open;
    if (event.target?.id === "scheduleCalendarEditor" && event.target.isConnected) state.scheduleCalendarEditing = event.target.open;
    if (event.target.matches?.("[data-review-editor]") && event.target.isConnected) {
      const draft = state.scheduleDrafts[Number(event.target.dataset.reviewEditor)];
      if (draft) scheduleDraftDisclosure.set(draft, event.target.open);
    }
    if (event.target?.id === "scheduleManual") { state.scheduleManualOpen = event.target.open; if (!event.target.open && event.target.isConnected) features.scheduleQuick.cancelScheduleVoice(); }
    if (event.target?.id === "scheduleImportPanel") state.scheduleImportOpen = event.target.open;
  }, true);

  ui.subscribe(() => {
    if (root.querySelector(".app-startup")) return;
    features.classmatesLive.showClassmateMessageToast(classmateNotifications.currentToast());
    const fields = Array.from(root.querySelectorAll("input, textarea, select")).filter((field) => field.id && !field.matches("[data-interface-language]"))
      .map((field) => ({ id: field.id, value: field.value, checked: field.checked, files: field.files, start: field.selectionStart, end: field.selectionEnd }));
    const activeId = document.activeElement?.id;
    features.coreRender.render();
    for (const field of fields) {
      const target = $(field.id);
      if (!target) continue;
      if (target.type === "file") { if (field.files?.length) target.files = field.files; continue; }
      target.value = field.value; target.checked = field.checked;
      if (field.id === activeId) {
        target.focus({ preventScroll: true });
        if (["textarea", "input"].includes(target.tagName.toLowerCase()) && typeof field.start === "number") target.setSelectionRange(field.start, field.end);
      }
    }
    document.title = ui.text(state.user ? "学习空间 · StudyBridge" : "登录 · StudyBridge");
    features.accountAuth.updateEmailCooldown();
  });
  document.addEventListener("load", (event) => {
    if (event.target.matches?.("[data-profile-avatar]")) event.target.setAttribute("data-profile-avatar-loaded", "");
  }, true);
};
