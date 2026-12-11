(function (global) {
  "use strict";
  function create({ root, window: win = global }) {
    const doc = win.document;
    function resize() {
      const input = root.querySelector("#chatInput");
      if (!input || input.closest(".workspace[inert]")) return;
      const style = win.getComputedStyle(input);
      const minimum = parseFloat(style.minHeight) || 44;
      const maximum = parseFloat(style.maxHeight) || 140;
      const borders = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
      input.style.height = `${minimum}px`;
      const needed = input.scrollHeight + borders;
      input.style.height = `${Math.max(minimum, Math.min(maximum, needed))}px`;
      input.style.overflowY = needed > maximum ? "auto" : "hidden";
    }
    function closeMenus(focus = false) {
      root.querySelectorAll(".quick-prompts-more[open]").forEach((menu) => {
        menu.open = false;
        if (focus) menu.querySelector("summary")?.focus();
      });
    }
    function closeActions(toggle, focus = false) {
      toggle.setAttribute("aria-expanded", "false");
      if (focus) toggle.focus();
    }
    doc.addEventListener("input", (event) => { if (event.target.id === "chatInput") resize(); });
    doc.addEventListener("click", (event) => {
      const toggle = root.querySelector(".study-actions-toggle");
      if (toggle?.contains(event.target)) {
        toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
      } else if (toggle && (!event.target.closest?.(".course-chat-actions") || event.target.closest("button"))) {
        closeActions(toggle);
      }
      if (!event.target.closest?.(".quick-prompts-more") || event.target.closest?.(".quick-prompts-more button")) closeMenus();
    });
    doc.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (event.target.closest?.(".quick-prompts-more")) { event.preventDefault(); closeMenus(true); }
      const toggle = root.querySelector('.study-actions-toggle[aria-expanded="true"]');
      if (toggle && toggle.getClientRects().length && !doc.querySelector("dialog[open]")) {
        event.preventDefault();
        closeActions(toggle, true);
      }
    });
    win.addEventListener("resize", resize);
    doc.fonts?.addEventListener("loadingdone", resize);
    return { resize, closeMenus };
  }
  if (typeof module === "object" && module.exports) module.exports = { create };
  else global.StudyBridgeComposer = { create };
})(typeof window === "object" ? window : globalThis);
