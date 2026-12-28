"use strict";

window.StudyBridgeModules.studyNavigationActions = function ({
  $, api, chatSpaces, features, isGeneralChat, learningLoop, loadPage, mobileNavigation, onAction, root,
  selectSidebarPage, state, ui
}) {
  onAction("learning-open", async () => {
    learningLoop.open();
  });

  onAction("study-open-docs", async () => {
    if (state.page !== "study") return;
    state.tool = "docs";
    window.StudyBridgeDocsStudy?.fromStudy(state.user.id);
    await selectSidebarPage("tools");
  });

  onAction("study-transcript", async () => {
    if (state.user && state.page === "study" && state.mode === "student" && state.activeConversationId) {
      const course = isGeneralChat() ? ui.text(chatSpaces.general.name) : state.courses.find(c => c.id === state.activeCourseId)?.name;
      const title = features.studyWorkspace.studyChatTitle(course);
      if (course) window.StudyBridgeTranscript.open({
        api, current: features.studyHistory.currentStudyVisit(), english: ui.getLanguage() === "en",
        userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId,
        title: isGeneralChat() || title === course ? course : course + " · " + title
      });
    }
  });

  onAction("summarize-study-chat", async () => {
    await features.studySummary.summarizeStudyChat();
  });

  onAction("open-course-notes", async (button) => {
    const userId = state.user?.id, courseId = button.dataset.id;
    state.tool = "notes";
    localStorage.setItem("studybridge.tool", state.tool);
    await loadPage("tools");
    if (state.user?.id === userId && state.page === "tools" && state.tool === "notes") await window.StudyBridgeCourseNotes.openCourse(courseId);
  });

  onAction("directory-more", async (button) => {
    const target = document.getElementById(button.getAttribute("aria-controls"));
    const directory = button.closest(".study-course-directory");
    if (!target || !directory?.contains(target)) return;
    const open = target.hidden;
    for (const other of directory.querySelectorAll('.directory-more[aria-expanded="true"]')) {
      other.setAttribute("aria-expanded", "false");
      const actions = document.getElementById(other.getAttribute("aria-controls"));
      if (actions) actions.hidden = true;
    }
    button.setAttribute("aria-expanded", String(open));
    target.hidden = !open;
  });

  onAction("show-main-menu", async (button) => {
    const sidebar = button.closest(".sidebar");
    state.studyMainMenu = true;
    state.directoryScroll = sidebar.scrollTop;
    sidebar.dataset.studyDirectory = "false";
    sidebar.scrollTop = state.mainMenuScroll || 0;
    sidebar.querySelector('[data-page="study"]')?.focus({ preventScroll: true });
  });

  onAction("close-course-materials", async () => {
    $("courseMaterials")?.close();
  });

  onAction(["show-course-materials", "pick-course-file", "onboard-material"], async (button, action) => {
    const dialog = $("courseMaterials");
    if (!dialog) {
      if (action === "onboard-material") {
        if (mobileNavigation.snapshot().active) root.querySelector('[data-mobile-action="study-panel"]')?.click();
        else root.querySelector('.study-course-directory [data-action="add-course"]')?.focus();
      }
      return;
    }
    if (!dialog.open) dialog.showModal();
    if (action === "pick-course-file") $("docFile")?.click();
    if (action === "onboard-material") $("docText")?.focus();
  });

  onAction("learning-start", async (button) => {
    const topicId = button.dataset.topic, courseId = button.dataset.course, taskId = button.dataset.doc;
    await features.studyHistory.selectConversation(courseId, "default");
    await learningLoop.startTask(topicId, taskId);
  });

  onAction("view-chat-image", async (button) => {
    features.studyReplies.showChatImage(button.dataset.imageUrl, button.dataset.imageName);
  });
};
