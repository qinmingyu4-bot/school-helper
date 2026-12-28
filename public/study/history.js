"use strict";

window.StudyBridgeModules.studyHistory = function ({
  $, activeStudyReply, activeStudyTask, api, chatSpaces, courseChats, features, isGeneralChat, loadPage,
  mobileNavigation, root, runtime, state, studyDrafts, studyReplies, studyReplyKey, studyTasks, ui
}) {
  const studyHistoryCache = new Map();
  const emptyCourseChatLoads = new Map();
  async function deleteStudyMaterial(documentId) {
    const { activeCourseId: courseId, user } = state;
    if (!user || state.page !== "study" || isGeneralChat()) return;
    const materials = features.studyMaterials.courseMaterials();
    const index = materials.findIndex(doc => doc.id === documentId);
    if (index < 0) return;
    const deleted = await features.studyMaterials.studyCourseDialog({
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
      for (const [key, saved] of studyHistoryCache) {
        const [owner, course] = JSON.parse(key);
        if (owner === user.id && course === courseId) saved.docs = saved.docs.filter(doc => doc.id !== documentId);
      }
    }
    if (state.page !== "study" || state.activeCourseId !== courseId) return;
    if (deleted?.ok) {
      state.docs = state.docs.filter(doc => doc.id !== documentId);
      features.studyMaterials.updateStudyMaterials();
      void root.querySelector(".chat-file-library")?.refreshFiles?.();
    }
    const dialog = $("courseMaterials");
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!deleted?.ok) return;
    const buttons = dialog.querySelectorAll('[data-action="delete-study-material"]');
    (buttons[Math.min(index, buttons.length - 1)] || dialog.querySelector('[data-action="close-course-materials"]'))?.focus({ preventScroll: true });
  }

  let olderStudy = {};
  function olderStudyControl() {
    if (!olderStudy.before || state.studyHistoryKey !== studyReplyKey() || state.studyHistoryError) return "";
    return `<p class="course-chat-status"><button type="button" data-action="study-older" ${olderStudy.loading || state.studyHistoryLoading ? "disabled" : ""}>${courseChats.olderLabel(olderStudy, ui.getLanguage() === "en")}</button></p>`;
  }
  async function loadOlderStudy(button) {
    const page = olderStudy;
    if (!page.before || page.loading || state.studyHistoryLoading || state.studyHistoryKey !== studyReplyKey()) return;
    const context = { userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId };
    // Reselecting the visible thread changes studySelection without leaving the page.
    const generation = runtime.pageLoadGeneration, key = studyReplyKey();
    const applies = () => state.page === "study" && state.mode === "student" &&
      generation === runtime.pageLoadGeneration && state.user?.id === context.userId &&
      page === olderStudy && key === studyReplyKey() && state.studyHistoryKey === key;
    page.loading = button.disabled = true;
    button.textContent = courseChats.olderLabel(page, ui.getLanguage() === "en");
    try {
      const data = await studyRead(courseChats.olderUrl(context.courseId, context.conversationId, page.before));
      if (!applies()) return;
      const merged = courseChats.prependHistory(state.messages, data, page.before, context);
      if (!merged) throw Error("History changed");
      const chat = root.querySelector(".study-workspace .chat-area");
      if (!chat) return;
      const offset = chat.scrollHeight - chat.scrollTop;
      state.messages = studyTasks ? studyTasks.mergeMessages(merged.messages) : merged.messages;
      olderStudy = { before: merged.before };
      rememberStudyHistory();
      features.coreRender.render();
      runtime.cancelStudyFontWait?.();
      const updated = root.querySelector(".study-workspace .chat-area");
      if (updated) updated.scrollTop = updated.scrollHeight - offset;
    } catch {
      if (applies()) page.failed = true;
    } finally {
      page.loading = false;
      const retry = applies() && root.querySelector('[data-action="study-older"]');
      if (retry) {
        retry.disabled = false;
        retry.textContent = courseChats.olderLabel(page, ui.getLanguage() === "en");
      }
    }
  }
  function rememberStudyHistory() {
    const key = studyReplyKey();
    if (state.studyHistoryKey !== key) return;
    studyHistoryCache.delete(key);
    studyHistoryCache.set(key, { messages: [...state.messages], docs: [...state.docs], before: olderStudy.before });
    if (studyHistoryCache.size > 20) studyHistoryCache.delete(studyHistoryCache.keys().next().value);
  }
  // A switch may have cached these same two objects. Never match by text:
  // an identical question may already have been saved by the server.
  function discardUnsentStudyRows(reply) {
    if (state.user?.id !== reply.userId) return;
    const keep = row => row !== reply.user && row !== reply.assistant;
    const saved = studyHistoryCache.get(reply.key);
    if (saved) saved.messages = saved.messages.filter(keep);
    if (studyReplyKey() === reply.key) state.messages = state.messages.filter(keep);
  }

  function restoreStudyHistory() {
    const key = studyReplyKey(), saved = studyHistoryCache.get(key);
    state.messages = saved ? [...saved.messages] : [];
    state.docs = saved ? [...saved.docs] : [];
    olderStudy = { before: saved?.before };
    state.studyHistoryKey = saved ? key : "";
    state.studyHistoryError = "";
    state.studyDocsError = false; state.studyDocsLoading = !isGeneralChat();
  }
  function createEmptyCourseChat(courseId) {
    const key = studyReplyKey(state.user.id, courseId, "default");
    if (!emptyCourseChatLoads.has(key)) {
      const request = api(`/api/courses/${courseId}/conversations`, { method: "POST", body: { title: "默认对话" } })
        .finally(() => emptyCourseChatLoads.delete(key));
      emptyCourseChatLoads.set(key, request);
    }
    return emptyCourseChatLoads.get(key);
  }

  // A write may finish after navigation. Its result belongs to its original
  // account and chat, while navigation and focus belong to the latest visit.
  let studySelection = 0;
  function currentStudyVisit() {
    // A directory can resolve an empty selection without any new user navigation.
    const userId = state.user?.id, selection = studySelection, generation = runtime.pageLoadGeneration;
    const key = state.activeConversationId === "" ? null : studyReplyKey();
    return () => state.page === "study" && state.mode === "student" && generation === runtime.pageLoadGeneration
      && state.user?.id === userId && selection === studySelection && (key === null || key === studyReplyKey());
  }

  let conversationReadSequence = 0;
  const appliedConversationReads = new Map();
  async function refreshCourseConversations(courseId, isCurrent = () => true) {
    const userId = state.user.id;
    const read = ++conversationReadSequence;
    const data = await studyRead(`/api/courses/${courseId}/conversations`);
    if (!Array.isArray(data.conversations)) throw new Error(ui.text("对话列表暂时无法加载。"));
    if (state.user?.id !== userId || !isCurrent()) return data.conversations;
    // A background reply can finish its directory refresh after a newer navigation.
    if (read < (appliedConversationReads.get(courseId) || 0)) return state.courseConversations[courseId];
    appliedConversationReads.set(courseId, read);
    state.courseConversations[courseId] = data.conversations;
    return data.conversations;
  }

  const courseFolderLoads = new Map();
  async function toggleCourseFolder(courseId, retry = false) {
    const open = retry || !state.expandedCourses[courseId];
    state.expandedCourses[courseId] = open;
    delete state.courseConversationErrors[courseId];
    if (!open) { courseFolderLoads.delete(courseId); features.studyDirectory.updateCourseFolder(courseId); return; }
    const request = {}, userId = state.user?.id, generation = runtime.pageLoadGeneration;
    courseFolderLoads.set(courseId, request);
    features.studyDirectory.updateCourseFolder(courseId);
    const current = () => state.user?.id === userId && generation === runtime.pageLoadGeneration
      && state.page === 'study' && state.expandedCourses[courseId]
      && courseFolderLoads.get(courseId) === request && state.courses.some(course => course.id === courseId);
    try {
      await refreshCourseConversations(courseId, current);
    } catch {
      if (current()) state.courseConversationErrors[courseId] = true;
    } finally {
      const refresh = current();
      if (courseFolderLoads.get(courseId) === request) courseFolderLoads.delete(courseId);
      if (refresh) features.studyDirectory.updateCourseFolder(courseId);
    }
  }

  async function addStudyCourse({ fromNotes = false } = {}) {
    const userId = state.user?.id;
    const generation = runtime.pageLoadGeneration;
    const data = await features.studyMaterials.studyCourseDialog({
      title: ui.text("新增课程"), description: ui.text("创建课程后，就可以添加资料并开始对话。"),
      submitLabel: ui.text("创建课程"), askName: true,
      submit: name => {
        if (!userId || state.user?.id !== userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
        return api("/api/courses", { method: "POST", body: { name, term: "Current term" } });
      }
    });
    if (!data || state.user?.id !== userId) return;
    if (fromNotes) {
      state.courses = [data.course, ...state.courses.filter(course => course.id !== data.course.id)];
      // Creation shares Study's course store without navigating or replacing the current workspace.
      if (runtime.pageLoadGeneration === generation && state.page === "tools" && state.tool === "notes") return data.course;
      return;
    }
    if (runtime.pageLoadGeneration === generation) await selectConversation(data.course.id, "default");
  }

  function savedStudyConversation(courseId) {
    try { return localStorage.getItem(`studybridge.conversation.${state.user.id}.${courseId}`) || "default"; }
    catch { return "default"; }
  }

  function rememberStudyConversation() {
    const { user, activeCourseId, activeConversationId } = state;
    if (!user || !activeCourseId || !activeConversationId) return;
    try {
      const key = `studybridge.conversation.${user.id}.${activeCourseId}`;
      if (localStorage.getItem(key) !== activeConversationId) localStorage.setItem(key, activeConversationId);
    } catch { /* Storage may be disabled. */ }
  }

  async function selectCourse(courseId) {
    await selectConversation(courseId, state.activeCourseId === courseId ? state.activeConversationId : savedStudyConversation(courseId));
  }

  function switchStudyChat(courseId, conversationId) {
    if (state.activeCourseId) {
      rememberStudyHistory();
      const key = studyReplyKey(), input = $("chatInput"), saved = studyDrafts.get(key);
      const text = input?.dataset?.draftKey === key ? input.value : saved?.text ?? "";
      studyDrafts.set(key, { ...saved, text, files: [...state.uploadFiles] });
    }
    restoreStudyChat(courseId, conversationId);
  }

  function restoreStudyChat(courseId, conversationId) {
    state.activeCourseId = courseId;
    state.activeConversationId = conversationId;
    state.conversationCourseId = courseId;
    restoreStudyHistory();
    state.uploadFiles = [...(studyDrafts.get(studyReplyKey())?.files || [])];
    state.renamingConversation = null;
  }

  async function selectConversation(courseId, conversationId) {
    studySelection++;
    conversationId ||= "default";
    // Selecting the visible chat is navigation within the same workspace, not a reload.
    // Keep its history, draft and any in-flight load/reply intact.
    if (state.page === "study" && state.activeCourseId === courseId && state.activeConversationId === conversationId
      && !state.studyHistoryError && (state.studyHistoryKey === studyReplyKey() || state.messages.length || state.busy)) {
      if (courseId !== chatSpaces.general.id && !state.expandedCourses[courseId]) {
        state.expandedCourses[courseId] = true;
        features.studyDirectory.updateCourseFolder(courseId);
      }
      mobileNavigation.closeStudyPanel();
      return;
    }
    switchStudyChat(courseId, conversationId);
    if (courseId !== chatSpaces.general.id) state.expandedCourses[courseId] = true;
    rememberStudyConversation();
    mobileNavigation.closeStudyPanel();
    await loadPage("study", { reuseStudyCourses: true });
  }

  async function createStudyConversation(courseId) {
    studySelection++;
    const current = currentStudyVisit();
    let data;
    try {
      data = await api(`/api/courses/${courseId}/conversations`, { method: "POST", body: { title: "新对话" } });
    } catch (error) {
      if (current()) throw error;
      return;
    }
    if (!current()) return;
    const id = data.conversation.id;
    const loading = selectConversation(courseId, id);
    const selected = currentStudyVisit();
    await loading;
    if (selected() && state.activeConversationId === id) $("chatInput")?.focus();
  }

  function removeSavedCourse(courseId, archive) {
    state.courses = state.courses.filter(course => course.id !== courseId);
    courseFolderLoads.delete(courseId);
    appliedConversationReads.set(courseId, ++conversationReadSequence);
    delete state.expandedCourses[courseId];
    delete state.courseConversationErrors[courseId];
    if (archive) return;
    if (state.activeCourseId === courseId) state.activeCourseId = "";
    delete state.courseConversations[courseId];
    studyDrafts.clear(courseId);
    for (const key of studyHistoryCache.keys()) {
      const [owner, course] = JSON.parse(key);
      if (owner === state.user.id && course === courseId) studyHistoryCache.delete(key);
    }
  }

  async function removeSavedConversation(userId, courseId, conversationId) {
    if (state.user?.id !== userId) return;
    const key = studyReplyKey(userId, courseId, conversationId);
    studyReplies.delete(key);
    studyDrafts.delete(key);
    studyHistoryCache.delete(key);
    if (state.renamingConversation?.courseId === courseId && state.renamingConversation.id === conversationId) {
      state.renamingConversation = null;
    }
    // A directory request started before this deletion must not restore the removed row.
    appliedConversationReads.set(courseId, ++conversationReadSequence);
    state.courseConversations[courseId] = (state.courseConversations[courseId] || []).filter(chat => chat.id !== conversationId);
    try {
      const saved = `studybridge.conversation.${userId}.${courseId}`;
      if (localStorage.getItem(saved) === conversationId) localStorage.removeItem(saved);
      localStorage.removeItem(`studybridge.studyMode.${userId}.${courseId}${conversationId === "default" ? "" : `.${conversationId}`}`);
    } catch { /* Storage may be disabled. */ }
    if (studyReplyKey() === key) {
      // No valid destination until the directory returns. Do not save the deleted
      // history again, prefetch its messages, or let a failed read enable sending.
      restoreStudyChat(courseId, "");
      if (state.page === "study" && state.mode === "student") await loadPage("study", { reuseStudyCourses: true });
    } else if (state.page === "study" && state.mode === "student") {
      features.studyDirectory.updateStudyCourseDirectory(courseId);
    }
  }

  let materialRead = 0;
  async function loadStudyMaterials(courseId, isCurrent) {
    // A post-save refresh must win even when the older request finishes first.
    const read = ++materialRead;
    const current = () => read === materialRead && isCurrent() && state.activeCourseId === courseId;
    const docsAtStart = state.docs;
    state.studyDocsLoading = true; state.studyDocsError = false;
    features.studyMaterials.updateStudyMaterials();
    try {
      const data = await api(`/api/courses/${encodeURIComponent(courseId)}/documents?summary=1`);
      if (!current()) return;
      if (!Array.isArray(data.documents)) throw new Error("Invalid course materials");
      if (state.docs !== docsAtStart) return;
      state.docs = data.documents;
      rememberStudyHistory();
    } catch {
      if (current()) state.studyDocsError = true;
    } finally {
      if (current()) {
        state.studyDocsLoading = false;
        features.studyMaterials.updateStudyMaterials();
      }
    }
  }

  function studyRead(path) {
    return features.coreBoot.apiWithTimeout(path, { cache: "no-store" }, 8000);
  }

  let studyStatusNotice = null;

  function releaseStudyView() {
    if (studyStatusNotice !== null) window.clearTimeout(studyStatusNotice);
    studyStatusNotice = null;
    runtime.cancelStudyFontWait?.();
  }

  function studySendBlocked() {
    return Boolean(state.activeConversationId === "" || state.busy || state.studyHistoryLoading || state.studyHistoryError || state.studyStatus || studyTasks?.retrying?.());
  }

  // Sending a new question is blocked while the current answer can still be stopped.
  function studySubmissionBlocked() {
    return Boolean(studySendBlocked() || activeStudyReply() || activeStudyTask());
  }

  // A retry only reads the current job list. It never replays a prompt or an AI action.
  async function confirmStudyStatus(prefetched, atRead) {
    const generation = runtime.pageLoadGeneration, key = studyReplyKey();
    const current = () => generation === runtime.pageLoadGeneration && state.page === "study"
      && state.mode === "student" && state.user && studyReplyKey() === key;
    const context = { userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId };
    const retry = !prefetched;
    state.studyStatus = retry ? "checking" : "pending";
    if (retry) features.coreRender.render();
    const notice = retry ? null : window.setTimeout(() => {
      if (!current() || state.studyStatus !== "pending") return;
      state.studyStatus = "checking";
      features.coreRender.render();
    }, 1200);
    studyStatusNotice = notice;
    try {
      const confirmed = await studyTasks.load(context, prefetched, current, atRead);
      if (!current()) return;
      if (confirmed) state.messages = studyTasks.mergeMessages(state.messages);
      state.studyStatus = confirmed ? "" : "retry";
    } catch {
      if (current()) state.studyStatus = "retry";
    } finally {
      if (notice !== null && studyStatusNotice === notice) {
        window.clearTimeout(notice);
        studyStatusNotice = null;
      }
      if (retry && current()) features.coreRender.render();
    }
  }

  async function retryStudyStatus() {
    if (!studyTasks || !state.user || state.mode !== "student" || state.page !== "study" ||
        state.busy || state.studyHistoryError || state.studyStatus !== "retry" || state.studyHistoryKey !== studyReplyKey()) return;
    await confirmStudyStatus();
  }

  function prefetchStudyChat(courseId, conversationId) {
    const suffix = `?conversationId=${encodeURIComponent(conversationId)}`;
    // Settle speculative reads immediately: a deleted saved ID may be replaced
    // by the directory response, and its failure must never become unhandled.
    const read = path => studyRead(path).then(data => ({ data }), error => ({ error }));
    return {
      courseId, conversationId,
      // A receipt may leave the pending map while we wait for the directory.
      replyAtLoad: activeStudyReply(),
      taskRevision: studyTasks?.revision?.(),
      history: read(`/api/courses/${courseId}/messages${suffix}`),
      tasks: studyTasks ? studyRead(`/api/courses/${courseId}/study-jobs${suffix}`).catch(error => ({ error })) : null
    };
  }

  async function resolveStudyConversation(courseId, isCurrent) {
    let chats = await refreshCourseConversations(courseId, isCurrent);
    if (!isCurrent() || state.activeCourseId !== courseId) return;
    if (!chats.length) {
      if (state.activeConversationId === "") {
        restoreStudyChat(chatSpaces.general.id, "default");
        return;
      }
      const data = await createEmptyCourseChat(courseId);
      if (!isCurrent() || state.activeCourseId !== courseId) return;
      chats = [data.conversation];
      state.courseConversations[courseId] = chats;
    }
    if (!chats.some(chat => chat.id === state.activeConversationId)) restoreStudyChat(courseId, chats[0].id);
    if (state.expandedCourses[courseId] === undefined) state.expandedCourses[courseId] = true;
    features.studyDirectory.updateCourseFolder(courseId);
  }

  async function loadStudyHistory(reads, isCurrent) {
    const { courseId, conversationId } = reads;
    const historyResult = await reads.history;
    if (!isCurrent() || courseId !== state.activeCourseId || conversationId !== state.activeConversationId) return;
    if (historyResult.error) throw historyResult.error;
    const messagesData = historyResult.data;
    const context = { userId: state.user.id, courseId, conversationId };
    if (!Array.isArray(messagesData?.messages) || !messagesData.messages.every(row => courseChats.belongsToChat(row, context))) throw new Error(ui.text("聊天记录暂时无法刷新，已显示的记录会保留。"));
    olderStudy = { before: courseChats.historyCursor?.(messagesData) };
    state.messages = features.studyReplies.mergeStudyReply(messagesData.messages, activeStudyReply() || reads.replyAtLoad);
    state.studyHistoryKey = studyReplyKey();
    state.studyHistoryLoading = false;
    rememberStudyHistory();
    features.coreRender.render();
    if (studyTasks) await confirmStudyStatus(reads.tasks, reads.taskRevision);
    else state.studyStatus = "unavailable";
  }

  async function loadStudy(isCurrent = () => true, reuseCourses = false, preview = null) {
    if (!reuseCourses || !state.courses.some(course => course.id === state.activeCourseId)) {
      const coursesData = await studyRead("/api/courses");
      if (!isCurrent()) return;
      if (!Array.isArray(coursesData?.courses)) throw new Error(ui.text("课程列表暂时无法加载。"));
      state.courses = coursesData.courses;
    }
    if (!isGeneralChat() && !courseChats.visibleCourses(state.courses).some(course => course.id === state.activeCourseId)) {
      switchStudyChat(chatSpaces.general.id, "default");
    }
    if (state.conversationCourseId !== state.activeCourseId) {
      state.activeConversationId = savedStudyConversation(state.activeCourseId);
      state.conversationCourseId = state.activeCourseId;
    }
    if (isGeneralChat()) state.activeConversationId = "default";
    // An empty selection marks a confirmed deletion. Only prefetch for a known ID.
    const prefetched = state.activeConversationId && prefetchStudyChat(state.activeCourseId, state.activeConversationId);
    if (!isGeneralChat()) {
      await resolveStudyConversation(state.activeCourseId, isCurrent);
      if (!isCurrent()) return;
    }
    // Persist the resolved chat, including fallback from a deleted/stale saved ID.
    rememberStudyConversation();
    if (state.studyHistoryKey !== studyReplyKey()) restoreStudyHistory();
    features.studyComposer.loadStudyMode();
    if (state.activeCourseId) {
      const courseId = state.activeCourseId;
      const conversationId = state.activeConversationId;
      // Materials and calendar must never gate chat history or replace the composer.
      if (!isGeneralChat()) void loadStudyMaterials(courseId, isCurrent);
      void features.scheduleCalendar.loadScheduleItems({ refreshCourses: false, isCurrent, preview, study: true }).then(() => {
        if (isCurrent()) features.studyMaterials.updateStudySchedule();
      }).catch(() => {});
      const reads = prefetched?.courseId === courseId && prefetched.conversationId === conversationId
        ? prefetched : prefetchStudyChat(courseId, conversationId);
      await loadStudyHistory(reads, isCurrent);
    } else {
      state.docs = [];
      state.messages = [];
    }
  }

  return {
    addStudyCourse, courseFolderLoads, createStudyConversation, currentStudyVisit, deleteStudyMaterial,
    discardUnsentStudyRows, loadOlderStudy, loadStudy, loadStudyMaterials, olderStudyControl,
    refreshCourseConversations, releaseStudyView, removeSavedConversation, removeSavedCourse,
    retryStudyStatus, selectConversation, selectCourse, studyHistoryCache, studyRead, studySendBlocked,
    studySubmissionBlocked, switchStudyChat, toggleCourseFolder
  };
};
