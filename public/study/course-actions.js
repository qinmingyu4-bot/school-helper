"use strict";

window.StudyBridgeModules.studyCourseActions = function ({
  $, api, chatSpaces, courseChats, features, isGeneralChat, learningLoop, loadPage, mobileNavigation,
  onAction, root, runtime, setToast, state, studyDrafts, studyReplies, studyReplyKey, ui
}) {
  onAction("preview-course-notes", async (button) => {
    features.studyWorkspace.openStudyToolPreview(button);
    return;
  });

  onAction("daily-*", async (button) => {
    await features.scheduleDaily.handleDailyAction(button); return;
  });

  onAction("learning-open", async (button) => {
    learningLoop.open(); return;
  });

  onAction("summarize-study-chat", async (button) => {
    await features.studySummary.summarizeStudyChat(); return;
  });

  onAction("open-course-notes", async (button) => {
    const userId = state.user?.id, courseId = button.dataset.id;
    state.tool = "notes";
    localStorage.setItem("studybridge.tool", state.tool);
    await loadPage("tools");
    if (state.user?.id === userId && state.page === "tools" && state.tool === "notes") await window.StudyBridgeCourseNotes.openCourse(courseId);
    return;
  });

  onAction("directory-more", async (button) => {
    const target = document.getElementById(button.getAttribute("aria-controls"));
    const directory = button.closest(".study-course-directory");
    if (!target || !directory?.contains(target)) return;
    const open = target.hidden;
    for (const other of directory.querySelectorAll('.directory-more[aria-expanded="true"]')) {
      other.setAttribute("aria-expanded", "false");
      const actions = document.getElementById(other.getAttribute("aria-controls"));
      if (actions) actions.hidden = true;
    }
    button.setAttribute("aria-expanded", String(open));
    target.hidden = !open;
    return;
  });

  onAction("show-main-menu", async (button) => {
    const sidebar = button.closest(".sidebar");
    state.studyMainMenu = true;
    state.directoryScroll = sidebar.scrollTop;
    sidebar.dataset.studyDirectory = "false";
    sidebar.scrollTop = state.mainMenuScroll || 0;
    sidebar.querySelector('[data-page="study"]')?.focus({ preventScroll: true });
    return;
  });

  onAction("close-course-materials", async (button) => {
    $("courseMaterials")?.close(); return;
  });

  onAction(["show-course-materials", "pick-course-file", "onboard-material"], async (button, action) => {
    const dialog = $("courseMaterials");
    if (!dialog) {
      if (action === "onboard-material") {
        if (mobileNavigation.snapshot().active) root.querySelector('[data-mobile-action="study-panel"]')?.click();
        else root.querySelector('.study-course-directory [data-action="add-course"]')?.focus();
      }
      return;
    }
    if (!dialog.open) dialog.showModal();
    if (action === "pick-course-file") $("docFile")?.click();
    if (action === "onboard-material") $("docText")?.focus();
    return;
  });

  onAction("learning-start", async (button) => {
    const topicId = button.dataset.topic, courseId = button.dataset.course, taskId = button.dataset.doc;
    await features.studyHistory.selectConversation(courseId, "default");
    await learningLoop.startTask(topicId, taskId);
    return;
  });

  onAction("view-chat-image", async (button) => {
    features.studyWorkspace.showChatImage(button.dataset.imageUrl, button.dataset.imageName); return;
  });

  onAction("add-course", async (button) => {
    await features.studyHistory.addStudyCourse();
    return;
  });

  onAction("open-study-material", async (button) => {
    const material = features.studyMaterials.courseMaterials().find(doc => doc.id === button.dataset.id);
    if (!material || state.page !== "study" || isGeneralChat()) return;
    const course = `/api/courses/${encodeURIComponent(state.activeCourseId)}`, id = encodeURIComponent(material.id);
    window.StudyBridgeStudySource.open({
      href: `${course}/documents/${id}`, trigger: button, api,
      currentKey: () => state.user && state.page === "study" ? studyReplyKey() : null,
      material, pdfHref: `${course}/note-source/${id}`
    });
    return;
  });

  onAction("delete-study-material", async (button) => {
    await features.studyMaterials.deleteStudyMaterial(button.dataset.id);
    return;
  });

  onAction("retry-study-materials", async (button) => {
    const userId = state.user.id, generation = runtime.pageLoadGeneration;
    await features.studyMaterials.loadStudyMaterials(state.activeCourseId, () => state.user?.id === userId && runtime.pageLoadGeneration === generation && state.page === "study");
    return;
  });

  onAction("retry-study", async (button) => {
    await loadPage("study"); return;
  });

  onAction("select-course", async (button) => {
    await features.studyHistory.selectCourse(button.dataset.id);
    return;
  });

  onAction(["toggle-course", "retry-course"], async (button, action) => {
    await features.studyHistory.toggleCourseFolder(button.dataset.id, action === "retry-course"); return;
  });

  onAction("new-conversation", async (button) => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const data = await api(`/api/courses/${button.dataset.id}/conversations`, { method: "POST", body: { title: "新对话" } });
      await features.studyHistory.selectConversation(button.dataset.id, data.conversation.id);
      $("chatInput")?.focus();
    } finally { button.disabled = false; }
    return;
  });

  onAction("select-conversation", async (button) => {
    await features.studyHistory.selectConversation(button.dataset.id, button.dataset.conversation); return;
  });

  onAction("rename-conversation", async (button) => {
    state.renamingConversation = { courseId: button.dataset.id, id: button.dataset.conversation };
    features.coreRender.render(); $("conversationRename")?.focus(); $("conversationRename")?.select(); return;
  });

  onAction("cancel-conversation-name", async (button) => {
    state.renamingConversation = null; features.coreRender.render(); return;
  });

  onAction("save-conversation-name", async (button) => {
    const title = courseChats.title($("conversationRename")?.value);
    await api(`/api/courses/${button.dataset.id}/conversations/${button.dataset.conversation}`, { method: "PATCH", body: { title } });
    await features.studyHistory.refreshCourseConversations(button.dataset.id);
    state.renamingConversation = null; features.coreRender.render();
    return;
  });

  onAction("delete-conversation", async (button) => {
    const courseId = button.dataset.id, conversationId = button.dataset.conversation;
    const title = state.courseConversations[courseId]?.find((chat) => chat.id === conversationId)?.title || ui.text("此对话");
    const key = studyReplyKey(state.user.id, courseId, conversationId);
    const deleted = await features.studyDirectory.studyCourseDialog({
      title: ui.text("删除对话"),
      description: ui.message`删除“${title}”会移除其中的消息和附件。课程资料和其他对话会保留。`,
      submitLabel: ui.text("删除对话"),
      submit: () => {
        studyReplies.get(key)?.controller.abort();
        return api(`/api/courses/${courseId}/conversations/${conversationId}`, { method: "DELETE" });
      }
    });
    if (!deleted) return;
    button.disabled = true;
    try {
      studyReplies.delete(key); studyDrafts.delete(key);
      state.renamingConversation = null;
      const chats = await features.studyHistory.refreshCourseConversations(courseId);
      try { localStorage.removeItem(`studybridge.studyMode.${state.user.id}.${courseId}${conversationId === "default" ? "" : `.${conversationId}`}`); localStorage.removeItem(`studybridge.conversation.${state.user.id}.${courseId}`); } catch { /* Storage may be disabled. */ }
      if (state.activeCourseId === courseId && state.activeConversationId === conversationId) {
        await features.studyHistory.selectConversation(chats.length ? courseId : chatSpaces.general.id, chats[0]?.id || "default");
        studyDrafts.delete(key);
      } else features.coreRender.render();
    } finally { button.disabled = false; }
    return;
  });

  onAction("archive-course", async (button) => {
    const courseId = button.dataset.id;
    const course = state.courses.find((item) => item.id === courseId);
    if (!course) return;
    const archived = await features.studyDirectory.studyCourseDialog({
      title: ui.text("存档课程"), destructive: false,
      description: ui.message`将“${course.name}”收入历史课程。资料和对话会保存在账号里，可在「设置 → 账号与资料 → 历史课程」查看或恢复。`,
      submitLabel: ui.text("存档课程"),
      submit: () => api(`/api/courses/${courseId}/archive`, { method: "PUT", body: { archived: true } })
    });
    if (!archived) return;
    delete state.expandedCourses[courseId];
    await loadPage("study");
    setToast(ui.text("课程已存档，可在设置的账号页面查看。"));
    return;
  });

  onAction("delete-course", async (button) => {
    const courseId = button.dataset.id;
    const name = state.courses.find((course) => course.id === courseId)?.name || ui.text("这门课程");
    const deleted = await features.studyDirectory.studyCourseDialog({
      title: ui.text("删除课程"),
      description: ui.message`删除“${name}”会一并移除这门课程的资料、对话和日程安排。此操作无法撤销。`,
      submitLabel: ui.text("删除课程"),
      submit: () => {
        for (const reply of studyReplies.values()) if (reply.userId === state.user.id && reply.courseId === courseId) reply.controller.abort();
        return api(`/api/courses/${courseId}`, { method: "DELETE" });
      }
    });
    if (!deleted) return;
    if (state.activeCourseId === button.dataset.id) state.activeCourseId = "";
    delete state.courseConversations[button.dataset.id]; delete state.expandedCourses[button.dataset.id];
    for (const key of studyDrafts.keys()) if (JSON.parse(key)[1] === button.dataset.id) studyDrafts.delete(key);
    await loadPage("study");
    return;
  });

  onAction("save-doc", async (button) => {
    if (!state.activeCourseId) throw new Error(ui.text("请先选择或新增课程。"));
    const docText = $("docText")?.value || "";
    if (!docText.trim()) throw new Error(ui.text("请先粘贴资料文字，或选择 PDF / Word / PPT / Excel 文件上传。"));
    const courseId = state.activeCourseId;
    await api(`/api/courses/${courseId}/documents`, { method: "POST", body: { title: $("docTitle")?.value || "Course note", text: docText, type: "Note" } });
    if (state.page !== "study" || state.activeCourseId !== courseId) return;
    if ($("docText")) $("docText").value = "";
    if ($("docTitle")) $("docTitle").value = "";
    await loadPage("study");
    await learningLoop.refresh(); learningLoop.offer("upload");
    return;
  });
};
