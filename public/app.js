(function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;

  const features = {};
  const runtime = {
    scheduleExtractionRequest: null,
    learningStyleEditor: null,
    learningStyleTimer: 0,
    lastInteractionAt: Date.now(),
    activityReport: { userId: "", time: 0, pending: false },
    courseUpload: null,
    membershipGeneration: 0,
    deferredStudyReply: null,
    deferredStudyTasks: false,
    pageLoadGeneration: 0,
    classmateListScroll: 0,
    classmateListDraft: "",
    classmateRequestsOpen: false,
    classmateProfileChatScroll: 0,
    classmateProfileChatAtBottom: true,
    communityEditOpenGeneration: 0,
    scheduleVoiceRequest: null,
    scheduleQuickRequest: null
  };

  const VERSION = "1.24.1";
  const creativeTools = window.StudyBridgeCreativeTools;
  const officeTools = window.StudyBridgeOffice;
  const chatSpaces = window.StudyBridgeChatSpaces;
  const courseChats = window.StudyBridgeCourseConversations;
  const isGeneralChat = () => state.activeCourseId === chatSpaces.general.id;
  const studyModes = window.StudyBridgeStudyModes;
  const studyThinking = window.StudyBridgeThinking;
  const scheduleImport = window.StudyBridgeScheduleImport;
  const scheduleCalendarView = window.StudyBridgeScheduleCalendar;
  const scheduleManagement = window.StudyBridgeScheduleManagement;
  const dailyChecklist = window.StudyBridgeDailyChecklist;
  const scheduleManagementUi = window.StudyBridgeScheduleManagementUi.create();
  const scheduleDraftDisclosure = new WeakMap();

  const userActivity = window.StudyBridgeUserActivity;
  const learningStyle = window.StudyBridgeLearningStyle;

  const STUDENT_PAGES = ["community", "classmates", "schedule", "study", "grades", "tools", "email", "profile", "menu"];
  const ADMIN_PAGES = ["admin"];
  const SCHEDULE_COURSE = "Schedule & Deadlines";
  const SCHEDULE_PREFIX = "[SCHEDULE_ITEM]";
  const SUPPORTED_UPLOAD_ACCEPT = [
    ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx",
    ".txt", ".md", ".csv", ".json",
    ".png", ".jpg", ".jpeg", ".webp", ".gif"
  ].join(",");
  const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
  const MAX_COURSE_UPLOAD_BYTES = window.StudyBridgeUploadLimits.courseFileBytes;

  const communityReplies = window.StudyBridgeCommunityReplies.createController({ api, getUser: () => state.user, onChange: (...args) => features.communityView.updateCommunityThread(...args) });
  const communityEditor = window.StudyBridgeCommunityEditor.createController({ api, getUser: () => state.user,
    getDefaults: () => profile(), onChange: () => { if (state.page === "community") features.coreRender.render(); }, onSaved: (...args) => features.communityView.updateEditedCommunityPost(...args) });

  const root = document.getElementById("root");
  const learningLoop = window.StudyBridgeLearningLoop.create({ request: api, ui,
    getContext: () => ({ userId: state.user?.id, courseId: isGeneralChat() ? "" : state.activeCourseId,
      courseName: state.courses.find((course) => course.id === state.activeCourseId)?.name || "",
      visible: Boolean(state.user && state.mode === "student" && state.page === "study"),
      quiet: !state.busy && !activeStudyReply() && !activeStudyTask() }),
    onStudy: (topic, sources) => {
      if (!topic) return;
      const input = $("chatInput");
      const prompt = ui.message`请帮我理解这个学习主题：${topic.title}。先讲概念和方法，再用例子解释。`;
      const excerpt = (sources || []).map((source) => `${source.name}: ${source.quote}`).join("\n");
      if (input) { input.value = [input.value, prompt, excerpt].filter(Boolean).join("\n\n"); studyComposer.resize(); input.focus(); }
    },
    onScheduleChange: () => features.scheduleUpcoming.loadScheduleItems(false).then((...args) => features.studyMaterials.updateStudySchedule(...args))
  });
  const studyComposer = window.StudyBridgeComposer.create({ root });
  const mobileNavigation = window.StudyBridgeMobileNavigation.create({
    navigate: (page) => loadPage(page), selectPage: selectSidebarPage, onWorkspaceShown: (...args) => features.studyReplies.resumeStudyWorkspace(...args),
    onWorkspaceHidden: () => features.studyComposer.dictation.cancel()
  });
  const brandMarkHtml = () => `<span class="sb-brand-symbol" aria-hidden="true"><img class="sb-logo-monochrome" src="/brand/book-bridge-monochrome.svg" width="128" height="72" alt=""><img class="sb-logo-color" src="/brand/book-bridge-color.svg" width="128" height="72" alt=""></span>`;
  const appearanceController = window.StudyBridgeAppearance.createController({
    load: async () => (await api("/api/me/appearance")).appearance,
    save: async (_userId, appearance) => { await api("/api/me/appearance", { method: "PUT", body: appearance }); },
    createSettingsView: (appearance) => window.StudyBridgeSettings.createView({ ...appearance, version: VERSION, pushRequest: api, courseRequest: api, onCoursesChanged: () => loadPage(state.page),
      getUser: () => state.user, getContext: () => ({ courseCount: courseChats.visibleCourses(state.courses).length }),
      learning: {
        snapshot: () => features.accountProfile.getLearningStyleEditor().saver.snapshot(),
        setDraft: (draft) => {
          features.accountProfile.getLearningStyleEditor().saver.setDraft(draft);
          for (const key of ["englishTerms", "englishAnswers", "chineseExplanations"]) if ($(key)) $(key).checked = draft[key];
          if ($("customInstruction")) $("customInstruction").value = draft.customInstruction;
        },
        flush: async () => { await settingsProfileSave.catch(() => {}); await features.accountProfile.getLearningStyleEditor().saver.flush(); }
      },
      saveProfile: (values) => {
        const userId = state.user.id;
        settingsProfileSave = settingsProfileSave.catch(() => {}).then(async () => {
          await features.accountProfile.getLearningStyleEditor().saver.flush();
          if (state.user?.id !== userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
          const data = await api("/api/me/profile?view=workspace", { method: "PUT", body: values });
          if (state.user?.id !== userId) return;
          state.user = data.user; features.coreRender.render();
        });
        return settingsProfileSave;
      },
      loadMembership: async () => {
        const userId = state.user.id, generation = runtime.membershipGeneration;
        const membership = (await api("/api/me/membership")).membership;
        if (state.user?.id !== userId || membership.userId !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
        if (generation === runtime.membershipGeneration) features.adminActivity.applyMembership(membership.tier);
        return { ...membership, tier: state.user.membershipTier };
      },
      redeemMembershipInvite: (inviteCode, csrfToken) => {
        const userId = state.user.id;
        const operation = settingsProfileSave.catch(() => {}).then(async () => {
          if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
          const result = await api("/api/me/membership/redeem?view=workspace", { method: "POST", headers: { "x-csrf-token": csrfToken }, body: { userId, inviteCode } });
          if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
          features.adminActivity.applyMembership(result.user.membershipTier);
          return result;
        });
        settingsProfileSave = operation.then(() => {}, () => {});
        return operation;
      },
      wechatAccount: async (path, body, csrfToken) => {
        const result = await api(path, { method: "POST", body, headers: { "x-csrf-token": csrfToken } });
        if (state.user?.id === body.userId && result.email) state.user.email = result.email;
        return result;
      },
      loadSecurity: async () => (await api("/api/me/security")).security,
      openPlusPlans, billingRequest: async (path, options) => {
        const result = await api(path, options);
        if (path === "/api/billing/alipay/refresh" && result.alipay?.realCharges && result.alipay.userId === state.user?.id) {
          const userId = result.alipay.userId;
          void api("/api/me/membership").then(({ membership }) => {
            if (membership.userId !== userId || state.user?.id !== userId) return;
            features.adminActivity.applyMembership(membership.tier);
            void usageView.refresh(true);
            void storageView?.refresh(true);
          }).catch(() => { /* The next account sync retries the membership read. */ });
        }
        return result;
      },
      loadMailboxes: () => api("/api/mailbox"),
      changeMailbox: async (provider, action, values) => {
        const { csrfToken, ...body } = values;
        const result = await api(`/api/mailbox/${provider}/${action}`, { method: "POST", headers: { "x-csrf-token": csrfToken }, body });
        if (action === "disconnect" && state.user?.id === body.userId) mailboxView.disconnected(provider);
        return result;
      },
      savePassword: async (values, csrfToken) => (await api("/api/me/password", { method: "POST",
        headers: { "x-csrf-token": csrfToken }, body: values })).security,
      requestPasswordReset: () => api("/api/auth/request-manual-reset", { method: "POST", body: { email: state.user.email } }),
      logout: () => handleAction({ dataset: { action: "logout" } }),
      navigate: (page) => loadPage(page)
    })
  });
  function openPlusPlans() {
    if (ui.isAdminRole(state.user?.role)) return;
    const owner = state.user?.id;
    window.StudyBridgePlusPlans.open({ getUser: () => state.user, request: api, billing() {
      appearanceController.open();
      const settings = document.querySelector(".settings-dialog[open]");
      settings?.querySelector('[data-settings-section="billing"]')?.click();
      const details = settings?.querySelector(".billing-details");
      if (details) details.open = true;
    }, appearance() {
      appearanceController.open();
      const settings = document.querySelector(".settings-dialog[open]");
      settings?.querySelector('[data-settings-section="appearance"]')?.click();
      settings?.addEventListener("close", () => {
        if (owner && state.user?.id === owner && settings.isConnected) openPlusPlans();
      }, { once: true });
    } });
  }
  const usageView = window.StudyBridgeAiUsage.create({ request: api, getUser: () => state.user,
    openBilling: openPlusPlans });
  const storageView = window.StudyBridgeStorage?.create({ api, getUser: () => state.user,
    openBilling: openPlusPlans });
  let settingsProfileSave = Promise.resolve();

  const adminMembershipPending = new Set();
  const emailDraft = {};
  const mailboxView = window.StudyBridgeMailbox.create({ api, getUser: () => state.user,
    onChange: () => { if (state.user && state.page === "email") features.coreRender.render(); }, notice: setToast });
  const studyReplies = new Map();

  const studySummaries = new Set();
  const studyDrafts = new Map();
  const practiceDrafts = new Map();
  const studyThinkingByAccount = new Map();
  const uploadPreviewUrls = new Map();
  const cheatsheetCourses = new Map();

  const studyReplyKey = (userId = state.user?.id, courseId = state.activeCourseId, conversationId = state.activeConversationId) => courseChats.key(userId, courseId, conversationId || courseChats.DEFAULT_ID);
  const activeStudyReply = () => studyReplies.get(studyReplyKey());
  const studyTasks = window.StudyBridgeStudyTasks?.create({ request: api,
    getContext: () => ({ userId: state.user?.id, courseId: state.activeCourseId, conversationId: state.activeConversationId }),
    visible: () => state.page === "study" && state.mode === "student", onChange: (...args) => features.studyReplies.updateStudyTasks(...args), text: (value) => ui.text(value),
    progress: (done, total) => ui.message`已完成 ${done}/${total} 题` });
  const activeStudyTask = () => studyTasks?.active();

  const classmateNotifications = window.StudyBridgeClassmateNotifications.create({
    getUserId: () => state.user?.id, enabled: () => state.mode !== "admin", hidden: () => document.hidden,
    request: () => api("/api/classmates/unread"), onChange: (...args) => features.classmatesLive.updateClassmateUnreadDots(...args),
    shouldNotify: (message) => !features.classmatesLive.isClassmateChatVisible(message.chatId), onToast: (...args) => features.classmatesLive.showClassmateMessageToast(...args),
    onEvent: () => void features.classmatesLive.syncClassmatesLive()
  });

  const classmateReadPending = new Set();
  const classmateMutations = new Set();
  const classmatePendingMessages = new Map();
  const directAttachments = window.StudyBridgeDirectAttachments;
  const dmAttachments = directAttachments.createDrafts({ userId: () => state.user?.id, chatId: () => state.activeClassmateId });
  const communityMutations = new Set();

  const state = {
    version: VERSION,
    user: null,
    mode: "student",
    page: "study",
    tool: "notes",
    toolView: "library",
    officeEntry: null,
    courses: [],
    activeCourseId: "",
    activeConversationId: "default",
    conversationCourseId: "",
    courseConversations: {},
    expandedCourses: {},
    courseConversationErrors: {},
    renamingConversation: null,
    studyMode: studyModes.defaultMode,
    docs: [],
    messages: [],
    allDocs: [],
    scheduleItems: [],
    dailyView: "calendar",
    dailyWriteRevision: 0,
    scheduleMonth: "",
    scheduleSelectedDate: "",
    scheduleAgendaView: "upcoming",
    scheduleAgendaTypes: [],
    scheduleUploadFile: null,
    scheduleImportOpen: false,
    scheduleSaving: false,
    scheduleClockSignature: "",
    scheduleDrafts: [],
    scheduleSource: "",
    scheduleImportedCourses: [],
    scheduleDraftOrigin: "file",
    scheduleQuickText: "",
    scheduleQuickStatus: "",
    scheduleVoicePhase: "idle",
    scheduleVoiceMessage: "",
    scheduleVoicePending: false,
    scheduleVoiceFile: null,
    scheduleImportBusy: false,
    scheduleImportProgress: null,
    scheduleReviewError: "",
    scheduleImportStatus: "",
    scheduleCalendar: null,
    scheduleCalendarNotice: "",
    scheduleCalendarScopes: [],
    scheduleCalendarMatch: { year: "", season: "", scopeId: "" },
    scheduleCalendarMatchNotice: "",
    scheduleCalendarMatching: false,
    scheduleCalendarDraft: { startDate: "", endDate: "", breaks: "", timeZone: "" },
    scheduleCalendarEditing: false,
    scheduleCalendarOpen: false,
    scheduleFromDate: "",
    scheduleManualOpen: false,
    scheduleManualDraft: {},
    communityChannel: "all",
    community: null,
    communitySelections: { school: null, major: null },
    communityChoices: null,
    communityError: "",
    communityDraft: { topic: "", content: "", anonymous: false, channels: ["all"] },
    communitySearch: "", communitySearchDraft: "", communityNotices: null, communityNoticeError: "",
    communityFocusedPost: null, communityMoreLoading: false, communityPosting: false,
    classmates: null,
    activeClassmateId: "",
    classmateChatOpen: false,
    classmateProfileOpen: false,
    directMessageDrafts: {},
    directMessages: [],
    directMessageReadIds: [],
    admin: null,
    status: null,
    googleEnabled: false,
    authConfig: null,
    authMode: "login",
    toast: "",
    busy: false,
    uploadFiles: []
  };

  const scheduleVoiceRecorder = window.StudyBridgeScheduleVoice.createRecorder({
    onState: ({ phase, message }) => { state.scheduleVoicePhase = phase; state.scheduleVoiceMessage = message; features.scheduleQuick.updateScheduleVoiceUi(); },
    onAudio: (blob) => features.scheduleQuick.transcribeScheduleVoice(new File([blob], `recording.${blob.type.includes("mp4") ? "m4a" : "webm"}`, { type: blob.type }))
  });

  const $ = (id) => document.getElementById(id);
  const esc = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const prepareProfileImage = window.StudyBridgeProfileImages.prepareImage;
  const initials = (name) => String(name || "SB").trim().slice(0, 1).toUpperCase() || "S";
  const isAdmin = () => state.user?.role === "admin";
  const canManageInvites = () => isAdmin() || state.user?.role === "co-admin";
  const profile = () => state.user?.profile || {};
  const profileSbId = (user = state.user) => String(user?.profile?.sbId || "").trim();
  const hasProfileSchool = () => Boolean(String(profile().school || "").trim());
  const formatFileSize = (size = 0) => {
    const bytes = Number(size) || 0;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.ceil(bytes / 1024)} KB`;
    return `${bytes} B`;
  };

  const pageLabels = {
    community: ["社", "社区", "全部、学校和专业频道"],
    classmates: ["友", "同学", "SB ID 申请和聊天"],
    schedule: ["时", "日程", "Deadline 和课程提醒"],
    study: ["学", "学习", "课程资料、AI 对话和复习计划"],
    grades: ["分", "成绩", "成绩记录、评分规则与目标预测"],
    tools: ["工", "工具", "课堂笔记、文档和创作"],
    email: ["邮", "邮箱助手", "学习邮件、通知与日程确认"],
    profile: ["人", "个人资料", "头像、学校、专业和 SB ID"],
    admin: ["管", "开发者端", "邀请码、用户和系统状态"]
  };

  const feedbackView = globalThis.StudyBridgeFeedback.create({
    api, getUser: () => state.user, getPage: () => state.page,
    isAdmin: () => state.mode === "admin" && isAdmin(), mount: root
  });

  async function api(path, options = {}) {
    const { onProgress, ...requestOptions } = options;
    const init = { credentials: "same-origin", ...requestOptions };
    if (init.body && typeof init.body !== "string" && !(init.body instanceof FormData)) {
      init.headers = { "content-type": "application/json", ...(init.headers || {}) };
      init.body = JSON.stringify(init.body);
    }
    const attempt = { path, method: init.method || "GET", userId: state.user?.id, page: state.page };
    const reportable = attempt.method !== "GET";
    let response;
    try { response = await fetch(path, init); }
    catch (error) {
      if (reportable && !init.signal?.aborted && error.name !== "AbortError") feedbackView.remember({ ...attempt, status: 0 });
      throw error;
    }
    const requestId = response.headers.get("x-request-id");
    let data;
    try {
      if (onProgress && response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
        await window.StudyBridgeChatStream.readEvents(response, ({ event, data: packet }) => {
          const value = JSON.parse(packet);
          if (event === "progress") onProgress(value.phase);
          if (event === "error") throw Object.assign(new Error(value.error || ui.text("读取失败，请重试。")), { status: value.diagnosticStatus });
          if (event === "result") { data = value; return false; }
        });
        if (!data) throw new Error(ui.text("连接中断，请重试；尚未保存任何提醒。"));
      } else data = await response.json().catch(() => ({}));
    } catch (error) {
      if (reportable && !init.signal?.aborted && error.name !== "AbortError") feedbackView.remember({ ...attempt, status: error.status || 0, requestId, stream: true });
      throw error;
    } finally {
      if (path !== "/api/me/ai-usage" && path !== "/api/auth/logout" && init.method && init.method !== "GET") void usageView.refresh(true);
    }
    if (!response.ok) {
      const quota = data.code === "UPLOAD_STORAGE_LIMIT";
      if (quota && data.storage && attempt.userId === state.user?.id) storageView?.reject(data.storage);
      if (reportable && !quota) feedbackView.remember({ ...attempt, status: response.status, requestId });
      throw Object.assign(new Error(data.error ? ui.text(data.error) : data.message || ui.message`请求失败 (${response.status})`), { status: response.status, retryAfter: Number(response.headers.get("retry-after")) || 0 });
    }
    if (reportable && response.status !== 202 && attempt.userId === state.user?.id && (path === "/api/course-materials" ||
      /^\/api\/courses\/[^/?]+(?:\/(?:documents|conversations)(?:\/[^/?]+)?)?(?:\?|$)/.test(path))) void storageView?.refresh(true);
    return data;
  }

  function setToast(message) {
    state.toast = message || "";
    if (message) window.setTimeout(() => {
      if (state.toast === message) {
        state.toast = "";
        if (state.user) root.querySelector(".toast")?.remove();
        else features.coreRender.render();
      }
    }, 2600);
  }

  function setPage(page) {
    if (page !== "schedule") features.scheduleQuick.cancelScheduleVoice();
    if (state.mode !== "admin" && page === "tools" && state.tool === "email") { page = "email"; state.tool = "docs"; localStorage.setItem("studybridge.tool", "docs"); }
    if (state.mode === "admin") page = "admin";
    if (state.mode !== "admin" && !STUDENT_PAGES.includes(page)) page = "study";
    state.page = page;
    document.title = ui.text("学习空间 · StudyBridge");
    if (page !== "classmates") {
      state.classmateChatOpen = false;
      state.classmateProfileOpen = false;
    }
    if (page !== "classmates") features.classmatesLive.stopClassmatesLive();
    if (page !== "tools") creativeTools.stop();
    localStorage.setItem("studybridge.page", page);
    const sharedFragment = page === "tools" && state.officeEntry?.share ? officeTools.shareFragment(state.officeEntry.share) : "";
    history.replaceState(mobileNavigation.historyState(), "", `/app?page=${encodeURIComponent(page)}&v=${VERSION}${sharedFragment}`);
  }

  async function loadPage(page, { scheduleView = "calendar", reuseStudyCourses = false, officeShare, officeDocumentId } = {}) {
    if (state.page === "grades" && page !== "grades") {
      const planner = root.querySelector("#grade-module")?.gradePlanner;
      if (planner && !await planner.flush()) return;
    }
    if (officeShare) {
      page = "tools";
      state.mode = "student";
      state.tool = officeShare.kind;
      state.toolView = "edit";
      state.officeEntry = { key: crypto.randomUUID(), share: officeShare };
    } else if (officeDocumentId) {
      state.tool = "docs";
      state.toolView = "edit";
      state.officeEntry = { key: crypto.randomUUID(), id: officeDocumentId };
      localStorage.setItem("studybridge.tool", "docs");
    } else if (page === "tools" && state.page !== "tools") {
      state.toolView = "library";
      state.officeEntry = null;
    }
    const pageGeneration = ++runtime.pageLoadGeneration;
    const generation = ++features.classmatesLive.classmatesGeneration;
    if (page === "schedule") state.dailyView = scheduleView;
    const previousPage = state.page;
    setPage(page);
    page = state.page;
    if (page === "study" && (previousPage !== "study" || !state.activeCourseId)) {
      state.studyMainMenu = false;
      if (!reuseStudyCourses && !isGeneralChat()) features.studyHistory.switchStudyChat(chatSpaces.general.id, "default");
    }
    const userId = state.user?.id;
    // Every page shares the same request lifetime. Old successes, failures and
    // finally blocks must leave the newer page's data, drafts and busy state alone.
    const isCurrent = () => pageGeneration === runtime.pageLoadGeneration && state.user?.id === userId && state.page === page
      && (page !== "classmates" || generation === features.classmatesLive.classmatesGeneration);
    // The menu has no page data. Grades and direct Docs entry load their own content.
    if (page === "menu" || page === "grades" || officeDocumentId) { state.busy = false; features.coreRender.render(); return; }
    state.busy = true;
    if (page === "study") { state.studyHistoryLoading = true; state.studyHistoryError = ""; }
    if (page === "community") { state.community = null; state.communityError = ""; state.communityFocusedPost = null; state.communityMoreLoading = false; }
    features.coreRender.render();
    try {
      if (page === "study") await features.studyHistory.loadStudy(isCurrent, reuseStudyCourses);
      if (page === "community") {
        const query = features.communityView.communityQuery();
        const hasSelection = state.communityChannel === "all" || Boolean(features.communityView.communityValue().trim());
        const [data, choices, notices] = await Promise.all([
          hasSelection ? api(`/api/community?${query}`) : Promise.resolve(null),
          state.communityChoices || api("/api/community/channels").catch(() => null),
          api("/api/community/notifications").catch((error) => ({ error: error.message }))
        ]);
        if (!isCurrent()) return;
        state.community = data;
        state.communityChoices = choices;
        state.communityNoticeError = notices.error || "";
        state.communityNotices = notices.error ? null : notices;
      }
      if (page === "classmates") {
        const knownChat = state.classmateChatOpen && state.classmates?.classmates.some((item) => item.id === state.activeClassmateId);
        const data = knownChat ? state.classmates : await api("/api/classmates");
        if (!isCurrent()) return;
        state.classmates = data;
        const classmates = state.classmates.classmates || [];
        if (state.activeClassmateId && !classmates.some((item) => item.id === state.activeClassmateId)) {
          state.activeClassmateId = "";
          state.classmateChatOpen = false;
        }
        if (state.classmateChatOpen && state.activeClassmateId) {
          const previous = state.directMessages;
          const dm = await api(`/api/classmates/${state.activeClassmateId}/messages`);
          if (!isCurrent()) return;
          const messages = dm.messages || [];
          // A delivery can finish while the sender is reopening this conversation.
          if (state.directMessages !== previous) {
            const known = new Set([...previous, ...messages].map((item) => item.id));
            messages.push(...state.directMessages.filter((item) => !known.has(item.id)));
            messages.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
          }
          state.directMessages = messages.slice(-80);
          state.directMessageReadIds = dm.readMessageIds || [];
        } else {
          state.directMessages = [];
          state.directMessageReadIds = [];
        }
      }
      if (page === "schedule") await features.scheduleUpcoming.loadScheduleItems(true, false, isCurrent);
      if (page === "email") await mailboxView.load({ isCurrent });
      if (page === "tools" && state.tool !== "email") {
        const data = await api("/api/courses");
        if (!isCurrent()) return;
        state.courses = data.courses || [];
        if (state.tool !== "notes" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate")) await creativeTools.load(features.toolsWorkspace.creativeContext());
      }
      if (page === "admin" && canManageInvites()) {
        if (!isAdmin()) {
          const invitations = await api("/api/admin/invites");
          if (!isCurrent()) return;
          if (invitations.actorId !== state.user.id) throw new Error(ui.text("登录账号已变更，请刷新后再试。"));
          state.admin = invitations;
          void features.adminReleases.refreshReleaseQueue();
        } else {
          const overview = await api("/api/admin/overview");
          if (!isCurrent()) return;
          void features.adminReleases.refreshReleaseQueue();
          const [status, storageReport] = await Promise.all([
            api("/api/admin/system-status").catch(() => state.status),
            api("/api/admin/storage").catch(() => null)
          ]);
          if (!isCurrent()) return;
          state.admin = { ...overview, storageReport };
          state.status = status;
        }
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (page === "classmates" && state.classmateChatOpen && error.status === 404) {
        state.classmateChatOpen = false;
        state.activeClassmateId = "";
        features.classmatesLive.classmatesSyncQueued = true;
      }
      if (page === "study" && state.studyHistoryLoading) state.studyHistoryError = error.message;
      if (page === "community") {
        state.communityError = error.message;
      }
      setToast(error.message);
    } finally {
      if (isCurrent()) {
        if (page === "study") state.studyHistoryLoading = false;
        state.busy = false;
        if (page === "tools" && officeTools.supports(state.tool) && state.toolView !== "generate") {
          // A course-list response must not remove the Office button being clicked,
          // or unmount an editor already opening on this page.
          root.querySelector(":scope > .busy")?.remove();
          if (state.toast) {
            root.querySelector(":scope > .toast")?.remove();
            root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(state.toast)}</div>`);
          }
        } else features.coreRender.render();
        if (state.page === "classmates" && features.classmatesLive.classmatesSyncQueued) void features.classmatesLive.syncClassmatesLive();
      }
    }
  }

  const handlers = new Map();
  function onAction(names, handler) {
    for (const key of [].concat(names)) {
      if (handlers.has(key)) throw new Error("Duplicate action: " + key);
      handlers.set(key, handler);
    }
  }

  async function handleAction(button) {
    const action = button.dataset.action;
    if (!action || button.disabled) return;
    const authSubmission = action === "register" || action === "login" || action === "logout";
    if (authSubmission) button.disabled = true;
    try {
      const preview = button.closest?.("#studyToolPreview");
      if (preview) {
        if (!preview.open || !features.studyWorkspace.isStudyToolPreviewCurrent(preview)) return;
        preview.close();
      }
      const handler = handlers.get(action) || (action.includes("-") && handlers.get(action.split("-", 1)[0] + "-*"));
      if (handler) return await handler(button, action);
    } catch (error) {
      if (action === "logout") {
        return false;
      } else if (!state.user && root.querySelector(".auth-feedback")) {
        features.accountAuth.authMessage(action === "login" && error.status === 429 && error.retryAfter > 0
          ? ui.message`登录尝试过于频繁，请在 ${Math.ceil(error.retryAfter)} 秒后重试。`
          : ui.text(error.message));
      }
      else { setToast(error.message); features.coreRender.render(); }
    } finally {
      if (authSubmission && button.isConnected) button.disabled = false;
    }
  }

  async function selectSidebarPage(page) {
    if (page === "study" && !mobileNavigation.snapshot().active && state.mode === "student") {
      const sidebar = root.querySelector(".sidebar");
      state.mainMenuScroll = sidebar?.scrollTop || 0;
      state.studyMainMenu = false;
      if (state.page === "study" && sidebar) {
        sidebar.dataset.studyDirectory = "true";
        sidebar.scrollTop = state.directoryScroll || 0;
        if (!isGeneralChat()) await features.studyHistory.selectConversation(chatSpaces.general.id, "default");
        root.querySelector(".study-directory-back")?.focus({ preventScroll: true });
        return;
      }
    }
    const entered = mobileNavigation.enter(page);
    if (entered === null) return;
    if (entered) {
      if (page === "study" && !isGeneralChat()) await features.studyHistory.selectConversation(chatSpaces.general.id, "default");
      if (page === "schedule" && state.dailyView === "today") {
        state.dailyView = "calendar";
        features.coreRender.render();
      }
      return;
    }
    if (page === state.page && state.busy) return;
    await loadPage(page);
  }

  // Share stable services by value. Mutable requests and navigation generations
  // stay in runtime. Feature callbacks resolve peers after startup.
  const factories = window.StudyBridgeModules;
  const shared = {
    $, MAX_COURSE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, SCHEDULE_COURSE, SCHEDULE_PREFIX, STUDENT_PAGES,
    SUPPORTED_UPLOAD_ACCEPT, VERSION, activeStudyReply, activeStudyTask, adminMembershipPending, api,
    appearanceController, brandMarkHtml, canManageInvites, chatSpaces, cheatsheetCourses, classmateMutations,
    classmateNotifications, classmatePendingMessages, classmateReadPending, communityEditor,
    communityMutations, communityReplies, courseChats, creativeTools, dailyChecklist, directAttachments,
    dmAttachments, emailDraft, esc, features, feedbackView, formatFileSize, handleAction, initials, isAdmin,
    isGeneralChat, learningLoop, learningStyle, loadPage, mailboxView, mobileNavigation, officeTools, onAction,
    openPlusPlans, pageLabels, practiceDrafts, prepareProfileImage, profile, profileSbId, root, runtime,
    scheduleCalendarView, scheduleDraftDisclosure, scheduleImport, scheduleManagement, scheduleManagementUi,
    scheduleVoiceRecorder, selectSidebarPage, setToast, state, storageView, studyComposer, studyDrafts,
    studyModes, studyReplies, studyReplyKey, studySummaries, studyTasks, studyThinking, studyThinkingByAccount,
    ui, uploadPreviewUrls, usageView, userActivity
  };
  features.coreText = factories.coreText(shared);
  features.accountAuth = factories.accountAuth(shared);
  features.coreShell = factories.coreShell(shared);
  features.classmatesLive = factories.classmatesLive(shared);
  features.studyMaterials = factories.studyMaterials(shared);
  features.studyDirectory = factories.studyDirectory(shared);
  features.accountProfile = factories.accountProfile(shared);
  features.studySummary = factories.studySummary(shared);
  features.scheduleDaily = factories.scheduleDaily(shared);
  features.studyWorkspace = factories.studyWorkspace(shared);
  features.scheduleUpcoming = factories.scheduleUpcoming(shared);
  features.studyComposer = factories.studyComposer(shared);
  features.studyReplies = factories.studyReplies(shared);
  features.communityView = factories.communityView(shared);
  features.classmatesView = factories.classmatesView(shared);
  features.mailboxView = factories.mailboxView(shared);
  features.scheduleCalendar = factories.scheduleCalendar(shared);
  features.scheduleQuick = factories.scheduleQuick(shared);
  features.scheduleReview = factories.scheduleReview(shared);
  features.scheduleImports = factories.scheduleImports(shared);
  features.toolsWorkspace = factories.toolsWorkspace(shared);
  features.adminDashboard = factories.adminDashboard(shared);
  features.adminReleases = factories.adminReleases(shared);
  features.studyHistory = factories.studyHistory(shared);
  factories.classmatesEvents(shared);
  features.studyUploads = factories.studyUploads(shared);
  features.scheduleDrafts = factories.scheduleDrafts(shared);
  features.coreRender = factories.coreRender(shared);
  factories.coreEvents(shared);
  features.adminActivity = factories.adminActivity(shared);
  features.accountSession = factories.accountSession(shared);
  factories.studyCourseActions(shared);
  factories.accountSettingsActions(shared);
  factories.adminActions(shared);
  factories.toolsActions(shared);
  factories.accountAuthActions(shared);
  factories.mailboxActions(shared);
  factories.studyChatActions(shared);
  factories.communityActions(shared);
  factories.classmatesActions(shared);
  factories.scheduleActions(shared);

  features.accountSession.boot();
})();
