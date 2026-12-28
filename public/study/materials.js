"use strict";

window.StudyBridgeModules.studyMaterials = function ({
  SCHEDULE_PREFIX, SUPPORTED_UPLOAD_ACCEPT, chatSpaces, courseChats, esc, features, isGeneralChat,
  learningStyle, pageLabels, root, state, ui, usageView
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
    const intro = root.querySelector(".study-workspace .study-start");
    if (intro && !state.studyDocsLoading) {
      const template = document.createElement("template");
      template.innerHTML = features.studyDirectory.onboardingHtml();
      const next = template.content.querySelector(".study-start");
      if (next && next.innerHTML !== intro.innerHTML) {
        next.open = intro.open;
        intro.replaceWith(next);
      }
    }
  }
  function updateStudySchedule() {
    features.scheduleDaily.syncDailyEntries();
    features.scheduleDaily.refreshStudyDailyIfIdle();
    const menuLabel = root.querySelector('.side-nav [data-page="schedule"] small');
    if (menuLabel) menuLabel.textContent = features.coreSidebar.scheduleSubtitle(pageLabels.schedule[2]);
    const banner = root.querySelector(".study-workspace > :is(.study-upcoming, .deadline-banner)");
    if (banner) banner.outerHTML = features.scheduleUpcoming.upcomingBanner();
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
          <input id="docFile" type="file" aria-label="选择课程资料文件" aria-describedby="courseUploadStatus" accept="${SUPPORTED_UPLOAD_ACCEPT},.zip,application/zip" multiple>
        </div>
        <div class="study-material-list">${studyMaterialListHtml()}</div>
        <p class="muted">课程资料每个文件最多 50 MB，多文件逐个上传。较大 PDF 优先使用提取文字；扫描件建议拆分或先做文字识别。</p>
        <p class="muted">ZIP 会自动解压，最多导入 64 份资料，解压后合计不超过 50 MB。</p>
        <p id="courseUploadStatus" class="muted" role="status" aria-live="polite"></p>
      </dialog>`;
  }

  function studySidebarHtml() {
    const courses = courseChats.visibleCourses(state.courses);
    return ui.html`
      <section class="side-section study-course-directory" data-doc-dropzone="true">
        <div class="directory-heading"><b>课程与聊天</b></div>
        <button class="course-item directory-main-chat ${isGeneralChat() ? "active" : ""}" data-action="select-course" data-id="${chatSpaces.general.id}" ${isGeneralChat() ? 'aria-current="page"' : ""}>
          <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H9l-5 2 1.2-4.5A7.5 7.5 0 0 1 11.5 4h1a7.5 7.5 0 0 1 7.5 7.5Z"/><path d="M9 10h7m-7 3h4"/></svg></i>
          <b>${ui.text(chatSpaces.general.name)}</b><small>${ui.text(chatSpaces.general.term)}</small>
        </button>
        ${state.mode === "student" ? usageView.disclosureHtml() : ""}
        <div class="directory-section-title"><b>我的课程</b><button type="button" data-action="add-course"><i aria-hidden="true">＋</i>新增课程</button></div>
        <div class="course-list">
          ${courses.length ? courses.map(features.studyDirectory.courseFolderHtml).join("") : ui.html`<p class="muted">还没有课程。导入课表可自动添加，也可点击新增。</p>`}
        </div>
      </section>
      <details class="side-section study-preferences"><summary class="section-title"><b>学习偏好</b><span data-learning-style-status role="status">${features.accountPreferences.learningStyleStatus()}</span></summary>
        <p class="study-preference-scope">用于课程学习、作业和考试；日常问题按提问语言自然回答。</p>
        <div class="study-preference-options">
          ${features.accountPreferences.prefBox("englishTerms", ui.text("保留英文术语"))}
          ${features.accountPreferences.prefBox("englishAnswers", ui.text("英文作答 / 草稿"))}
          ${features.accountPreferences.prefBox("chineseExplanations", ui.text("中文解释解题思路"))}
        </div>
        <p hidden data-learning-style-summary>${esc(learningStyle.summary(features.accountPreferences.getLearningStyleEditor().saver.snapshot().draft))}</p>
        <label class="study-instruction-label" for="customInstruction">自定义要求<span>选填</span></label>
        <textarea id="customInstruction" maxlength="500" rows="3" placeholder="例如：先给英文答案，再用中文解释">${esc(features.accountPreferences.getLearningStyleEditor().saver.snapshot().draft.customInstruction)}</textarea>
        <div class="study-preference-footer"><small class="muted">本次提问的要求优先</small><button class="study-side-icon" data-action="save-prefs" title="保存偏好" aria-label="保存偏好"><svg aria-hidden="true"><use href="/classmates-icons.svg#save"></use></svg></button></div>
      </details>
    `;
  }

  function studyCourseDialog({ title, description, submitLabel, askName = false, destructive = true, submit }) {
    if (document.querySelector(".study-course-dialog[open]")) return Promise.resolve(null);
    const opener = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "study-course-dialog";
    dialog.setAttribute("aria-labelledby", "studyCourseDialogTitle");
    dialog.setAttribute("aria-describedby", "studyCourseDialogDescription");
    dialog.innerHTML = ui.html`
      <form novalidate>
        <header>
          <h2 id="studyCourseDialogTitle">${esc(title)}</h2>
          <p id="studyCourseDialogDescription">${esc(description)}</p>
        </header>
        ${askName ? ui.html`<label>课程名称<input name="courseName" maxlength="120" placeholder="例如 ECO101" aria-describedby="studyCourseDialogError" required autofocus></label>` : ""}
        <p id="studyCourseDialogError" class="study-dialog-error" role="alert" hidden></p>
        <footer>
          <button type="button" data-study-dialog-cancel ${askName ? "" : "autofocus"}>取消</button>
          <button type="submit" class="${askName || !destructive ? "study-dialog-primary" : "study-dialog-danger"}">${esc(submitLabel)}</button>
        </footer>
      </form>
    `;
    const form = dialog.querySelector("form");
    const nameField = form.elements.namedItem("courseName");
    const errorMessage = dialog.querySelector(".study-dialog-error");
    const cancelButton = dialog.querySelector("[data-study-dialog-cancel]");
    const submitButton = dialog.querySelector('button[type="submit"]');
    let result = null;
    let pending = false;
    const showError = (message) => {
      errorMessage.hidden = !message;
      errorMessage.textContent = message;
    };
    nameField?.addEventListener("input", () => { nameField.removeAttribute("aria-invalid"); showError(""); });
    cancelButton.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (pending) return;
      const name = nameField?.value.trim();
      if (askName && !name) {
        nameField.setAttribute("aria-invalid", "true");
        showError(ui.text("请输入课程名称。"));
        nameField.focus();
        return;
      }
      showError("");
      pending = cancelButton.disabled = submitButton.disabled = true;
      if (nameField) nameField.readOnly = true;
      form.setAttribute("aria-busy", "true");
      try {
        result = await submit(name);
        dialog.close();
      } catch (error) {
        showError(ui.text(error.message));
        if (error.status === 401) {
          const loginLink = document.createElement("a");
          loginLink.href = "/login?page=study";
          loginLink.textContent = ui.text("重新登录");
          errorMessage.replaceChildren(ui.text("登录状态已失效。"), " ", loginLink);
        }
      } finally {
        pending = cancelButton.disabled = submitButton.disabled = false;
        if (nameField) nameField.readOnly = false;
        form.removeAttribute("aria-busy");
      }
    });
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        dialog.remove();
        if (opener?.isConnected) opener.focus({ preventScroll: true });
        resolve(result);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  return {
    courseMaterials, studyCourseDialog, studyMaterialsDialogHtml, studySidebarHtml, updateStudyMaterials,
    updateStudySchedule
  };
};
