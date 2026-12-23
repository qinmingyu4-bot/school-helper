"use strict";

window.StudyBridgeModules.studyUploads = function ({
  $, MAX_COURSE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, api, dmAttachments, features, isGeneralChat, learningLoop,
  loadPage, root, runtime, setToast, state, ui
}) {
  async function readFiles(files, maxBytes = MAX_UPLOAD_BYTES) {
    const list = Array.from(files || []);
    list.forEach((file) => validateUploadFile(file, maxBytes));
    return Promise.all(list.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ fileName: file.name, fileType: file.type, fileSize: file.size, fileData: reader.result });
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    })));
  }

  function validateUploadFile(file, maxBytes = MAX_UPLOAD_BYTES) {
    if (!file) throw new Error(ui.text("没有读取到文件。"));
    if (file.size > maxBytes) {
      throw new Error(ui.message`文件太大：${file.name}。单文件最大支持 ${maxBytes / 1024 / 1024} MB。`);
    }
  }

  function filesFromDataTransfer(dataTransfer) {
    const direct = Array.from(dataTransfer?.files || []).filter(Boolean);
    if (direct.length) return direct;
    return Array.from(dataTransfer?.items || [])
      .map((item) => (item.kind === "file" && typeof item.getAsFile === "function" ? item.getAsFile() : null))
      .filter(Boolean);
  }

  function hasDataTransferFiles(dataTransfer) {
    return Array.from(dataTransfer?.types || []).includes("Files") || Array.from(dataTransfer?.items || []).some((item) => item.kind === "file") || Boolean(dataTransfer?.files?.length);
  }

  function addChatFiles(files) {
    const incoming = Array.from(files || []).filter(Boolean);
    if (!incoming.length) return false;
    incoming.forEach((file) => validateUploadFile(file));
    const seen = new Set(state.uploadFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
    for (const file of incoming) {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (!seen.has(key)) {
        state.uploadFiles.push(file);
        seen.add(key);
      }
    }
    setToast(ui.message`已添加 ${incoming.length} 个文件，发送问题时会一起上传。`);
    return true;
  }

  function syncCourseUploadControls() {
    const dialog = $("courseMaterials");
    if (!dialog) return;
    const busy = Boolean(runtime.courseUpload?.pending);
    dialog.querySelectorAll('#docFile, [data-action="save-doc"]').forEach((control) => { control.disabled = busy; });
    const matches = runtime.courseUpload && dialog.dataset.course === runtime.courseUpload.courseId && dialog.dataset.owner === runtime.courseUpload.owner;
    $("courseUploadStatus").textContent = matches ? runtime.courseUpload.message : "";
  }

  async function uploadCourseFiles(files) {
    if (!files.length || !state.user) return;
    let blocked;
    if (runtime.courseUpload?.pending) blocked = ui.text("课程资料正在上传，请等待当前上传完成。");
    else if (isGeneralChat()) blocked = ui.text("请在对话输入区上传附件，或选择课程后上传课程资料。");
    else if (!state.activeCourseId) blocked = ui.text("请先选择或新增课程。");
    if (blocked) {
      setToast(blocked);
      features.coreRender.render();
      return;
    }
    const courseId = state.activeCourseId;
    const owner = state.user.id;
    const viewingCourse = () => state.user?.id === owner && state.mode === "student" && state.page === "study" && state.activeCourseId === courseId;
    const upload = runtime.courseUpload = { courseId, owner, pending: true, message: "" };
    let uploaded = 0;
    let currentFile;
    try {
      try {
        files.forEach((file) => validateUploadFile(file, MAX_COURSE_UPLOAD_BYTES));
        for (const selected of files) {
          currentFile = selected;
          upload.message = ui.message`正在上传 ${uploaded + 1}/${files.length}：${selected.name}`;
          syncCourseUploadControls();
          const [file] = await readFiles([selected], MAX_COURSE_UPLOAD_BYTES);
          if (state.user?.id !== owner) return;
          await api(`/api/courses/${courseId}/documents`, { method: "POST", body: { title: file.fileName, ...file } });
          uploaded += 1;
        }
        upload.message = ui.message`已上传 ${uploaded} 个文件。`;
      } catch (error) {
        const message = error.message || ui.text("文件上传失败。");
        upload.message = currentFile
          ? ui.message`已成功上传 ${uploaded}/${files.length} 个文件；${currentFile.name} 上传失败：${message}。已成功上传的资料已保留。`
          : message;
      }
      if (state.user?.id !== owner) return;
      syncCourseUploadControls();
      if (!viewingCourse() || !$("courseMaterials")?.open) {
        setToast(upload.message);
        features.coreRender.render();
      }
      if (uploaded && viewingCourse()) await loadPage("study");
      if (uploaded && viewingCourse()) { await learningLoop.refresh(); learningLoop.offer("upload"); }
    } finally {
      upload.pending = false;
      syncCourseUploadControls();
    }
  }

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
      addChatFiles(files);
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
    if (!hasDataTransferFiles(event.dataTransfer)) return true;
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
    if (state.user && state.page === "classmates" && state.classmateChatOpen && hasDataTransferFiles(event.dataTransfer)) {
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
      if (!hasDataTransferFiles(event.dataTransfer)) return;
      event.preventDefault();
      root.querySelector("[data-dm-dropzone]").classList.remove("drop-ready");
      try { dmAttachments.add(filesFromDataTransfer(event.dataTransfer)); } catch (error) { setToast(error.message); }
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
    const droppedFiles = filesFromDataTransfer(event.dataTransfer);
    if (!droppedFiles.length) {
      setToast(ui.text("没有读取到文件。请从桌面、文件夹或 Chrome 下载列表直接拖到这里。"));
      features.coreRender.render();
      return;
    }
    if (docZone) {
      await uploadCourseFiles(droppedFiles);
      return;
    }
    try {
      if (addChatFiles(droppedFiles)) features.coreRender.render();
    } catch (error) {
      setToast(error.message || ui.text("文件上传失败。"));
      features.coreRender.render();
    }
  });

  return {
    readFiles, validateUploadFile, addChatFiles, syncCourseUploadControls, uploadCourseFiles
  };
};
