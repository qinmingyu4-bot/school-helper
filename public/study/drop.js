"use strict";

window.StudyBridgeModules.studyDrop = function ({
  $, dmAttachments, features, root, setToast, state, ui
}) {
  document.addEventListener("paste", (event) => {
    if (state.user && state.page === "classmates" && event.target?.id === "dmInput") {
      const files = window.StudyBridgeChatAttachments.clipboardImages(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      try { dmAttachments.add(files); } catch (error) { setToast(error.message); }
      features.coreRender.render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (!state.user || state.page !== "study" || event.target?.id !== "chatInput") return;
    const files = window.StudyBridgeChatAttachments.clipboardImages(event.clipboardData);
    if (!files.length) return; // Let the browser paste ordinary text normally.
    event.preventDefault();
    const input = event.target;
    let start = input.selectionStart, end = input.selectionEnd;
    try {
      features.studyUploads.addChatFiles(files);
      const text = event.clipboardData.getData("text/plain");
      if (text) input.setRangeText(text, start, end, "end");
      start = input.selectionStart;
      end = input.selectionEnd;
    } catch (error) {
      setToast(error.message || ui.text("截图读取失败，请重试或选择图片文件。"));
    }
    features.coreRender.render();
    const restored = $("chatInput");
    restored?.focus();
    restored?.setSelectionRange(start, end);
  });

  function skipMaterialDrag(event) {
    const dialog = $("courseMaterials");
    if (!dialog?.open) return false;
    if (!features.studyUploads.hasDataTransferFiles(event.dataTransfer)) return true;
    // A native modal also receives events from its backdrop.
    if (event.target !== dialog && dialog.contains(event.target)) return false;
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && event.clientX >= bounds.left && event.clientX < bounds.right &&
        event.clientY >= bounds.top && event.clientY < bounds.bottom) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
    dialog.classList.remove("drop-ready");
    return true;
  }

  document.addEventListener("dragover", (event) => {
    if (state.user && state.page === "classmates" && state.classmateChatOpen && features.studyUploads.hasDataTransferFiles(event.dataTransfer)) {
      const zone = root.querySelector("[data-dm-dropzone]");
      if (zone) { event.preventDefault(); zone.classList.add("drop-ready"); }
      return;
    }
    if (!state.user || state.page !== "study" || skipMaterialDrag(event)) return;
    const zone = event.target.closest("[data-chat-dropzone], [data-doc-dropzone]") || $("chatInput")?.closest("[data-chat-dropzone]");
    if (!zone) return;
    event.preventDefault();
    zone.classList.add("drop-ready");
  });

  document.addEventListener("dragleave", (event) => {
    event.target.closest?.("[data-dm-dropzone]")?.classList.remove("drop-ready");
    event.target.closest?.("[data-chat-dropzone], [data-doc-dropzone]")?.classList.remove("drop-ready");
  });

  document.addEventListener("drop", async (event) => {
    if (state.user && state.page === "classmates" && state.classmateChatOpen && root.querySelector("[data-dm-dropzone]")) {
      if (!features.studyUploads.hasDataTransferFiles(event.dataTransfer)) return;
      event.preventDefault();
      root.querySelector("[data-dm-dropzone]").classList.remove("drop-ready");
      try { dmAttachments.add(features.studyUploads.filesFromDataTransfer(event.dataTransfer)); } catch (error) { setToast(error.message); }
      features.coreRender.render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (!state.user || state.page !== "study" || skipMaterialDrag(event)) return;
    const docZone = event.target.closest("[data-doc-dropzone]");
    const chatZone = event.target.closest("[data-chat-dropzone]") || $("chatInput")?.closest("[data-chat-dropzone]");
    const zone = docZone || chatZone;
    if (!zone) return;
    event.preventDefault();
    document.querySelectorAll("[data-chat-dropzone], [data-doc-dropzone]").forEach((item) => item.classList.remove("drop-ready"));
    const droppedFiles = features.studyUploads.filesFromDataTransfer(event.dataTransfer);
    if (!droppedFiles.length) {
      setToast(ui.text("没有读取到文件。请从桌面、文件夹或 Chrome 下载列表直接拖到这里。"));
      features.coreRender.render();
      return;
    }
    if (docZone) {
      await features.studyUploads.uploadCourseFiles(droppedFiles);
      return;
    }
    try {
      if (features.studyUploads.addChatFiles(droppedFiles)) features.coreRender.render();
    } catch (error) {
      setToast(error.message || ui.text("文件上传失败。"));
      features.coreRender.render();
    }
  });
};
