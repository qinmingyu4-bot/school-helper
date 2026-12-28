(function (scope, create) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = create;
  else scope.StudyBridgeCourseActions = create;
})(globalThis, function createCourseActions(deps) {
  "use strict";
  const { state, ui } = deps;
  const pending = new Set();
  const saveKey = () => JSON.stringify([state.user?.id, state.activeCourseId]);
  const saving = () => pending.has(saveKey());

  function requireOwner(owner) {
    if (!owner || state.user?.id !== owner) throw new Error(ui.text("登录状态已变更，请重新登录。"));
  }

  async function deleteConversation(button) {
    const courseId = button.dataset.id, conversationId = button.dataset.conversation;
    const title = state.courseConversations[courseId]?.find(chat => chat.id === conversationId)?.title || ui.text("此对话");
    const userId = state.user.id, key = deps.studyReplyKey(userId, courseId, conversationId);
    const deleted = await deps.studyCourseDialog({
      title: ui.text("删除对话"),
      description: ui.message`删除“${title}”会移除其中的消息和附件。课程资料和其他对话会保留。`,
      submitLabel: ui.text("删除对话"),
      submit: () => {
        requireOwner(userId);
        deps.studyReplies.get(key)?.controller.abort();
        return deps.api(`/api/courses/${courseId}/conversations/${conversationId}`, { method: "DELETE" });
      }
    });
    if (deleted?.ok) await deps.removeSavedConversation(userId, courseId, conversationId);
  }

  async function removeCourse(courseId, archive) {
    const course = state.courses.find(row => row.id === courseId);
    if (!course) return;
    const name = course.name || ui.text("这门课程"), userId = state.user.id;
    const current = deps.currentStudyVisit();
    const title = archive ? ui.text("存档课程") : ui.text("删除课程");
    const result = await deps.studyCourseDialog({
      title, submitLabel: title, destructive: !archive,
      description: archive
        ? ui.message`将“${name}”收入历史课程。资料和对话会保存在账号里，可在「设置 → 账号与资料 → 历史课程」查看或恢复。`
        : ui.message`删除“${name}”会一并移除这门课程的资料、对话和日程安排。此操作无法撤销。`,
      submit: () => {
        requireOwner(userId);
        if (archive) return deps.api(`/api/courses/${courseId}/archive`, { method: "PUT", body: { archived: true } });
        for (const reply of deps.studyReplies.values()) {
          if (reply.userId === userId && reply.courseId === courseId) reply.controller.abort();
        }
        return deps.api(`/api/courses/${courseId}`, { method: "DELETE" });
      }
    });
    if (!result || state.user?.id !== userId) return;
    // The mutation belongs to the original account. Never bring a later visit back to Study.
    const refresh = current();
    deps.removeSavedCourse(courseId, archive);
    if (!refresh) return;
    if (archive) deps.setToast(ui.text("课程已存档，可在设置的账号页面查看。"));
    await deps.loadPage("study");
  }

  async function refreshMaterials(courseId, current) {
    await deps.loadStudyMaterials(courseId, current);
    if (!current()) return;
    void deps.root.querySelector(".chat-file-library")?.refreshFiles?.();
    await deps.learningLoop.refresh();
    if (current()) deps.learningLoop.offer("upload");
  }

  async function saveNote() {
    if (!state.user || state.page !== "study" || saving()) return;
    const courseId = state.activeCourseId;
    if (!courseId || deps.isGeneralChat()) throw new Error(ui.text("请先选择或新增课程。"));
    const textField = deps.$("docText"), titleField = deps.$("docTitle");
    const text = textField?.value || "", title = titleField?.value || "";
    if (!text.trim()) throw new Error(ui.text("请先粘贴资料文字，或选择 PDF / Word / PPT / Excel 文件上传。"));
    const key = saveKey(), current = deps.currentStudyVisit();
    pending.add(key);
    try {
      deps.syncCourseUploadControls();
      await deps.api(`/api/courses/${courseId}/documents`, {
        method: "POST", body: { title: title || "Course note", text, type: "Note" }
      });
      if (!current()) return;
      // The dialog can stay open for the next note while this one saves.
      if (textField === deps.$("docText") && titleField === deps.$("docTitle") &&
          textField.value === text && (titleField?.value || "") === title) {
        textField.value = "";
        if (titleField) titleField.value = "";
      }
      await refreshMaterials(courseId, current);
    } catch (error) {
      if (current()) throw error;
    } finally {
      pending.delete(key);
      deps.syncCourseUploadControls();
    }
  }

  function openMaterial(button) {
    const material = deps.courseMaterials().find(doc => doc.id === button.dataset.id);
    if (!material || state.page !== "study" || deps.isGeneralChat()) return;
    const course = `/api/courses/${encodeURIComponent(state.activeCourseId)}`, id = encodeURIComponent(material.id);
    window.StudyBridgeStudySource.open({
      href: `${course}/documents/${id}`, trigger: button, api: deps.api,
      currentKey: () => state.user && state.page === "study" ? deps.studyReplyKey() : null,
      material, pdfHref: `${course}/note-source/${id}`
    });
  }

  const actions = {
    "add-course": () => deps.addStudyCourse(),
    "open-study-material": openMaterial,
    "delete-study-material": button => deps.deleteStudyMaterial(button.dataset.id),
    "retry-study-materials": () => deps.loadStudyMaterials(state.activeCourseId, deps.currentStudyVisit()),
    "save-doc": saveNote,
    "archive-course": button => removeCourse(button.dataset.id, true),
    "delete-course": button => removeCourse(button.dataset.id, false),
    "delete-conversation": deleteConversation
  };
  return { actions, saving, refreshMaterials };
});
