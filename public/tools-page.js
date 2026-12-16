(function (root, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else root.StudyBridgeToolsPage = create;
})(globalThis, function createToolsPage(deps) {
  "use strict";
  const {
    ui, state, pageHeader, officeTools, creativeTools, creativeContext
  } = deps;

  function toolsPage() {
    return ui.html`
      ${pageHeader("STUDY TOOLS", ui.text("工具"), ui.text("课堂笔记、文档、表格、演示和图片"))}
      <section class="tools-tabs" aria-label="工具选择">
        ${["notes", "docs", "sheets", "slides", "images", "cheatsheet", ...(creativeTools.videoEnabled() ? ["video"] : [])].map((tool) => `<button class="${(state.tool || "docs") === tool ? "active" : ""}" aria-pressed="${(state.tool || "docs") === tool}" data-action="tool-mode" data-tool="${tool}" ${tool === "video" && !creativeTools.videoEnabled() ? ui.text('disabled title="视频生成暂未开放"') : ""}>${({ notes: ui.text("课堂笔记"), docs: "SB Docs", sheets: "SB Sheets", slides: "SB Slides", images: ui.text("图片"), cheatsheet: "Cheatsheet PDF", video: creativeTools.videoEnabled() ? ui.text("视频") : ui.text("视频 · 未开放") })[tool]}</button>`).join("")}
      </section>
      ${toolsWorkspaceHtml()}
    `;
  }

  function toolsWorkspaceHtml() {
    return ui.html`
      ${officeTools.supports(state.tool || "docs") && state.toolView !== "library" ? ui.html`<nav class="office-view-switch" aria-label="文件导航"><button data-action="office-view-library">← 返回文件库</button></nav>` : ""}
      ${state.tool === "notes" ? '<div id="courseNotesSlot"></div>' : officeTools.supports(state.tool || "docs") && state.toolView === "library" ? deps.officeLibrary.html() : officeTools.supports(state.tool || "docs") && state.toolView !== "generate" ? officeTools.html(state.tool || "docs") : creativeTools.html(creativeContext())}
    `;
  }

  return { toolsPage, toolsWorkspaceHtml };
});
