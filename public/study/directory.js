"use strict";

window.StudyBridgeModules.studyDirectory = function ({
  conversationEditor, courseChats, esc, features, isGeneralChat, root, state, studyReplyKey, ui
}) {
  function courseFolderHtml(course) {
    const open = Boolean(state.expandedCourses[course.id]);
    const rows = state.courseConversations[course.id] ?? [{ id: "default", title: ui.text("默认对话") }];
    const failed = state.courseConversationErrors[course.id];
    const pending = features.studyHistory.courseFolderLoads.has(course.id);
    const courseKey = encodeURIComponent(course.id);
    const courseActionsId = "course-actions:" + courseKey;
    return ui.html`<section class="course-folder" data-current-course="${state.activeCourseId === course.id}" aria-label="${esc(course.name)} 的对话">
      <div class="course-folder-heading">
        <button class="directory-disclosure" data-action="toggle-course" data-id="${esc(course.id)}" aria-expanded="${open}" aria-label="${open ? ui.text("收起") : ui.text("展开")}${esc(course.name)}"><i aria-hidden="true"></i></button>
        <button class="course-folder-name" data-action="select-course" data-id="${esc(course.id)}"><b>${esc(course.name)}</b>${course.term && course.term !== "Current term" ? `<small>${esc(course.term)}</small>` : ""}</button>
        <button class="directory-add-chat" data-action="new-conversation" data-id="${esc(course.id)}" aria-label="在 ${esc(course.name)} 下新增对话" title="新增对话">＋</button>
        ${directoryMoreButton(courseActionsId, course.name)}
      </div>
      <div class="directory-actions" id="${esc(courseActionsId)}" hidden>
        <button data-action="archive-course" data-id="${esc(course.id)}">存档课程</button>
        <button data-action="delete-course" data-id="${esc(course.id)}">删除课程</button>
      </div>
      ${open ? `<div class="course-chat-list">${failed ? `<div class="course-chat-status" role="status">${esc(ui.text("对话列表暂时无法加载。"))}<button type="button" data-action="retry-course" data-id="${esc(course.id)}">${ui.text("重试刷新")}</button></div>` : !rows.length ? `<p class="course-chat-status" role="status">${esc(ui.text(pending ? "正在加载对话…" : "暂无对话，点击＋新建。"))}</p>` : ""}${rows.map((chat) => {
        const chatActionsId = "chat-actions:" + courseKey + ":" + encodeURIComponent(chat.id);
        const renaming = state.renamingConversation?.courseId === course.id && state.renamingConversation.id === chat.id;
        return renaming ? ui.html`<div class="course-chat-rename"><input id="conversationRename" data-course="${esc(course.id)}" data-conversation="${esc(chat.id)}" aria-label="对话标题" maxlength="120" value="${esc(state.renamingConversation.title ?? chat.title)}"><div><button data-action="save-conversation-name" data-id="${esc(course.id)}" data-conversation="${esc(chat.id)}">保存标题</button><button data-action="cancel-conversation-name">取消</button></div></div>`
          : ui.html`<div class="directory-chat-entry"><div class="course-chat-row ${state.activeCourseId === course.id && state.activeConversationId === chat.id ? "active" : ""}"><button class="course-chat-title" data-action="select-conversation" data-id="${esc(course.id)}" data-conversation="${esc(chat.id)}" title="${esc(chat.title)}" ${state.activeCourseId === course.id && state.activeConversationId === chat.id ? 'aria-current="page"' : ""}>${esc(chat.title)}</button>${directoryMoreButton(chatActionsId, chat.title)}</div>
            <div class="directory-actions" id="${esc(chatActionsId)}" hidden>
              <button data-action="rename-conversation" data-id="${esc(course.id)}" data-conversation="${esc(chat.id)}">重命名</button>
              <button data-action="delete-conversation" data-id="${esc(course.id)}" data-conversation="${esc(chat.id)}">删除对话</button>
            </div></div>`;
      }).join("")}</div>` : ""}</section>`;
  }

  function directoryMoreButton(id, name) {
    const label = esc(ui.text("更多") + " · " + name);
    return `<button type="button" class="directory-more" data-action="directory-more" aria-label="${label}" title="${label}" aria-expanded="false" aria-controls="${esc(id)}"><svg aria-hidden="true" viewBox="0 0 20 16"><circle cx="4" cy="8" r="1.5"/><circle cx="10" cy="8" r="1.5"/><circle cx="16" cy="8" r="1.5"/></svg></button>`;
  }

  function courseHistoryPicker(courseId) {
    const chats = state.courseConversations[courseId] || [];
    const currentId = state.activeConversationId;
    return ui.html`<select class="course-history-picker" data-course-history="${esc(courseId)}" aria-label="历史对话" ${chats.some(chat => chat.id !== currentId) ? "" : "disabled"}>
      <option value="" selected disabled>历史对话</option>
      ${chats.map(chat => {
        const title = !chat.titleEdited && !chat.autoTitled ? ui.text(chat.title) : chat.title;
        return `<option value="${esc(chat.id)}" ${chat.id === currentId ? "disabled" : ""}>${esc(title)}</option>`;
      }).join("")}
    </select>`;
  }

  // Patch only the folder: a late list refresh must not replace the active composer.
  function updateCourseFolder(courseId) {
    const course = state.courses.find(item => item.id === courseId);
    const toggle = [...root.querySelectorAll('[data-action="toggle-course"]')].find(button => button.dataset.id === courseId);
    const folder = toggle?.closest('.course-folder');
    if (!course || !folder) return;
    const focused = document.activeElement;
    const restoreToggle = focused === toggle || focused?.dataset.action === 'retry-course' && folder.contains(focused);
    const rename = folder.querySelector('#conversationRename');
    conversationEditor.capture(state, rename);
    // Preserve an in-progress rename and its caret when a background refresh returns.
    if (rename && focused === rename && state.expandedCourses[courseId]) return;
    const template = document.createElement('template');
    template.innerHTML = courseFolderHtml(course);
    const next = template.content.firstElementChild;
    folder.replaceWith(next);
    if (restoreToggle) next.querySelector('[data-action="toggle-course"]').focus({preventScroll:true});
  }

  // A course reply can auto-name a chat. Refresh its directory, not the live composer.
  function updateStudyCourseDirectory(courseId) {
    if (state.page !== "study" || state.mode !== "student") return;
    updateCourseFolder(courseId);
    if (state.activeCourseId !== courseId) return;
    const heading = root.querySelector(".course-chat-heading h1");
    if (heading) {
      const title = features.studyWorkspace.studyChatTitle(state.courses.find(course => course.id === courseId)?.name);
      if (heading.textContent !== title) heading.textContent = heading.title = title;
    }
    const picker = root.querySelector("[data-course-history]");
    if (picker?.dataset.courseHistory === courseId) picker.outerHTML = courseHistoryPicker(courseId);
  }

  function studyHistoryPending() {
    return state.studyHistoryLoading && state.studyHistoryKey !== studyReplyKey();
  }

  function onboardingHtml() {
    if (state.messages.length || state.page !== "study" || studyHistoryPending() || state.studyHistoryError) return "";
    const hasCourse = !isGeneralChat() && state.courses.some((c) => c.id === state.activeCourseId);
    const hasDocs = hasCourse && features.studyMaterials.courseMaterials().some(doc => !doc.blankNote);
    const firstCourse = courseChats.visibleCourses(state.courses)[0];
    const courseAction = firstCourse
      ? ui.html`<button type="button" data-action="select-course" data-id="${esc(firstCourse.id)}">选择课程</button>`
      : ui.html`<button type="button" data-action="add-course">新增</button>`;
    const tasks = [
      { label: "建立课程", done: hasCourse, action: courseAction },
      { label: "上传一份讲义或课程大纲", done: hasDocs, action: ui.html`<button type="button" data-action="onboard-material">课程与资料</button>` },
      { label: "开始一个问题或练习", done: false, action: ui.html`<button type="button" data-action="learning-open">学习清单 · 练习</button>` }
    ];
    const completed = tasks.filter((task) => task.done).length;
    const progress = ui.message`已完成 ${completed}/${tasks.length} 项`;
    return `
      <details class="study-start">
        <summary>
          <span class="study-start-title">${esc(ui.text("学习入门"))}</span>
          <span class="study-start-progress">
            <progress value="${completed}" max="${tasks.length}" aria-hidden="true"></progress>
            ${esc(progress)}
          </span>
          <svg class="study-start-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ol role="list">
          ${tasks.map(({ label, done, action }, index) => `
            <li${done ? ' class="is-complete"' : index === completed ? ' aria-current="step"' : ""}>
              ${done ? `<svg class="study-start-mark" role="img" aria-label="${esc(ui.text("已完成"))}" viewBox="0 0 24 24"><path d="m7 12 3 3 7-7"/></svg>` :
                `<span class="study-start-mark" aria-hidden="true">${index + 1}</span>`}
              <span class="study-start-label">${esc(ui.text(label))}</span>
              ${index === completed ? action : ""}
            </li>
          `).join("")}
        </ol>
      </details>
    `;
  }

  return {
    courseFolderHtml, courseHistoryPicker, onboardingHtml, studyHistoryPending, updateCourseFolder,
    updateStudyCourseDirectory
  };
};
