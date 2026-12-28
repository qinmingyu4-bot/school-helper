(function (scope) {
  "use strict";
  const saving = new WeakSet();

  function capture(state, input) {
    const editor = state.renamingConversation;
    if (editor && input?.dataset.course === editor.courseId && input.dataset.conversation === editor.id) {
      editor.title = input.value;
    }
  }

  function begin(state, button, render, input) {
    state.renamingConversation = { courseId: button.dataset.id, id: button.dataset.conversation };
    render();
    const field = input();
    field?.focus();
    field?.select();
  }

  async function save(state, button, { api, input, title, current, refresh, render }) {
    const editor = state.renamingConversation;
    const { id: courseId, conversation: id } = button.dataset;
    if (!editor || editor.courseId !== courseId || editor.id !== id || saving.has(editor)) return;
    const submitted = input()?.value;
    const body = { title: title(submitted) };
    saving.add(editor);
    try {
      await api(`/api/courses/${courseId}/conversations/${id}`, { method: "PATCH", body });
      // The server changes ordering and may also have received background replies.
      if (current()) await refresh(courseId, current);
    } catch (error) {
      if (current() && state.renamingConversation === editor) throw error;
      return;
    } finally {
      saving.delete(editor);
    }
    if (!current() || state.renamingConversation !== editor) return;
    const field = input();
    if (field && field.value !== submitted) {
      editor.title = field.value;
      return;
    }
    state.renamingConversation = null;
    render();
  }

  const editor = { begin, capture, save };
  if (typeof module === "object" && module.exports) module.exports = editor;
  else scope.StudyBridgeConversationEditor = editor;
})(typeof globalThis !== "undefined" ? globalThis : this);
