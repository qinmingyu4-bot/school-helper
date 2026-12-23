"use strict";

window.StudyBridgeModules.coreRender = function ({
  $, appearanceController, creativeTools, emailDraft, esc, features, feedbackView, learningLoop,
  mobileNavigation, officeTools, root, runtime, scheduleManagementUi, state, storageView, studyComposer,
  studyDrafts, studyReplyKey, ui, usageView
}) {
  function keepLatestAfterFontLoad(list) {
    if (!document.fonts || document.fonts.status === "loaded"
      || list.scrollHeight - list.clientHeight - list.scrollTop > 2) return;
    // Intentional history reading takes priority over following a late font swap.
    let interrupted = false;
    const interrupt = () => { interrupted = true; };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const event of events) list.addEventListener(event, interrupt, { passive: true });
    document.fonts.ready.then(() => {
      for (const event of events) list.removeEventListener(event, interrupt);
      if (list.isConnected && !interrupted) {
        list.scrollTop = list.scrollHeight;
        if (list.classList.contains("dm-list")) features.classmatesLive.acknowledgeClassmateRead();
      }
    });
  }

  function render() {
    if (!state.user || state.page !== "study" || state.mode !== "student") features.studyComposer.dictation.cancel();
    const studyDailyFocus = features.scheduleDaily.studyDaily?.panel.contains(document.activeElement) ? document.activeElement : null;
    const studyToolPreview = $("studyToolPreview");
    if (studyToolPreview?.open && !features.studyWorkspace.isStudyToolPreviewCurrent(studyToolPreview)) studyToolPreview.close();
    window.StudyBridgeStudySource?.sync(state.user && state.page === "study" ? studyReplyKey() : null);
    features.scheduleDrafts.syncScheduleDraft();
    void features.scheduleDrafts.syncScheduleTimeZone();
    scheduleManagementUi.closeIfStale();
    const renameInput = $("conversationRename");
    if (renameInput && state.renamingConversation?.courseId === renameInput.dataset.course && state.renamingConversation.id === renameInput.dataset.conversation) state.renamingConversation.title = renameInput.value;
    appearanceController.sync(state.user);
    void learningLoop.sync();
    officeTools.capture();
    creativeTools.capture();
    const oldMaterials = $("courseMaterials");
    const reopenMaterials = oldMaterials?.open;
    const preferencesOpen = root.querySelector(".study-preferences")?.open;
    const previousGrades = root.querySelector("#grade-module");
    const keepGrades = previousGrades && state.user?.id === previousGrades.dataset.userId && state.page === "grades";
    const gradeDialog = previousGrades?.shadowRoot?.getElementById("grade-dialog");
    const gradeDialogOpen = gradeDialog?.open;
    if (!keepGrades) previousGrades?.gradePlanner?.destroy();
    const previousAdminWorkspace = root.querySelector(".admin-workspace");
    const previousAdminScroll = previousAdminWorkspace?.scrollTop || 0;
    const previousMobilePageScroll = root.querySelector(".workspace")?.scrollTop || 0;
    const previousSidebar = root.querySelector(".sidebar");
    const previousSidebarScroll = previousSidebar?.scrollTop || 0;
    const practiceField = root.ownerDocument?.activeElement;
    const previousPractice = practiceField?.form?.dataset.practicePaper && {
      paper: practiceField.form.dataset.practicePaper, name: practiceField.name, value: practiceField.value,
      selection: typeof practiceField.selectionStart === "number" ? [practiceField.selectionStart, practiceField.selectionEnd] : null
    };
    const sidebarUsesPageScroll = previousSidebar
      && previousSidebar.scrollHeight <= previousSidebar.clientHeight;
    const previousPageScroll = { x: window.scrollX, y: window.scrollY };
    const previousSchedule = root.querySelector(".schedule-layout");
    for (const id of ["emailOriginal", "emailGoal", "emailTone", "emailOutput"]) {
      if ($(id)) emailDraft[id] = $(id).value;
    }
    const previousDm = root.querySelector(".dm-list");
    if ($("classmateSbId")) runtime.classmateListDraft = $("classmateSbId").value;
    if (root.querySelector(".request-box")) runtime.classmateRequestsOpen = root.querySelector(".request-box").open;
    const previousDmId = previousDm?.parentElement.dataset.chatId;
    const keepDm = previousDmId && state.page === "classmates" && state.classmateChatOpen
      && !state.classmateProfileOpen && previousDmId === state.activeClassmateId;
    const previousDmMessages = keepDm ? previousDm.innerHTML : null;
    const previousDmScroll = previousDm?.scrollTop || 0;
    const previousDmAtBottom = keepDm && previousDm.scrollHeight - previousDm.clientHeight - previousDmScroll < 64;
    const previousDmDraft = $("dmInput")?.value || "";
    if (state.user && previousDmId) state.directMessageDrafts[previousDmId] = previousDmDraft;
    const previousChat = root.querySelector(".study-workspace .chat-area");
    const previousCourseId = previousChat?.parentElement.dataset.courseId;
    const previousConversationId = previousChat?.parentElement.dataset.conversationId || "default";
    const previousChatKey = previousChat ? studyReplyKey(state.user?.id, previousCourseId, previousConversationId) : "";
    const keepStudyChat = previousChat && state.page === "study" && previousChatKey === studyReplyKey();
    const previousLibrary = keepStudyChat && root.querySelector(".chat-file-library");
    const wasOnboardingOpen = keepStudyChat && previousChat.querySelector(".study-start")?.open;
    const previousMessages = keepStudyChat ? previousChat.querySelector(".messages")?.innerHTML : null;
    const source = window.StudyBridgeStudySource;
    const openStudySources = keepStudyChat && source?.openDisclosures(previousChat) || new Set();
    const previousScrollTop = previousChat?.scrollTop || 0;
    const previousChatInput = $("chatInput");
    const previousChatFocus = previousChatInput && document.activeElement === previousChatInput;
    const previousChatSelection = previousChatInput ? [previousChatInput.selectionStart, previousChatInput.selectionEnd, previousChatInput.selectionDirection] : null;
    const previousChatDraft = previousChatInput?.value || "";
    if (previousChatKey) studyDrafts.set(previousChatKey, { ...studyDrafts.get(previousChatKey), text: previousChatDraft });
    try {
      root.innerHTML = features.coreShell.routeHtml();
    } catch (error) {
      const message = esc(error.message || ui.text("页面渲染时出现问题。"));
      root.innerHTML = state.user
        ? features.coreShell.shellHtml(ui.html`
          <section class="page-header">
            <div>
              <span>StudyBridge</span>
              <h1>页面暂时打不开</h1>
              <p>${message}</p>
            </div>
          </section>
        `)
        : ui.html`<main class="auth-shell"><section class="auth-card"><h1>StudyBridge</h1><p class="notice">${message}</p><button onclick="location.reload()">刷新</button></section></main>`;
    }
    const materials = $("courseMaterials");
    if (materials && oldMaterials && materials.dataset.owner === oldMaterials.dataset.owner
      && materials.dataset.course === oldMaterials.dataset.course && materials.dataset.lang === oldMaterials.dataset.lang) {
      for (const id of ["docText", "docTitle", "docFile"]) $(id).replaceWith(oldMaterials.querySelector("#" + id));
      // The material action restores its panel after its confirmation closes.
      if (reopenMaterials && !document.querySelector(".study-course-dialog[open]")) materials.showModal();
    }
    features.studyUploads.syncCourseUploadControls();
    if (preferencesOpen && previousSidebar?.dataset.sidebarContext === root.querySelector(".sidebar")?.dataset.sidebarContext) {
      const prefs = root.querySelector(".study-preferences");
      if (prefs) prefs.open = true;
    }
    if (keepGrades && root.querySelector("#grade-module")) {
      root.querySelector("#grade-module").replaceWith(previousGrades);
      if (gradeDialogOpen) { gradeDialog.close(); gradeDialog.showModal(); }
    }
    if (state.page === "grades") void window.StudyBridgeGradePlanner.mount(root.querySelector("#grade-module"));
    features.adminDashboard.adminUsage.sync();
    feedbackView.sync();
    if (state.page === "schedule") features.scheduleCalendar.updateSchedulePreviewCount();
    if (state.page === "schedule" && previousSchedule && root.querySelector(".schedule-layout")) {
      window.scrollTo(previousPageScroll.x, previousPageScroll.y);
    }
    if (state.busy && state.page !== "study") root.insertAdjacentHTML("beforeend", `<div class="busy">Loading...</div>`);
    for (const id of ["emailOriginal", "emailGoal", "emailTone", "emailOutput"]) {
      if ($(id) && emailDraft[id] !== undefined) $(id).value = emailDraft[id];
    }
    usageView.sync();
    storageView?.sync();
    creativeTools.restoreFocus();
    void officeTools.mount(features.toolsWorkspace.creativeContext());
    window.StudyBridgeOfficeLibrary.mount(features.toolsWorkspace.creativeContext());
    void window.StudyBridgeCourseNotes.mount(features.toolsWorkspace.creativeContext());
    if (state.toast && state.user) root.insertAdjacentHTML("beforeend", `<div class="toast">${esc(state.toast)}</div>`);
    mobileNavigation.sync(root, { userId: state.user?.id, mode: state.mode, page: state.page });
    window.StudyBridgeProductHelp.sync({ userId: state.user?.id, active: state.mode === "student" && state.page === "study", lang: ui.getLanguage() });
    const sidebar = root.querySelector(".sidebar");
    const sameSidebar = sidebar && sidebar.dataset.sidebarContext === previousSidebar?.dataset.sidebarContext;
    const samePage = sameSidebar && sidebar.dataset.sidebarPage === previousSidebar.dataset.sidebarPage;
    const mobile = mobileNavigation.snapshot().active;
    if (sameSidebar && (!mobile || samePage)) {
      const intoDirectory = !mobile && sidebar.dataset.studyDirectory === "true" && previousSidebar.dataset.studyDirectory !== "true";
      sidebar.scrollTop = intoDirectory ? state.directoryScroll || 0 : previousSidebarScroll;
    }
    if (samePage) {
      if (sidebarUsesPageScroll) window.scrollTo(previousPageScroll.x, previousPageScroll.y);
      if (mobile) root.querySelector(".workspace").scrollTop = previousMobilePageScroll;
    }
    const adminWorkspace = root.querySelector(".admin-workspace");
    if (samePage && adminWorkspace && previousAdminWorkspace) {
      adminWorkspace.scrollTop = previousAdminScroll;
    }
    features.studyComposer.dictation.sync();
    const chat = root.querySelector(".study-workspace .chat-area");
    if (chat) {
      const library = root.querySelector(".chat-file-library");
      if (library) {
        if (previousLibrary && previousLibrary.dataset.owner === library.dataset.owner && previousLibrary.dataset.language === library.dataset.language) library.replaceWith(previousLibrary);
        else features.studyComposer.bindChatFileLibrary(library);
      }
      const onboarding = chat.querySelector(".study-start");
      if (onboarding && previousChatKey === studyReplyKey()) onboarding.open = Boolean(wasOnboardingOpen);
      if (previousChatInput && previousChatKey === studyReplyKey()) {
        const nextInput = $("chatInput");
        for (const attribute of ["placeholder", "aria-label"]) previousChatInput.setAttribute(attribute, nextInput.getAttribute(attribute));
        nextInput.replaceWith(previousChatInput);
        if (previousChatFocus) {
          previousChatInput.focus({ preventScroll: true });
          previousChatInput.setSelectionRange(...previousChatSelection);
        }
      } else $("chatInput").value = studyDrafts.get(studyReplyKey())?.text || "";
      const sameChat = previousChatKey === studyReplyKey();
      const keepSourcePosition = sameChat && (openStudySources.size > 0 || source?.isOpen());
      if (sameChat) source?.restoreDisclosures(chat, openStudySources);
      const restoredPractice = sameChat && previousPractice && [...chat.querySelectorAll("form[data-practice-paper]")].find(form =>
        form.dataset.practicePaper === previousPractice.paper)?.querySelectorAll("input,textarea");
      const activeField = restoredPractice && [...restoredPractice].find(field => field.name === previousPractice.name &&
        (field.type !== "radio" || field.value === previousPractice.value) && !field.disabled && !field.readOnly);
      if (activeField) {
        activeField.focus({ preventScroll: true });
        if (previousPractice.selection) activeField.setSelectionRange(...previousPractice.selection);
      }
      const showLatest = !sameChat || !activeField && !keepSourcePosition && previousMessages !== chat.querySelector(".messages")?.innerHTML;
      if (!state.messages.length) chat.scrollTop = 0;
      else {
        chat.scrollTop = showLatest ? chat.scrollHeight : previousScrollTop;
        if (!keepSourcePosition) keepLatestAfterFontLoad(chat);
      }
      if (features.studyReplies.studyWorkspaceVisible()) studyComposer.resize();
    }
    const dm = root.querySelector(".dm-list");
    if (dm) {
      const sameChat = previousDmId === dm.parentElement.dataset.chatId;
      dm.scrollTop = !sameChat || previousDmMessages !== dm.innerHTML || previousDmAtBottom ? dm.scrollHeight : previousDmScroll;
      keepLatestAfterFontLoad(dm);
      if (sameChat) $("dmInput").value = previousDmDraft;
    }
    features.scheduleDaily.syncStudyDaily();
    if (!features.scheduleDaily.studyDaily) features.scheduleDaily.syncDailyEntries();
    if (state.page !== "study" && state.page !== "schedule") features.scheduleDaily.refreshDailyPreview();
    if (studyDailyFocus?.isConnected) studyDailyFocus.focus({ preventScroll: true });
    features.classmatesLive.startClassmatesLive();
    features.classmatesLive.updateClassmateUnreadDots();
    features.classmatesLive.updateClassmateMutationButtons();
    requestAnimationFrame(features.classmatesLive.acknowledgeClassmateRead);
  }

  return {
    render
  };
};
