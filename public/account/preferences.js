"use strict";

window.StudyBridgeModules.accountPreferences = function ({
  $, api, appearanceController, esc, learningStyle, root, runtime, state, ui
}) {
  function prefBox(key, label) {
    const checked = getLearningStyleEditor().saver.snapshot().draft[key] ? "checked" : "";
    return `<label class="check"><input id="${key}" type="checkbox" ${checked}>${esc(label)}</label>`;
  }

  function getLearningStyleEditor() {
    if (!runtime.learningStyleEditor || runtime.learningStyleEditor.userId !== state.user.id) {
      runtime.learningStyleEditor?.saver.dispose();
      clearTimeout(runtime.learningStyleTimer);
      const userId = state.user.id;
      const saver = learningStyle.createSaver({ initial: state.user.preferences,
        save: async (preferences) => {
          if (state.user?.id !== userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
          const data = await api("/api/me/preferences?view=workspace", { method: "PUT", body: preferences });
          if (state.user?.id === userId) state.user = data.user;
          return data.user.preferences;
        },
        onChange: () => {
          if (state.user?.id !== userId) return;
          const badge = root.querySelector("[data-learning-style-status]");
          if (badge) badge.textContent = learningStyleStatus();
          const summary = root.querySelector("[data-learning-style-summary]");
          if (summary) summary.textContent = learningStyle.summary(runtime.learningStyleEditor.saver.snapshot().draft);
          appearanceController.refreshLearning();
        }
      });
      runtime.learningStyleEditor = { userId, saver };
    }
    return runtime.learningStyleEditor;
  }

  function learningStyleStatus() {
    return { saved: ui.text("已保存"), unsaved: ui.text("未保存"), saving: ui.text("保存中…"), error: ui.text("保存失败") }[getLearningStyleEditor().saver.snapshot().status];
  }

  function captureLearningStyle() {
    const editor = getLearningStyleEditor();
    if ($("englishTerms")) editor.saver.setDraft({ englishTerms: $("englishTerms").checked, englishAnswers: $("englishAnswers").checked,
      chineseExplanations: $("chineseExplanations").checked, customInstruction: $("customInstruction").value });
    return editor;
  }

  function scheduleLearningStyleSave() {
    const editor = captureLearningStyle();
    clearTimeout(runtime.learningStyleTimer);
    runtime.learningStyleTimer = setTimeout(() => void editor.saver.flush().catch(() => {}), 400);
  }

  return {
    captureLearningStyle, getLearningStyleEditor, learningStyleStatus, prefBox, scheduleLearningStyleSave
  };
};
