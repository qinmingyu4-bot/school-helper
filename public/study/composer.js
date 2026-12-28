"use strict";

window.StudyBridgeModules.studyComposer = function ({
  $, SUPPORTED_UPLOAD_ACCEPT, activeStudyReply, activeStudyTask, api, chatSpaces, esc, features,
  formatFileSize, isGeneralChat, root, state, studyComposer, studyDrafts, studyModes, studyReplyKey,
  studyThinking, studyThinkingByAccount, ui, uploadPreviewUrls
}) {
  const studyModeStorageKey = () => `studybridge.studyMode.${state.user.id}.${state.activeCourseId}${state.activeConversationId === "default" ? "" : `.${state.activeConversationId}`}`;
  const studyThinkingStorageKey = () => `studybridge.studyThinking.${state.user.id}`;
  const canUseAdvancedThinking = () => studyThinking.canUseAdvanced(state.user.role, state.user.membershipTier);

  function studyThinkingEffort() {
    const key = studyThinkingStorageKey();
    let value = studyThinkingByAccount.get(key);
    if (!value) {
      try { value = localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
    }
    if (!Object.hasOwn(studyThinking.levels, value)) return studyThinking.defaultLevel;
    return studyThinking.levels[value].plusOnly && !canUseAdvancedThinking() ? studyThinking.highestFreeLevel : value;
  }

  function loadStudyMode() {
    if (isGeneralChat()) { state.studyMode = "general"; return; }
    let saved = "";
    try { saved = localStorage.getItem(studyModeStorageKey()); } catch { /* Storage may be disabled. */ }
    state.studyMode = studyModes.getMode(saved) ? saved : studyModes.defaultMode;
  }

  function quickPromptsHtml() {
    const selected = studyModes.getMode(state.studyMode) || studyModes.getMode(studyModes.defaultMode);
    const prompts = isGeneralChat() ? chatSpaces.prompts : [...selected.prompts, ...studyModes.globalPrompts];
    const buttons = prompts.map(([label, prompt]) => `<button type="button" data-action="quick-prompt" data-prompt="${esc(prompt)}" title="${esc(ui.text(label))}">${esc(ui.text(label))}</button>`);
    return ui.html`<div class="quick-prompts-direct">${buttons.slice(0, 3).join("")}</div>
      <details class="quick-prompts-more"><summary><span class="quick-prompts-desktop">更多</span><span class="quick-prompts-mobile">快捷指令</span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="quick-prompts-menu"><div class="quick-prompts-mobile">${buttons.slice(0, 3).join("")}</div>${buttons.slice(3).join("")}</div></details>`;
  }

  function sendButtonContent(pending) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24">${pending ? '<rect x="5" y="5" width="14" height="14" rx="2"/>' : '<path d="M12 19V5m-7 7 7-7 7 7"/>'}</svg>`;
  }

  function bindChatFileLibrary(panel) {
    if (state.activeConversationId === "") return;
    const courseId = state.activeCourseId, conversationId = state.activeConversationId;
    const search = panel.querySelector("input"), results = panel.querySelector(".file-results");
    const count = panel.querySelector("summary small");
    let files = [], request = 0, loaded = false;
    function display() {
      const normalize = value => String(value).normalize("NFKC").toLowerCase().replace(/\s+/g, "");
      const query = normalize(search.value);
      const matches = files.filter(file => normalize(`文件${file.number} File ${file.number} ${file.name} ${file.excerpt}`).includes(query));
      results.innerHTML = matches.map(file => {
        const label = ui.message`文件 ${file.number}`;
        const description = file.excerpt || ui.text(file.kind === "image" ? "图片附件" : "暂无可读文字");
        return `<button type="button" data-file-number="${file.number}" aria-label="${esc(ui.message`引用 ${label} · ${file.name}`)}"><span class="file-number">${esc(label)}</span><span class="file-text">${esc(file.name)} <small>（${esc(description)}）</small></span><span class="file-use">${ui.text("引用")}</span></button>`;
      }).join("") || esc(ui.text(files.length ? "没有匹配的文件。" : "此对话还没有已发送的附件。"));
    }
    panel.refreshFiles = async () => {
      const version = ++request;
      if (!loaded) results.textContent = ui.text("正在读取文件库…");
      try {
        const data = await api(`/api/courses/${encodeURIComponent(courseId)}/file-library?conversationId=${encodeURIComponent(conversationId)}`);
        if (!panel.isConnected || version !== request) return;
        files = data.files;
        count.textContent = String(files.length);
        loaded = true;
        display();
      } catch {
        if (panel.isConnected && version === request) {
          loaded = false;
          results.textContent = ui.text("文件库暂时无法读取，重新展开可重试。");
        }
      }
    };
    search.oninput = () => { if (loaded) display(); };
    panel.ontoggle = () => { if (panel.open) panel.refreshFiles(); };
    results.onclick = event => {
      const button = event.target.closest("[data-file-number]"), input = $("chatInput");
      if (!button || !input) return;
      const number = Number(button.dataset.fileNumber);
      const label = input.value ? ui.message`文件 ${number}` : ui.message`请参考文件 ${number}，`;
      input.setRangeText(label, input.selectionStart, input.selectionEnd, "end"); rememberComposer(true);
      input.focus();
      studyComposer.resize();
    };
    panel.refreshFiles();
  }

  const dictation = window.StudyBridgeScheduleVoice.createDictation({
    current: () => state.user && features.studyReplies.studyWorkspaceVisible() ? studyReplyKey() : null,
    input: () => $("chatInput"),
    async transcribe(blob, signal) {
      const text = await window.StudyBridgeScheduleVoice.transcribeSpeech(blob, signal, async clip => {
        const extension = clip.type.includes("wav") ? "wav" : clip.type.includes("mp4") ? "m4a" : "webm";
        const file = new File([clip], `voice.${extension}`, { type: clip.type });
        const [body] = await features.studyUploads.readFiles([file], 8 * 1024 * 1024);
        signal.throwIfAborted();
        if (!isGeneralChat()) body.courseName = state.courses.find(course => course.id === state.activeCourseId)?.name;
        return (await api("/api/study/transcribe", { method: "POST", body, signal })).text;
      });
      if (!text) throw new Error(ui.text("未录到语音，请重试。"));
      return text;
    },
    update({ phase, message, retry }) {
      const mic = root.querySelector(".study-mic");
      if (!mic) return;
      const active = phase !== "idle";
      mic.dataset.phase = phase;
      mic.title = ui.text(phase === "recording" ? "结束录音" : phase === "transcribing" ? "取消转写" : active ? "取消录音" : "语音输入");
      mic.setAttribute("aria-label", mic.title);
      const status = root.querySelector(".study-voice-status");
      status.hidden = !message;
      status.querySelector("span").textContent = ui.text(message);
      status.querySelector('[data-action="retry-voice"]').hidden = !retry;
      const send = root.querySelector('.compose-row [data-action="send-chat"]');
      if (send) send.disabled = features.studyHistory.studySendBlocked() || active;
    }
  });
  window.addEventListener("pagehide", dictation.cancel);

  function rememberComposer(edited = false) {
    const input = $("chatInput");
    if (!input || !state.user || input.dataset.draftKey !== studyReplyKey()) return;
    const key = studyReplyKey();
    studyDrafts.set(key, { ...studyDrafts.get(key), text:input.value, files:[...state.uploadFiles] }, edited);
    const status = root.querySelector("[data-study-draft-storage]");
    if (status) status.hidden = !studyDrafts.get(key)?.unsaved;
    const notice = root.querySelector("[data-study-unconfirmed]");
    if (notice) notice.hidden = !studyDrafts.get(key)?.unconfirmed;
  }

  document.addEventListener("input", event => { if (event.target.id === "chatInput") rememberComposer(true); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) rememberComposer(); });
  window.addEventListener("pagehide", () => rememberComposer());

  function draftNotice() {
    const draft = studyDrafts.get(studyReplyKey());
    return ui.html`
      <small role="status" data-study-draft-storage ${draft?.unsaved ? "" : "hidden"}>草稿暂时无法保存，请保留当前页面。</small>
      ${draft?.reselect ? ui.html`<small role="status" data-study-draft-files>附件未保留，请重新选择。 <button type="button" data-action="dismiss-draft-files">知道了</button></small>` : ""}
      ${draft?.unconfirmed ? ui.html`<small role="status" data-study-unconfirmed><span>上次发送结果未确认，请先核对聊天记录。</span>${draft.retryFiles ? ui.html` <button type="button" data-action="new-draft-submission">改为新提问</button>` : ""}</small>` : ""}`;
  }

  function composerHtml() {
    const thinkingEffort = studyThinkingEffort();
    const advancedThinking = canUseAdvancedThinking();
    return ui.html`
      <footer class="composer composer-light" ${state.activeConversationId === "" ? "inert" : 'data-chat-dropzone="true"'}>
        <div class="study-toolbar${isGeneralChat() ? " general-toolbar" : ""}">
          ${isGeneralChat() ? "" : ui.html`<label class="study-mode-control"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 7v14M3 3h3a6 6 0 0 1 6 3 6 6 0 0 1 6-3h3v16h-3a6 6 0 0 0-6 2 6 6 0 0 0-6-2H3z"/></svg><select id="studyMode" aria-label="学习模式" title="学习模式">
            ${Object.entries(studyModes.modes).map(([id, mode]) => `<option value="${id}" ${state.studyMode === id ? "selected" : ""}>${esc(ui.text(mode.label))}</option>`).join("")}
          </select></label>`}
          <div class="quick-prompts" aria-label="${isGeneralChat() ? ui.text("主聊天快捷问题") : ui.text("学习快捷指令")}">${quickPromptsHtml()}</div>
        </div>
        <details class="chat-file-library" data-owner="${esc(state.user?.id)}" data-language="${ui.getLanguage()}"><summary><svg class="chat-files-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7v12h18V7h-9l-2-2H3z"/></svg><span class="chat-files-label">对话文件库</span><small></small></summary><div class="file-library-body"><input type="search" aria-label="搜索对话文件" placeholder="搜索编号、文件名或摘录"><div class="file-results" aria-live="polite"></div></div></details>
        ${state.studyStatus === "unavailable" ? ui.html`<small data-study-status role="status">任务组件未加载，请保留草稿并刷新页面。</small>` : ""}
        ${state.studyStatus === "checking" ? ui.html`<small data-study-status role="status">正在确认后台任务，可以先写问题。</small>` : ""}
        ${state.studyStatus === "retry" ? ui.html`<small data-study-status role="status">暂时无法确认后台任务，已暂停发送。 <button type="button" data-action="retry-study-status">重新检查任务状态</button></small>` : ""}
        ${draftNotice()}
        <div class="compose-row">
          <textarea id="chatInput" rows="1" placeholder="输入问题…" aria-label="问题"></textarea>
          <button type="button" class="attach" data-action="pick-chat-file" aria-label="上传附件" title="上传附件；也可拖放文件，或在输入框按 Ctrl+V 粘贴截图"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
          <input id="chatFile" class="hidden" type="file" multiple accept="${SUPPORTED_UPLOAD_ACCEPT},.zip,application/zip,*/*">
          <div class="study-input-tools"><label class="study-thinking-control" title="思考强度"><select id="studyThinkingEffort" aria-label="思考强度">
            ${Object.entries(studyThinking.levels).map(([effort, { label, plusOnly }]) => `<option value="${effort}" ${thinkingEffort === effort ? "selected" : ""} ${plusOnly && !advancedThinking ? "disabled" : ""}>${esc(ui.text(label))}</option>`).join("")}
          </select></label>
          <button type="button" class="study-mic" data-action="study-voice" aria-label="语音输入" title="语音输入">
            <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg>
          </button></div>
          <button class="send" data-action="${activeStudyTask() ? "stop-study-task" : activeStudyReply() ? "stop-chat" : "send-chat"}" ${features.studyHistory.studySendBlocked() ? "disabled" : ""} ${activeStudyReply() || activeStudyTask() ? ui.text('title="正在生成，点击停止" aria-label="停止生成"') : ui.text('aria-label="发送"')}>${sendButtonContent(Boolean(activeStudyReply() || activeStudyTask()))}</button>
        </div>
        <div class="study-voice-status" hidden><span role="status"></span>
          <button type="button" data-action="retry-voice">重试转写</button>
          <button type="button" data-action="cancel-voice">取消</button>
        </div>
        ${selectedUploadFilesHtml()}
      </footer>
    `;
  }

  function selectedUploadFilesHtml() {
    for (const [file, url] of uploadPreviewUrls) {
      if (!state.uploadFiles.includes(file)) { URL.revokeObjectURL(url); uploadPreviewUrls.delete(file); }
    }
    if (!state.uploadFiles.length) {
      return "";
    }
    return `
      <div class="upload-list">
        ${state.uploadFiles.map((file, index) => ui.html`
          <span class="upload-pill">
            ${uploadImagePreview(file)}
            <b>${esc(file.name)}</b>
            <small>${esc(formatFileSize(file.size))}</small>
            <button data-action="remove-chat-file" data-index="${index}" aria-label="移除 ${esc(file.name)}">×</button>
          </span>
        `).join("")}
      </div>
    `;
  }

  function uploadImagePreview(file) {
    if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type)) return "";
    if (!uploadPreviewUrls.has(file)) uploadPreviewUrls.set(file, URL.createObjectURL(file));
    return ui.html`<img class="upload-image-preview" src="${esc(uploadPreviewUrls.get(file))}" alt="待发送图片：${esc(file.name)}">`;
  }

  return {
    bindChatFileLibrary, canUseAdvancedThinking, composerHtml, dictation, loadStudyMode, quickPromptsHtml,
    rememberComposer, sendButtonContent, studyModeStorageKey, studyThinkingEffort,
    studyThinkingStorageKey
  };
};
