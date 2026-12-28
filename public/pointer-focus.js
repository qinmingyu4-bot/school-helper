// Text controls match :focus-visible even when tapped. Keep the caret and native
// focus, including when a click opens a dialog or restores focus after a render.
(() => {
  const root = document.documentElement;
  document.addEventListener("pointerdown", () => {
    root.toggleAttribute("data-sb-pointer-focus", true);
  }, true);
  document.addEventListener("keydown", event => {
    if (!root.hasAttribute("data-sb-pointer-focus") || event.isComposing) return;
    // Typing, selecting text and moving the caret are still part of the edit.
    const editing = event.target.isContentEditable || event.target.matches?.("input, textarea");
    if (event.key === "Tab" || event.key === "Escape" ||
        (!editing && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", " "].includes(event.key))) {
      root.removeAttribute("data-sb-pointer-focus");
    }
  }, true);
})();
