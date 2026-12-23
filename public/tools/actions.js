"use strict";

window.StudyBridgeModules.toolsActions = function ({
  $, creativeTools, features, officeTools, onAction, setToast, state, ui
}) {
  onAction("creative-*", async (button) => {
    await creativeTools.handle(button, features.toolsWorkspace.creativeContext()); return;
  });

  onAction("tool-mode", async (button) => {
    if (!["notes", "docs", "sheets", "slides", "images", "cheatsheet"].includes(button.dataset.tool)) return;
    creativeTools.capture();
    officeTools.capture();
    if (state.officeEntry?.share) history.replaceState(history.state, "", location.pathname + location.search);
    state.tool = button.dataset.tool || "docs";
    state.toolView = "library";
    state.officeEntry = null;
    localStorage.setItem("studybridge.tool", state.tool);
    features.toolsWorkspace.renderToolsWorkspace();
    if (state.tool !== "notes" && state.tool !== "email" && !officeTools.supports(state.tool)) { await creativeTools.load(features.toolsWorkspace.creativeContext()); features.toolsWorkspace.renderToolsWorkspace(); }
    return;
  });

  onAction(["office-view-library", "office-view-generate", "office-library-open", "office-library-new", "office-library-resume", "office-library-generated"], async (button, action) => {
    if (!officeTools.supports(state.tool)) return;
    officeTools.capture();
    creativeTools.capture();
    const userId = state.user?.id, tool = state.tool, entry = state.officeEntry;
    if (action === "office-view-library") {
      await officeTools.flush();
      if (state.officeEntry !== entry) return;
    }
    if (state.user?.id !== userId || state.tool !== tool || state.page !== "tools") return;
    if (state.officeEntry?.share) history.replaceState(history.state, "", location.pathname + location.search);
    state.toolView = action === "office-view-library" ? "library" : ["office-view-generate", "office-library-generated"].includes(action) ? "generate" : "edit";
    state.officeEntry = state.toolView === "edit" ? { key: crypto.randomUUID(), ...(action === "office-library-new" ? { create: true } : action === "office-library-resume" ? { resume: true } : { id: button.dataset.id }) } : null;
    if (state.toolView === "library") window.StudyBridgeOfficeLibrary.invalidate(userId);
    if (state.toolView === "edit") officeTools.mark(tool, "selected");
    features.toolsWorkspace.renderToolsWorkspace();
    if (state.toolView === "generate") {
      await creativeTools.load(features.toolsWorkspace.creativeContext());
      if (state.user?.id !== userId || state.tool !== tool || state.toolView !== "generate" || state.page !== "tools") return;
      if (action === "office-library-generated") creativeTools.select(button.dataset.id);
      features.toolsWorkspace.renderToolsWorkspace();
    }
    return;
  });

  onAction("copy-output", async (button) => {
    await window.StudyBridgeClipboard.copyText($("toolOutput")?.innerText || "");
    setToast(ui.text("已复制。"));
    features.coreRender.render();
    return;
  });
};
