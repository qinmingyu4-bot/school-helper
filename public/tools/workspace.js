"use strict";

window.StudyBridgeModules.toolsWorkspace = function ({
  SCHEDULE_COURSE, api, cheatsheetCourses, creativeTools, esc, features, officeTools, root, runtime, state,
  ui
}) {
  function toolsPage() {
    return ui.html`
      ${features.coreShell.pageHeader("STUDY TOOLS", ui.text("工具"), ui.text("课堂笔记、文档、表格、演示和图片"))}
      <section class="tools-tabs" aria-label="工具选择">
        ${["notes", "docs", "sheets", "slides", "images", "cheatsheet", ...(creativeTools.videoEnabled() ? ["video"] : [])].map((tool) => `<button class="${(state.tool || "docs") === tool ? "active" : ""}" aria-pressed="${(state.tool || "docs") === tool}" data-action="tool-mode" data-tool="${tool}" ${tool === "video" && !creativeTools.videoEnabled() ? ui.text('disabled title="视频生成暂未开放"') : ""}>${({ notes: ui.text("课堂笔记"), docs: "SB Docs", sheets: "SB Sheets", slides: "SB Slides", images: ui.text("图片"), cheatsheet: "Cheatsheet PDF", video: creativeTools.videoEnabled() ? ui.text("视频") : ui.text("视频 · 未开放") })[tool]}</button>`).join("")}
      </section>
      ${toolsWorkspaceHtml()}
    `;
  }

  function toolsWorkspaceHtml() {
    return ui.html`
      ${officeTools.supports(state.tool || "docs") && state.toolView !== "library" ? ui.html`<nav class="office-view-switch" aria-label="文件导航"><button data-action="office-view-library">← 返回文件库</button></nav>` : ""}
      ${state.tool === "notes" ? '<div id="courseNotesSlot"></div>' : officeTools.supports(state.tool || "docs") && state.toolView === "library" ? window.StudyBridgeOfficeLibrary.html() : officeTools.supports(state.tool || "docs") && state.toolView !== "generate" ? officeTools.html(state.tool || "docs") : creativeTools.html(creativeContext())}
    `;
  }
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
    window.StudyBridgeOfficeLibrary.mount(creativeContext());
    void window.StudyBridgeCourseNotes.mount(creativeContext());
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
    return { userId, tool, officeEntry: state.officeEntry, courseId, courses: state.courses, api, readFiles: features.studyUploads.readFiles, esc, render: features.coreRender.render,
      isCurrent: () => state.user?.id === userId,
      confirmOfficeDelete: (name, submit) => features.studyDirectory.studyCourseDialog({
        title: ui.message`删除“${name}”？`,
        description: ui.text("删除后无法恢复，已有分享链接也会失效。"),
        submitLabel: ui.text("删除文件"),
        submit,
      }),
      confirmDelete: (_job, submit) => features.studyDirectory.studyCourseDialog({ title: ui.text("删除这份作品？"),
        description: ui.text("这份作品及其生成文件将被删除，无法恢复。"), submitLabel: ui.text("删除作品"), submit }),
      openStudyCourse: (id) => features.studyHistory.selectConversation(id, "default"),
      addStudyCourse: () => features.studyHistory.addStudyCourse({ fromNotes: true }),
      selectCourse: (id) => {
        if (state.user?.id !== userId || !state.courses.some((course) => course.id === id)) return;
        cheatsheetCourses.set(userId, id);
        try { localStorage.setItem(`studybridge.cheatsheetCourse.${userId}`, id); } catch { /* Retain the selection for this session. */ }
        features.coreRender.render();
      },
      beforeGenerate: async () => { if (tool === "cheatsheet") { clearTimeout(runtime.learningStyleTimer); await features.accountProfile.getLearningStyleEditor().saver.flush(); } },
      visible: () => state.user?.id === userId && state.mode !== "admin" && state.page === "tools" && state.tool !== "email" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate") };
  }

  return {
    toolsPage, renderToolsWorkspace, creativeContext
  };
};
