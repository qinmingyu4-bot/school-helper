"use strict";

window.StudyBridgeModules.toolsWorkspace = function ({
  SCHEDULE_COURSE, api, cheatsheetCourses, creativeTools, esc, features, officeTools, root, runtime,
  state, studyReplies, studyReplyKey, ui
}) {
  const { toolsPage, toolsWorkspaceHtml } = window.StudyBridgeToolsPage({
    ui, state, pageHeader: features.coreShell.pageHeader, officeTools, creativeTools, creativeContext,
    officeLibrary: window.StudyBridgeOfficeLibrary
  });

  function renderToolsWorkspace() {
    const tabs = state.page === "tools" && root.querySelector(".tools-tabs");
    if (!tabs) return features.coreRender.render();
    // Keep the page shell and tab buttons mounted; replace only the editor area.
    while (tabs.nextSibling) tabs.nextSibling.remove();
    tabs.insertAdjacentHTML("afterend", toolsWorkspaceHtml());
    for (const tab of tabs.querySelectorAll("[data-tool]")) {
      const selected = tab.dataset.tool === state.tool;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-pressed", String(selected));
    }
    void officeTools.mount(creativeContext());
    mountDocsStudy();
    window.StudyBridgeOfficeLibrary.mount(creativeContext());
    void window.StudyBridgeCourseNotes.mount(creativeContext());
  }

  function mountDocsStudy() {
    if (!window.StudyBridgeDocsStudy) return;
    const host = state.page === "tools" && root.querySelector('#officeHost[data-kind="docs"]');
    window.StudyBridgeDocsStudy?.mount(host, {
      api, read: features.studyHistory.studyRead, taskRequest: (path, options) => options?.method ? features.coreBoot.apiWithTimeout(path, options) : features.studyHistory.studyRead(path),
      userId: state.user?.id, inDocs: state.page === "tools" && state.tool === "docs",
      courseId: state.activeCourseId, conversationId: state.activeConversationId,
      effort: features.studyComposer.studyThinkingEffort, advanced: features.studyComposer.canUseAdvancedThinking,
      pending: (course, chat) => studyReplies.has(studyReplyKey(state.user?.id, course, chat)),
      prepare: async () => {
        const editor = features.accountPreferences.getLearningStyleEditor();
        await editor.saver.flush();
        return editor.saver.snapshot().draft;
      }
    });
  }

  function creativeContext() {
    const userId = state.user?.id, tool = state.tool || "docs";
    let savedCourse = "";
    try { savedCourse = localStorage.getItem(`studybridge.cheatsheetCourse.${userId}`) || ""; } catch { /* Storage may be disabled. */ }
    const preferredCourse = cheatsheetCourses.get(userId) || savedCourse;
    const courseId = tool === "notes"
      ? [state.courses.find(course => course.id === state.activeCourseId), ...state.courses]
        .find(course => course && course.chatType !== "general" && course.name !== SCHEDULE_COURSE)?.id || ""
      : [preferredCourse, state.activeCourseId, state.courses[0]?.id].find((id) => state.courses.some((course) => course.id === id)) || "";
    return { userId, tool, visit: runtime.pageLoadGeneration, officeEntry: state.officeEntry, courseId, courses: state.courses, api, readFiles: features.studyUploads.readFiles, esc, render: features.coreRender.render,
      isCurrent: () => state.user?.id === userId,
      canUseLecture: () => Boolean(userId && state.user?.id === userId && features.studyComposer.canUseAdvancedThinking()),
      confirmOfficeDelete: (name, submit) => features.studyMaterials.studyCourseDialog({
        title: ui.message`删除“${name}”？`,
        description: ui.text("删除后无法恢复，已有分享链接也会失效。"),
        submitLabel: ui.text("删除文件"),
        submit,
      }),
      confirmDelete: (_job, submit) => features.studyMaterials.studyCourseDialog({ title: ui.text("删除这份作品？"),
        description: ui.text("这份作品及其生成文件将被删除，无法恢复。"), submitLabel: ui.text("删除作品"), submit }),
      openStudyCourse: (id) => features.studyHistory.selectConversation(id, "default"),
      addStudyCourse: () => features.studyHistory.addStudyCourse({ fromNotes: true }),
      selectCourse: (id) => {
        if (state.user?.id !== userId || !state.courses.some((course) => course.id === id)) return;
        cheatsheetCourses.set(userId, id);
        try { localStorage.setItem(`studybridge.cheatsheetCourse.${userId}`, id); } catch { /* Retain the selection for this session. */ }
        features.coreRender.render();
      },
      beforeGenerate: async () => { if (tool === "cheatsheet") { clearTimeout(runtime.learningStyleTimer); await features.accountPreferences.getLearningStyleEditor().saver.flush(); } },
      visible: () => state.user?.id === userId && state.mode !== "admin" && state.page === "tools" && state.tool !== "email" && state.tool !== "notes" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate") };
  }

  return {
    creativeContext, mountDocsStudy, renderToolsWorkspace, toolsPage
  };
};
