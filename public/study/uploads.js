"use strict";

window.StudyBridgeModules.studyUploads = function ({
  $, MAX_COURSE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, api, features, isGeneralChat, learningLoop, loadPage, onActions,
  root, runtime, setToast, state, studyReplies, studyReplyKey, ui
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
    const next = [...new Set([...state.uploadFiles, ...incoming])];
    const limit = window.StudyBridgeUploadLimits.chatFiles;
    if (next.length > limit) throw new Error(ui.message`每条消息最多添加 ${limit} 个附件，请分批发送。本次选择未添加。`);
    const added = next.length - state.uploadFiles.length;
    state.uploadFiles = next;
    setToast(ui.message`已添加 ${added} 个文件，发送问题时会一起上传。`);
    return true;
  }

  function syncCourseUploadControls() {
    const dialog = $("courseMaterials");
    if (!dialog) return;
    const busy = Boolean(runtime.courseUpload?.pending) || studyCourseActions.saving();
    dialog.querySelectorAll('#docFile, [data-action="save-doc"]').forEach((control) => { control.disabled = busy; });
    const matches = runtime.courseUpload && dialog.dataset.course === runtime.courseUpload.courseId && dialog.dataset.owner === runtime.courseUpload.owner;
    $("courseUploadStatus").textContent = matches ? runtime.courseUpload.message : "";
  }

  async function uploadCourseFiles(files) {
    if (!files.length || !state.user) return;
    let blocked;
    if (runtime.courseUpload?.pending || studyCourseActions.saving()) blocked = ui.text("课程资料正在上传，请等待当前上传完成。");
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
    let uploaded = 0, imported = 0, skipped = 0, hasArchive = false;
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
          const result = await api(`/api/courses/${courseId}/documents`, { method: "POST", body: { title: file.fileName, ...file } });
          imported += result.archive?.imported ?? 1;
          if (result.archive) {
            hasArchive = true;
            skipped += result.archive.skipped;
          }
          uploaded += 1;
        }
        upload.message = hasArchive
          ? ui.message`已导入 ${imported} 份课程资料，跳过 ${skipped} 个文件。`
          : ui.message`已上传 ${uploaded} 个文件。`;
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
      if (uploaded && viewingCourse()) await studyCourseActions.refreshMaterials(courseId, viewingCourse);
    } finally {
      upload.pending = false;
      syncCourseUploadControls();
    }
  }

  const studyCourseActions = window.StudyBridgeCourseActions({
    state, ui, api, $, root, studyReplies, studyReplyKey, studyCourseDialog: features.studyMaterials.studyCourseDialog, currentStudyVisit: features.studyHistory.currentStudyVisit,
    addStudyCourse: features.studyHistory.addStudyCourse, removeSavedCourse: features.studyHistory.removeSavedCourse, removeSavedConversation: features.studyHistory.removeSavedConversation, loadPage, setToast,
    courseMaterials: features.studyMaterials.courseMaterials, isGeneralChat, deleteStudyMaterial: features.studyHistory.deleteStudyMaterial, loadStudyMaterials: features.studyHistory.loadStudyMaterials, syncCourseUploadControls, learningLoop
  });
  onActions(studyCourseActions.actions);

  return {
    addChatFiles, filesFromDataTransfer, hasDataTransferFiles, readFiles,
    syncCourseUploadControls, uploadCourseFiles, validateUploadFile
  };
};
