"use strict";

window.StudyBridgeModules.studyHistory = function ({
  $, activeStudyReply, api, chatSpaces, courseChats, features, isGeneralChat, loadPage, mobileNavigation,
  runtime, state, studyDrafts, studyReplyKey, studyTasks, ui
}) {
  const studyHistoryCache = new Map();
  const emptyCourseChatLoads = new Map();

  function rememberStudyHistory() {
    const key = studyReplyKey();
    if (state.studyHistoryKey !== key) return;
    studyHistoryCache.delete(key);
    studyHistoryCache.set(key, { messages: [...state.messages], docs: [...state.docs] });
    if (studyHistoryCache.size > 20) studyHistoryCache.delete(studyHistoryCache.keys().next().value);
  }
  function restoreStudyHistory() {
    const key = studyReplyKey(), saved = studyHistoryCache.get(key);
    state.messages = saved ? [...saved.messages] : [];
    state.docs = saved ? [...saved.docs] : [];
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

  let conversationReadSequence = 0;
  const appliedConversationReads = new Map();
  async function refreshCourseConversations(courseId, isCurrent = () => true) {
    const userId = state.user.id;
    const read = ++conversationReadSequence;
    const data = await api(`/api/courses/${courseId}/conversations`);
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
    const data = await features.studyDirectory.studyCourseDialog({
      title: ui.text("新增课程"), description: ui.text("创建课程后，就可以添加资料并开始对话。"),
      submitLabel: ui.text("创建课程"), askName: true,
      submit: (name) => api("/api/courses", { method: "POST", body: { name, term: "Current term" } })
    });
    if (!data || state.user?.id !== userId) return;
    if (fromNotes) {
      state.courses = [data.course, ...state.courses.filter(course => course.id !== data.course.id)];
      // Creation shares Study's course store without navigating or replacing the current workspace.
      if (runtime.pageLoadGeneration === generation && state.page === "tools" && state.tool === "notes") return data.course;
      return;
    }
    await selectConversation(data.course.id, "default");
  }

  async function selectCourse(courseId) {
    let conversationId = state.activeCourseId === courseId ? state.activeConversationId : "default";
    if (state.activeCourseId !== courseId) {
      try { conversationId = localStorage.getItem(`studybridge.conversation.${state.user.id}.${courseId}`) || "default"; } catch { /* Storage may be disabled. */ }
    }
    await selectConversation(courseId, conversationId);
  }

  function switchStudyChat(courseId, conversationId) {
    if (state.activeCourseId) {
      rememberStudyHistory();
      studyDrafts.set(studyReplyKey(), { ...studyDrafts.get(studyReplyKey()), text: $("chatInput")?.value ?? studyDrafts.get(studyReplyKey())?.text ?? "", files: [...state.uploadFiles] });
    }
    state.activeCourseId = courseId;
    state.activeConversationId = conversationId;
    state.conversationCourseId = courseId;
    restoreStudyHistory();
    state.uploadFiles = studyDrafts.get(studyReplyKey())?.files || [];
    state.renamingConversation = null;
  }

  async function selectConversation(courseId, conversationId) {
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
    try {
      localStorage.setItem(`studybridge.conversation.${state.user.id}.${courseId}`, state.activeConversationId);
    } catch { /* Storage may be disabled. */ }
    mobileNavigation.closeStudyPanel();
    await loadPage("study", { reuseStudyCourses: true });
  }

  function prefetchStudyChat(courseId, conversationId) {
    const suffix = `?conversationId=${encodeURIComponent(conversationId)}`;
    // Settle speculative reads immediately: a deleted saved ID may be replaced
    // by the directory response, and its failure must never become unhandled.
    const read = path => api(path).then(data => ({ data }), error => ({ error }));
    return {
      courseId, conversationId,
      history: read(`/api/courses/${courseId}/messages${suffix}`),
      tasks: studyTasks ? api(`/api/courses/${courseId}/study-jobs${suffix}`).catch(error => ({ error })) : Promise.resolve({ jobs: [] })
    };
  }

  async function loadStudy(isCurrent = () => true, reuseCourses = false) {
    if (!reuseCourses || !state.courses.some(course => course.id === state.activeCourseId)) {
      const coursesData = await api("/api/courses");
      if (!isCurrent()) return;
      state.courses = coursesData.courses || [];
    }
    if (!isGeneralChat() && !courseChats.visibleCourses(state.courses).some(course => course.id === state.activeCourseId)) {
      switchStudyChat(chatSpaces.general.id, "default");
    }
    if (state.conversationCourseId !== state.activeCourseId) {
      state.activeConversationId = "default";
      try { state.activeConversationId = localStorage.getItem(`studybridge.conversation.${state.user.id}.${state.activeCourseId}`) || "default"; } catch { /* Storage may be disabled. */ }
      state.conversationCourseId = state.activeCourseId;
    }
    if (isGeneralChat()) state.activeConversationId = "default";
    let prefetched = prefetchStudyChat(state.activeCourseId, state.activeConversationId);
    if (!isGeneralChat()) {
      const courseId = state.activeCourseId;
      let chats = await refreshCourseConversations(courseId, isCurrent);
      if (!isCurrent() || state.activeCourseId !== courseId) return;
      if (!chats.length) {
        const data = await createEmptyCourseChat(courseId);
        if (!isCurrent() || state.activeCourseId !== courseId) return;
        chats = [data.conversation];
        state.courseConversations[courseId] = chats;
      }
      if (!isCurrent() || state.activeCourseId !== courseId) return;
      if (!chats.some((chat) => chat.id === state.activeConversationId)) state.activeConversationId = chats[0].id;
      if (state.expandedCourses[courseId] === undefined) state.expandedCourses[courseId] = true;
      features.studyDirectory.updateCourseFolder(courseId);
    }
    // Persist the resolved chat, including fallback from a deleted/stale saved ID.
    try {
      localStorage.setItem(`studybridge.conversation.${state.user.id}.${state.activeCourseId}`, state.activeConversationId);
    } catch { /* Storage may be disabled. */ }
    if (state.studyHistoryKey !== studyReplyKey()) restoreStudyHistory();
    features.studyComposer.loadStudyMode();
    if (state.activeCourseId) {
      const courseId = state.activeCourseId;
      const conversationId = state.activeConversationId;
      const replyAtLoad = activeStudyReply();
      // Materials and calendar must never gate chat history or replace the composer.
      if (!isGeneralChat()) void features.studyMaterials.loadStudyMaterials(courseId, isCurrent);
      void features.scheduleUpcoming.loadScheduleItems(false, false, isCurrent).then(() => {
        if (isCurrent()) features.studyMaterials.updateStudySchedule();
      }).catch(() => {});
      if (prefetched.courseId !== courseId || prefetched.conversationId !== conversationId) prefetched = prefetchStudyChat(courseId, conversationId);
      const historyResult = await prefetched.history;
      if (!isCurrent() || courseId !== state.activeCourseId || conversationId !== state.activeConversationId) return;
      if (historyResult.error) throw historyResult.error;
      const messagesData = historyResult.data;
      if (!Array.isArray(messagesData.messages)) throw new Error(ui.text("聊天记录暂时无法刷新，已显示的记录会保留。"));
      state.messages = features.studyReplies.mergeStudyReply(messagesData.messages, activeStudyReply() || replyAtLoad);
      state.studyHistoryKey = studyReplyKey();
      state.studyHistoryLoading = false;
      rememberStudyHistory();
      features.coreRender.render();
      if (studyTasks) { await studyTasks.load({ userId: state.user.id, courseId, conversationId }, prefetched.tasks); if (!isCurrent() || courseId !== state.activeCourseId || conversationId !== state.activeConversationId) return; state.messages = studyTasks.mergeMessages(state.messages); }
    } else {
      state.docs = [];
      state.messages = [];
    }
  }

  return {
    studyHistoryCache, rememberStudyHistory, refreshCourseConversations, courseFolderLoads, toggleCourseFolder,
    addStudyCourse, selectCourse, switchStudyChat, selectConversation, loadStudy
  };
};
