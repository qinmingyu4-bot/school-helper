"use strict";

window.StudyBridgeModules.studyMaterials = function ({
  $, SCHEDULE_PREFIX, SUPPORTED_UPLOAD_ACCEPT, api, esc, features, isGeneralChat, root, state, ui
}) {
  function courseMaterials() {
    return state.docs.filter((doc) =>
      String(doc.type || "").toLowerCase() !== "schedule" &&
      !String(doc.title || "").startsWith(SCHEDULE_PREFIX) &&
      !String(doc.title || "").startsWith("[SCHEDULE ITEM]"));
  }

  function studyMaterialListHtml() {
    const materials = courseMaterials();
    const status = state.studyDocsError ? ui.html`<p class="muted" role="status">课程资料暂时无法刷新，聊天仍可使用。<button data-action="retry-study-materials">重试加载</button></p>`
      : state.studyDocsLoading && !materials.length ? ui.html`<p class="muted" role="status">正在加载课程资料…</p>` : "";
    return status + (materials.length ? materials.map(doc => `
      <div class="study-material-entry">
        <button type="button" class="study-material-open" data-action="open-study-material" data-id="${esc(doc.id)}"><b>${esc(doc.title)}</b><small>${esc(doc.blankNote ? ui.text("空白笔记") : doc.type || "Note")}</small></button>
        <button type="button" class="study-side-icon study-material-delete" data-action="delete-study-material" data-id="${esc(doc.id)}"
          aria-label="${esc(ui.message`删除课程资料：${doc.title}`)}" title="${esc(ui.text("删除课程资料"))}"><svg aria-hidden="true"><use href="/classmates-icons.svg#trash"></use></svg></button>
      </div>`).join("")
      : status ? "" : ui.html`<p class="muted">暂无课程资料</p>`);
  }
  function updateStudyMaterials() {
    const section = root.querySelector(".study-materials");
    if (!section) return;
    const count = courseMaterials().length;
    for (const badge of root.querySelectorAll("[data-material-count]")) badge.textContent = count;
    section.querySelector(".section-title span").textContent = count;
    const list = section.querySelector(".study-material-list");
    const scrollTop = list.scrollTop;
    list.innerHTML = studyMaterialListHtml();
    list.scrollTop = scrollTop;
  }
  function updateStudySchedule() {
    features.scheduleDaily.syncDailyEntries();
    const banner = root.querySelector(".study-workspace > :is(.study-upcoming, .deadline-banner)");
    if (banner) banner.outerHTML = features.scheduleUpcoming.upcomingBanner();
    features.scheduleDaily.refreshStudyDailyIfIdle();
  }

  function studyMaterialsDialogHtml() {
    return ui.html`<dialog id="courseMaterials" data-doc-dropzone="true" closedby="any" class="side-section study-materials" aria-labelledby="courseMaterialsLabel" data-owner="${esc(state.user.id)}" data-course="${esc(state.activeCourseId)}" data-lang="${ui.getLanguage()}">
        <div class="section-title"><b id="courseMaterialsLabel">课程资料</b><span aria-live="polite">${courseMaterials().length}</span><button type="button" data-action="close-course-materials">关闭</button></div>
        <textarea id="docText" aria-label="课程资料内容" rows="3" placeholder="粘贴课程大纲、笔记或作业要求"></textarea>
        <div class="study-material-row">
          <input id="docTitle" aria-label="资料标题" placeholder="资料标题（选填）">
          <button class="study-side-icon" data-action="save-doc" title="保存课程资料" aria-label="保存课程资料"><svg aria-hidden="true"><use href="/classmates-icons.svg#save"></use></svg></button>
        </div>
        <p class="muted">选择文件或拖入此窗口，即可上传到当前课程。</p>
        <div class="study-material-row study-file-row">
          <input id="docFile" type="file" aria-label="选择课程资料文件" aria-describedby="courseUploadStatus" accept="${SUPPORTED_UPLOAD_ACCEPT}" multiple>
        </div>
        <div class="study-material-list">${studyMaterialListHtml()}</div>
        <p class="muted">课程资料每个文件最多 50 MB，多文件逐个上传。较大 PDF 优先使用提取文字；扫描件建议拆分或先做文字识别。</p>
        <p id="courseUploadStatus" class="muted" role="status" aria-live="polite"></p>
      </dialog>`;
  }

  async function deleteStudyMaterial(documentId) {
    const { activeCourseId: courseId, user } = state;
    if (!user || state.page !== "study" || isGeneralChat()) return;
    const materials = courseMaterials();
    const index = materials.findIndex(doc => doc.id === documentId);
    if (index < 0) return;
    const deleted = await features.studyDirectory.studyCourseDialog({
      title: ui.text("删除课程资料"),
      description: ui.message`删除“${materials[index].title}”及其课堂批注？此操作无法撤销。`,
      submitLabel: ui.text("删除课程资料"),
      submit: () => {
        if (state.user?.id !== user.id) throw new Error(ui.text("登录状态已变更，请重新登录。"));
        return api(`/api/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
      }
    });
    if (state.user?.id !== user.id) return;
    if (deleted?.ok) {
      for (const [key, saved] of features.studyHistory.studyHistoryCache) {
        const [owner, course] = JSON.parse(key);
        if (owner === user.id && course === courseId) saved.docs = saved.docs.filter(doc => doc.id !== documentId);
      }
    }
    if (state.page !== "study" || state.activeCourseId !== courseId) return;
    if (deleted?.ok) {
      state.docs = state.docs.filter(doc => doc.id !== documentId);
      updateStudyMaterials();
      void root.querySelector(".chat-file-library")?.refreshFiles?.();
    }
    const dialog = $("courseMaterials");
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!deleted?.ok) return;
    const buttons = dialog.querySelectorAll('[data-action="delete-study-material"]');
    (buttons[Math.min(index, buttons.length - 1)] || dialog.querySelector('[data-action="close-course-materials"]'))?.focus({ preventScroll: true });
  }

  async function loadStudyMaterials(courseId, isCurrent) {
    const docsAtStart = state.docs;
    state.studyDocsLoading = true; state.studyDocsError = false;
    updateStudyMaterials();
    try {
      const data = await api(`/api/courses/${encodeURIComponent(courseId)}/documents?summary=1`);
      if (!isCurrent() || state.activeCourseId !== courseId) return;
      if (!Array.isArray(data.documents)) throw new Error("Invalid course materials");
      if (state.docs !== docsAtStart) return;
      state.docs = data.documents;
      features.studyHistory.rememberStudyHistory();
    } catch {
      if (isCurrent() && state.activeCourseId === courseId) state.studyDocsError = true;
    } finally {
      if (isCurrent() && state.activeCourseId === courseId) {
        state.studyDocsLoading = false;
        updateStudyMaterials();
      }
    }
  }

  return {
    courseMaterials, updateStudySchedule, studyMaterialsDialogHtml, deleteStudyMaterial, loadStudyMaterials
  };
};
