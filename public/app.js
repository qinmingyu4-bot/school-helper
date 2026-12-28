(function () {
  "use strict";
  const modules = window.StudyBridgeModules;
  const features = Object.create(null);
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
    nextStudyReplyId: 0,
    classmatesPoll: null,
    classmatesSyncing: false,
    classmatesSyncQueued: false,
    classmatesGeneration: 0,
    pageLoadGeneration: 0,
    scheduleVoiceRequest: null,
    scheduleQuickRequest: null,
    passwordResetPending: false,
    releaseQueueView: {},
    cancelStudyFontWait: null,
    draftSaveError: false
  };
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;

  const VERSION = "2.0.0";
  const creativeTools = window.StudyBridgeCreativeTools;
  const officeTools = window.StudyBridgeOffice;
  const chatSpaces = window.StudyBridgeChatSpaces;
  const conversationEditor = window.StudyBridgeConversationEditor;
  const courseChats = window.StudyBridgeCourseConversations;
  const isGeneralChat = () => state.activeCourseId === chatSpaces.general.id;
  const studyModes = window.StudyBridgeStudyModes;
  const studyThinking = window.StudyBridgeThinking;
  const scheduleReads = window.StudyBridgeScheduleReads;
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

  const communityReplies = window.StudyBridgeCommunityReplies.createController({ api, getUser: () => state.user, onChange: (...args) => features.communityFeed.updateCommunityThread(...args) });
  const communityEditor = window.StudyBridgeCommunityEditor.createController({ api, getUser: () => state.user,
    getDefaults: () => profile(), onChange: () => { if (state.page === "community") features.coreRender.render(); }, onSaved: (...args) => features.communityFeed.updateEditedCommunityPost(...args) });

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
      if (input) { input.value = [input.value, prompt, excerpt].filter(Boolean).join("\n\n"); features.studyComposer.rememberComposer(true); studyComposer.resize(); input.focus(); }
    },
    onScheduleChange: () => features.scheduleCalendar.loadScheduleItems({ refreshCourses: false }).then(features.studyMaterials.updateStudySchedule)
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
        snapshot: () => features.accountPreferences.getLearningStyleEditor().saver.snapshot(),
        setDraft: (draft) => {
          features.accountPreferences.getLearningStyleEditor().saver.setDraft(draft);
          for (const key of ["englishTerms", "englishAnswers", "chineseExplanations"]) if ($(key)) $(key).checked = draft[key];
          if ($("customInstruction")) $("customInstruction").value = draft.customInstruction;
        },
        flush: async () => { await settingsProfileSave.catch(() => {}); await features.accountPreferences.getLearningStyleEditor().saver.flush(); }
      },
      saveProfile: async (values) => {
        const visit = runtime.pageLoadGeneration;
        await saveWorkspaceProfile(async () => {
          await features.accountPreferences.getLearningStyleEditor().saver.flush();
          return values;
        });
        if (visit === runtime.pageLoadGeneration) features.coreRender.render();
      },
      loadMembership: async () => {
        const userId = state.user.id, generation = runtime.membershipGeneration;
        const membership = (await api("/api/me/membership")).membership;
        if (state.user?.id !== userId || membership.userId !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
        if (generation === runtime.membershipGeneration) features.adminMembership.applyMembership(membership.tier);
        return { ...membership, tier: state.user.membershipTier };
      },
      loadSecurity: async () => (await api("/api/me/security")).security,
      openPlusPlans, billingRequest: async (path, options) => {
        const result = await api(path, options);
        if (path === "/api/billing/alipay/refresh" && result.alipay?.realCharges && result.alipay.userId === state.user?.id) {
          const userId = result.alipay.userId;
          void api("/api/me/membership").then(({ membership }) => {
            if (membership.userId !== userId || state.user?.id !== userId) return;
            features.adminMembership.applyMembership(membership.tier);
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
  const usageView = window.StudyBridgeAiUsage.create({ request: (...args) => features.coreBoot.apiWithTimeout(...args), getUser: () => state.user,
    openBilling: openPlusPlans });
  const storageView = window.StudyBridgeStorage?.create({ api, getUser: () => state.user,
    openBilling: openPlusPlans });
  let settingsProfileSave = Promise.resolve();
  // A photo may finish processing after a later settings submission. Reserve
  // the slot before processing, and retain the membership redemption ordering.
  function saveWorkspaceProfile(prepare) {
    const owner = state.user?.id;
    function requireOwner() {
      if (!owner || state.user?.id !== owner) throw new Error(ui.text("登录状态已变更，请重新登录。"));
    }
    settingsProfileSave = settingsProfileSave.catch(() => {}).then(async () => {
      requireOwner();
      const values = await prepare();
      requireOwner();
      const { user } = await api("/api/me/profile?view=workspace", { method: "PUT", body: values });
      requireOwner();
      if (user?.id !== owner) throw new Error(ui.text("登录状态已变更，请重新登录。"));
      state.user = { ...state.user, name: user.name, profile: user.profile };
    });
    return settingsProfileSave;
  }

  const adminMembershipPending = new Set();
  const mailboxView = window.StudyBridgeMailbox.create({ api, getUser: () => state.user,
    field: id => $(id), formatText: (...args) => features.coreText.formatText(...args), generalCourseId: chatSpaces.general.id,
    onChange: () => { if (state.user && state.page === "email") features.coreRender.render(); }, notice: setToast });
  const studyReplies = new Map();

  const studySummaries = new Set();
  const studyDrafts = window.StudyBridgeStudyDrafts.create(() => state.user?.id);
  const practiceDrafts = new Map();
  const studyThinkingByAccount = new Map();
  const uploadPreviewUrls = new Map();
  const cheatsheetCourses = new Map();

  const replyPhases = {
    reading: "读取附件中", preparing: "整合课程资料中", thinking: "思考中",
    searching: "检索中", integrating: "整合中", writing: "正在回答", saving: "保存中"
  };
  // An empty selection is waiting for a replacement after deletion, not the default chat.
  const studyReplyKey = (userId = state.user?.id, courseId = state.activeCourseId, conversationId = state.activeConversationId) => courseChats.key(userId, courseId, conversationId ?? courseChats.DEFAULT_ID);
  const activeStudyReply = () => studyReplies.get(studyReplyKey());
  const studyTasks = window.StudyBridgeStudyTasks?.create({
    request: (path, options) => options?.method ? features.coreBoot.apiWithTimeout(path, options) : features.studyHistory.studyRead(path),
    onUncertain: () => { state.studyStatus = "retry"; features.coreRender.render(); },
    getContext: () => ({ userId: state.user?.id, courseId: state.activeCourseId, conversationId: state.activeConversationId }),
    visible: () => state.page === "study" && state.mode === "student", onChange: (...args) => features.studyReplies.updateStudyTasks(...args), language: ui.getLanguage, text: (value) => ui.text(value),
    progress: (done, total) => ui.message`已完成 ${done}/${total} 题` });
  const activeStudyTask = () => studyTasks?.active();

  const classmateNotifications = window.StudyBridgeClassmateNotifications.create({
    getUserId: () => state.user?.id, enabled: () => state.mode !== "admin", hidden: () => document.hidden,
    request: () => api("/api/classmates/unread"), onChange: (...args) => features.classmatesBadges.updateClassmateUnreadDots(...args),
    shouldNotify: (message) => !features.classmatesBadges.isClassmateChatVisible(message.chatId), onToast: (...args) => features.classmatesBadges.showClassmateMessageToast(...args),
    onEvent: () => void features.classmatesLive.syncClassmatesLive()
  });

  const classmateReadPending = new Set();
  const classmatePendingMessages = new Map();
  const directAttachments = window.StudyBridgeDirectAttachments;
  const dmAttachments = directAttachments.createDrafts({ userId: () => state.user?.id, chatId: () => state.activeClassmateId });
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
    classmates: null,
    activeClassmateId: "",
    classmateChatOpen: false,
    classmateProfileOpen: false,
    directMessageDrafts: {},
    directMessages: [],
    directMessageReadIds: [],
    admin: null,
    adminSection: "overview",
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
  const canAccessAdminConsole = () => isAdmin() || state.user?.role === "co-admin";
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
    admin: ["管", "开发者端", "会员赠送、用户和系统状态"]
  };

  const schoolFacts = {
    "university of toronto": {
      name: "University of Toronto",
      rank: "QS 2026: #29",
      place: "Toronto, Ontario, Canada",
      points: ["加拿大顶尖研究型大学", "St. George 市中心资源强", "适合科研、商科、CS、生命科学等方向"]
    },
    "centennial college": {
      name: "Centennial College",
      rank: "College",
      place: "Toronto, Ontario, Canada",
      points: ["偏应用和就业导向", "课程常包含项目、实习和行业训练", "适合需要技能型路径的学生"]
    },
    "university of british columbia": {
      name: "University of British Columbia",
      rank: "QS 2026: Top 50",
      place: "Vancouver / Kelowna, BC, Canada",
      points: ["研究实力强", "校园资源和国际学生支持丰富", "适合科研、工程、商科、环境方向"]
    },
    "university of waterloo": {
      name: "University of Waterloo",
      rank: "QS 2026: Top 120",
      place: "Waterloo, Ontario, Canada",
      points: ["Co-op 实习体系非常强", "CS、工程、数学和创业氛围突出", "适合重视实习和就业的学生"]
    }
  };

  const feedbackView = globalThis.StudyBridgeFeedback.create({
    api, getUser: () => state.user, getPage: () => state.page,
    isAdmin: () => state.mode === "admin" && isAdmin(), mount: root
  });

  async function api(path, options = {}) {
    const { onProgress, readStream, ...requestOptions } = options;
    const init = { credentials: "same-origin", ...requestOptions };
    if (init.body && typeof init.body !== "string" && !(init.body instanceof FormData)) {
      init.headers = { "content-type": "application/json", ...(init.headers || {}) };
      init.body = JSON.stringify(init.body);
    }
    const attempt = { path, method: init.method || "GET", userId: state.user?.id, page: state.page };
    const reportable = attempt.method !== "GET";
    const diagnostics = window.StudyBridgeRequestDiagnostics;
    let data, status;
    try {
      data = await diagnostics.request(fetch, path, init, { attempt, text: ui.text, language: ui.getLanguage?.(),
        read: async response => {
          status = response.status;
          if (status === 204) return {};
          if (!attempt.stream || !(readStream || onProgress)) return response.json();
          if (readStream) return readStream(response);
          let result;
          await window.StudyBridgeChatStream.readEvents(response, ({ event, data: packet }) => {
            const value = JSON.parse(packet);
            if (event === "progress") onProgress(value.phase);
            if (event === "error") throw diagnostics.streamError(value, ui.text("读取失败，请重试。"));
            if (event === "result") { result = value; return false; }
          });
          if (!result) throw diagnostics.streamError({ reason: "connection_interrupted" }, ui.text("连接中断，请重试；尚未保存任何提醒。"));
          return result;
        }
      });
    } catch (error) {
      const quota = error.code === "UPLOAD_STORAGE_LIMIT";
      if (quota && error.storage && attempt.userId === state.user?.id) storageView?.reject(error.storage);
      if (reportable && !quota && !init.signal?.aborted && error.name !== "AbortError") {
        feedbackView.remember({ ...attempt, status: error.status || 0 });
      }
      throw error;
    } finally {
      if (attempt.stream !== undefined && path !== "/api/me/ai-usage" && path !== "/api/auth/logout" && init.method && reportable) void usageView.refresh(true);
    }
    if (reportable && attempt.userId === state.user?.id) scheduleReads.afterWrite(state, path, options.body);
    if (reportable && status !== 202 && attempt.userId === state.user?.id && (path === "/api/course-materials" ||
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

  function setPage(page, entryMenu = false) {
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
    // A narrow-screen landing is not a new desktop preference or a new history entry.
    if (entryMenu && page === "menu") return;
    localStorage.setItem("studybridge.page", page);
    const sharedFragment = page === "tools" && state.officeEntry?.share ? officeTools.shareFragment(state.officeEntry.share) : "";
    const section = page === "admin" && isAdmin() ? "&section=" + features.adminDashboard.adminSection() : "";
    history.replaceState(mobileNavigation.historyState(), "", `/app?page=${encodeURIComponent(page)}${section}&v=${VERSION}${sharedFragment}`);
  }
  const adminUsage = globalThis.StudyBridgeAdminUsage.create({
    api, root, getAdmin: () => state.user && state.mode === "admin" && isAdmin() ? state.user.id : null
  });

  const reportTools = { root, api, ui, esc,
    owner: () => state.mode === "admin" && isAdmin() ? state.user?.id : null };
  const teamWorkspace = window.StudyBridgeTeam({ state, root, api, ui, esc, isAdmin, loadPage, setToast });
  const audience = window.StudyBridgeAudience(reportTools);
  const serverMonitor = window.StudyBridgeServerMonitor(reportTools);
  async function loadPage(page, { scheduleView = "calendar", reuseStudyCourses = false, officeShare, officeDocumentId, entryMenu = false, scheduleItem, classmateChat = null, adminStatus, reuseCommunityNotices = false } = {}) {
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
    const generation = ++runtime.classmatesGeneration;
    if (page === "schedule") state.dailyView = scheduleView;
    const previousPage = state.page;
    if (previousPage === "study") {
      features.studyHistory.releaseStudyView();
      studyTasks?.pause?.();
    }
    // Only the very next page may use this optional preview. A manual refresh always reads again.
    const preview = previousPage === "menu" ? state.menuSchedule : null;
    state.menuSchedule = null;
    if (previousPage !== "study" || page !== "study" || !reuseStudyCourses) state.studyScheduleRead = null;
    setPage(page, entryMenu);
    page = state.page;
    if (page === "study" && (previousPage !== "study" || !state.activeCourseId)) {
      state.studyMainMenu = false;
      if (!reuseStudyCourses && !isGeneralChat()) features.studyHistory.switchStudyChat(chatSpaces.general.id, "default");
    }
    const userId = state.user?.id;
    // Every page shares the same request lifetime. Old successes, failures and
    // finally blocks must leave the newer page's data, drafts and busy state alone.
    const isCurrent = () => pageGeneration === runtime.pageLoadGeneration && state.user?.id === userId && state.page === page
      && (page !== "classmates" || generation === runtime.classmatesGeneration);
    if (page === "menu" && entryMenu) {
      state.busy = false;
      const menu = state.menuSchedule = scheduleReads.start(state, api);
      void features.scheduleCalendar.loadScheduleItems({ refreshCourses: false, isCurrent, preview: menu }).then(() => {
        if (isCurrent() && state.menuSchedule === menu) features.studyMaterials.updateStudySchedule();
      }).catch(() => { if (state.menuSchedule === menu) state.menuSchedule = null; });
      features.coreRender.render();
      return;
    }
    if (page === "admin" && state.admin && (!isAdmin() || ["permissions","team","gifts"].includes(state.adminSection))) state.admin = null;
    // Only load the report for the selected management page.
    if (page === "admin" && isAdmin()) {
      if (state.adminSection === "releases") void features.adminReleases.refreshReleaseQueue();
      if (!["users", "gifts", "resets", "storage", "system", "permissions", "team"].includes(state.adminSection)) {
        state.admin = null;
        state.busy = false;
        features.coreRender.render();
        return;
      }
    }
    // Grades and direct Docs entry load their own content.
    if (page === "menu" || page === "grades" || officeDocumentId) { state.busy = false; features.coreRender.render(); return; }
    state.busy = true;
    if (page === "study") { state.studyHistoryLoading = true; state.studyHistoryError = ""; state.studyStatus = ""; }
    if (page === "community") features.communityFeed.communityActions.begin(previousPage === "community");
    features.coreRender.render();
    try {
      if (page === "study") await features.studyHistory.loadStudy(isCurrent, reuseStudyCourses, preview);
      if (page === "community") await features.communityFeed.communityActions.load(isCurrent, reuseCommunityNotices);
      if (page === "classmates") await features.classmatesPage.loadClassmates(isCurrent, classmateChat);
      if (page === "schedule") {
        await features.scheduleCalendar.loadScheduleItems({ isCurrent, preview: scheduleItem ? null : preview });
        if (scheduleItem && isCurrent()) {
          const item = state.scheduleItems.find(row => row.id === scheduleItem);
          const date = item && scheduleCalendarView.buildModel({ items: [item] }).rows[0]?.startDay;
          if (date) { state.scheduleMonth = date.slice(0, 7); state.scheduleSelectedDate = date; }
        }
      }
      if (page === "email") await mailboxView.load({ isCurrent });
      if (page === "tools" && state.tool !== "email") {
        const data = await api("/api/courses");
        if (!isCurrent()) return;
        state.courses = data.courses || [];
        if (state.tool !== "notes" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate")) await creativeTools.load(features.toolsWorkspace.creativeContext());
      }
      if (page === "admin" && canAccessAdminConsole()) {
        if (!isAdmin() || ["permissions","team"].includes(state.adminSection)) {
          const team = await teamWorkspace.get();
          if (!isCurrent() || team.actorId !== state.user.id) return;
          const gifts = !isAdmin() && team.rights.includes("invites") ? await api("/api/admin/membership-gifts") : null;
          if (!isCurrent() || gifts && gifts.actorId !== state.user.id) return;
          state.admin = { ...gifts, team };
          if (!isAdmin() && team.rights.includes("releases")) void features.adminReleases.refreshReleaseQueue();
        } else if (state.adminSection === "gifts") {
          const gifts = await api("/api/admin/membership-gifts");
          if (isCurrent() && gifts.actorId === state.user.id) state.admin = gifts;
        } else if (state.adminSection === "system") {
          const status = adminStatus ?? await api("/api/admin/system-status");
          if (isCurrent()) state.status = status;
        } else {
          const [overview, storageReport] = await Promise.all([
            api("/api/admin/overview"),
            state.adminSection === "storage" ? api("/api/admin/storage").catch(() => null) : null
          ]);
          if (isCurrent()) state.admin = { ...overview, storageReport };
        }
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (page === "classmates" && state.classmateChatOpen && error.status === 404) {
        state.classmateChatOpen = false;
        state.activeClassmateId = "";
        runtime.classmatesSyncQueued = true;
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
        // Preserve the mounted Office editor and the focused chat composer.
        // A history response can arrive between focus and the first input event.
        const sameChat = page === "classmates" && state.classmateChatOpen && !state.classmateProfileOpen &&
          state.activeClassmateId && root.querySelector(".chat-panel")?.dataset.chatId === state.activeClassmateId;
        if (sameChat || (page === "tools" && officeTools.supports(state.tool) && state.toolView !== "generate")) {
          if (sameChat) {
            features.classmatesLive.updateClassmatesLiveView();
            features.coreScroll.keepLatestAfterFontLoad(root.querySelector(".dm-list"));
            requestAnimationFrame(features.classmatesLive.acknowledgeClassmateRead);
          }
          root.querySelector(":scope > .busy")?.remove();
          if (state.toast) {
            root.querySelector(":scope > .toast")?.remove();
            root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(state.toast)}</div>`);
          }
        } else features.coreRender.render();
        if (state.page === "classmates" && runtime.classmatesSyncQueued) void features.classmatesLive.syncClassmatesLive();
      }
    }
  }

  const handlers = new Map();
  function onAction(names, handler) {
    for (const name of [].concat(names)) {
      if (handlers.has(name)) throw new Error("Duplicate action: " + name);
      handlers.set(name, handler);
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
      if (Object.hasOwn(features.studyUploads.studyCourseActions.actions, action)) {
        await features.studyUploads.studyCourseActions.actions[action](button);
        return;
      }
      if (action.startsWith("community-")) return await features.communityFeed.communityActions.run(button);
      if (Object.hasOwn(features.classmatesPage.classmateActions, action)) {
        await features.classmatesPage.classmateActions[action](button);
        return;
      }
      if (Object.hasOwn(features.adminDashboard.adminActions, action)) await features.adminDashboard.adminActions[action](button);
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

  const context = {
    $, MAX_COURSE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, SCHEDULE_COURSE, SCHEDULE_PREFIX, STUDENT_PAGES,
    SUPPORTED_UPLOAD_ACCEPT, VERSION, activeStudyReply, activeStudyTask, adminMembershipPending,
    adminUsage, api, appearanceController, audience, brandMarkHtml, canAccessAdminConsole, chatSpaces,
    cheatsheetCourses, classmateNotifications, classmatePendingMessages, classmateReadPending,
    communityEditor, communityReplies, conversationEditor, courseChats, creativeTools, dailyChecklist,
    directAttachments, dmAttachments, esc, features, feedbackView, formatFileSize, handleAction, initials,
    isAdmin, isGeneralChat, learningLoop, learningStyle, loadPage, mailboxView, mobileNavigation,
    officeTools, onAction, openPlusPlans, pageLabels, practiceDrafts, prepareProfileImage, profile,
    profileSbId, replyPhases, root, runtime, saveWorkspaceProfile, scheduleCalendarView,
    scheduleDraftDisclosure, scheduleImport, scheduleManagement, scheduleManagementUi, scheduleReads,
    scheduleVoiceRecorder, schoolFacts, selectSidebarPage, serverMonitor, setToast, state, storageView,
    studyComposer, studyDrafts, studyModes, studyReplies, studyReplyKey, studySummaries, studyTasks,
    studyThinking, studyThinkingByAccount, teamWorkspace, ui, uploadPreviewUrls, usageView, userActivity
  };
  features.coreText = modules.coreText(context);
  features.accountAuth = modules.accountAuth(context);
  features.coreSidebar = modules.coreSidebar(context);
  features.classmatesBadges = modules.classmatesBadges(context);
  features.studyMaterials = modules.studyMaterials(context);
  features.accountPreferences = modules.accountPreferences(context);
  features.coreShell = modules.coreShell(context);
  features.studyDirectory = modules.studyDirectory(context);
  features.studySummary = modules.studySummary(context);
  features.studyWorkspace = modules.studyWorkspace(context);
  features.scheduleUpcoming = modules.scheduleUpcoming(context);
  features.studyComposer = modules.studyComposer(context);
  features.studyReplies = modules.studyReplies(context);
  features.studySend = modules.studySend(context);
  features.accountProfile = modules.accountProfile(context);
  features.communityFeed = modules.communityFeed(context);
  features.classmatesPage = modules.classmatesPage(context);
  features.mailboxPage = modules.mailboxPage(context);
  features.scheduleDaily = modules.scheduleDaily(context);
  features.schedulePage = modules.schedulePage(context);
  features.scheduleQuick = modules.scheduleQuick(context);
  features.scheduleReview = modules.scheduleReview(context);
  features.scheduleImport = modules.scheduleImport(context);
  features.toolsWorkspace = modules.toolsWorkspace(context);
  features.adminDashboard = modules.adminDashboard(context);
  features.adminReleases = modules.adminReleases(context);
  features.scheduleItems = modules.scheduleItems(context);
  features.studyHistory = modules.studyHistory(context);
  features.scheduleCalendar = modules.scheduleCalendar(context);
  features.classmatesLive = modules.classmatesLive(context);
  features.studyUploads = modules.studyUploads(context);
  modules.coreActions(context);
  modules.studyNavigationActions(context);
  modules.toolsActions(context);
  modules.accountActions(context);
  modules.mailboxActions(context);
  modules.accountSessionActions(context);
  modules.studyChatActions(context);
  modules.accountProfileActions(context);
  modules.scheduleActions(context);
  modules.toolsOfficeActions(context);
  modules.adminActions(context);
  features.coreScroll = modules.coreScroll(context);
  features.scheduleDrafts = modules.scheduleDrafts(context);
  features.accountAvatar = modules.accountAvatar(context);
  features.coreRender = modules.coreRender(context);
  features.coreBoot = modules.coreBoot(context);
  modules.coreEvents(context);
  features.adminMembership = modules.adminMembership(context);
  features.coreActivity = modules.coreActivity(context);
  modules.studyDrop(context);
  modules.coreLanguage(context);

  features.coreBoot.boot();
})();
