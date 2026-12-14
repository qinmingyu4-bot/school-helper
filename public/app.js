(function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;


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
  let scheduleExtractionRequest = null;
  const userActivity = window.StudyBridgeUserActivity;
  const learningStyle = window.StudyBridgeLearningStyle;
  let learningStyleEditor = null;
  let learningStyleTimer = 0;
  let lastInteractionAt = Date.now();
  let activityReport = { userId: "", time: 0, pending: false };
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
  let courseUpload = null;
  const communityReplies = window.StudyBridgeCommunityReplies.createController({ api, getUser: () => state.user, onChange: updateCommunityThread });
  const communityEditor = window.StudyBridgeCommunityEditor.createController({ api, getUser: () => state.user,
    getDefaults: () => profile(), onChange: () => { if (state.page === "community") render(); }, onSaved: updateEditedCommunityPost });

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
      if (input) { input.value = [input.value, prompt, excerpt].filter(Boolean).join("\n\n"); rememberComposer(true); studyComposer.resize(); input.focus(); }
    },
    onScheduleChange: () => loadScheduleItems(false).then(updateStudySchedule)
  });
  const studyComposer = window.StudyBridgeComposer.create({ root });
  const mobileNavigation = window.StudyBridgeMobileNavigation.create({
    navigate: (page) => loadPage(page), selectPage: selectSidebarPage, onWorkspaceShown: resumeStudyWorkspace,
    onWorkspaceHidden: () => dictation.cancel()
  });
  const brandMarkHtml = () => `<span class="sb-brand-symbol" aria-hidden="true"><img class="sb-logo-monochrome" src="/brand/book-bridge-monochrome.svg" width="128" height="72" alt=""><img class="sb-logo-color" src="/brand/book-bridge-color.svg" width="128" height="72" alt=""></span>`;
  const appearanceController = window.StudyBridgeAppearance.createController({
    load: async () => (await api("/api/me/appearance")).appearance,
    save: async (_userId, appearance) => { await api("/api/me/appearance", { method: "PUT", body: appearance }); },
    createSettingsView: (appearance) => window.StudyBridgeSettings.createView({ ...appearance, version: VERSION, pushRequest: api, courseRequest: api, onCoursesChanged: () => loadPage(state.page),
      getUser: () => state.user, getContext: () => ({ courseCount: courseChats.visibleCourses(state.courses).length }),
      learning: {
        snapshot: () => getLearningStyleEditor().saver.snapshot(),
        setDraft: (draft) => {
          getLearningStyleEditor().saver.setDraft(draft);
          for (const key of ["englishTerms", "englishAnswers", "chineseExplanations"]) if ($(key)) $(key).checked = draft[key];
          if ($("customInstruction")) $("customInstruction").value = draft.customInstruction;
        },
        flush: async () => { await settingsProfileSave.catch(() => {}); await getLearningStyleEditor().saver.flush(); }
      },
      saveProfile: (values) => {
        const userId = state.user.id;
        settingsProfileSave = settingsProfileSave.catch(() => {}).then(async () => {
          await getLearningStyleEditor().saver.flush();
          if (state.user?.id !== userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
          const data = await api("/api/me/profile?view=workspace", { method: "PUT", body: values });
          if (state.user?.id !== userId) return;
          state.user = data.user; render();
        });
        return settingsProfileSave;
      },
      loadMembership: async () => {
        const userId = state.user.id, generation = membershipGeneration;
        const membership = (await api("/api/me/membership")).membership;
        if (state.user?.id !== userId || membership.userId !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
        if (generation === membershipGeneration) applyMembership(membership.tier);
        return { ...membership, tier: state.user.membershipTier };
      },
      redeemMembershipInvite: (inviteCode, csrfToken) => {
        const userId = state.user.id;
        const operation = settingsProfileSave.catch(() => {}).then(async () => {
          if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
          const result = await api("/api/me/membership/redeem?view=workspace", { method: "POST", headers: { "x-csrf-token": csrfToken }, body: { userId, inviteCode } });
          if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变更，请重新打开设置。"));
          applyMembership(result.user.membershipTier);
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
            applyMembership(membership.tier);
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
  let membershipGeneration = 0;
  const adminMembershipPending = new Set();
  const emailDraft = {};
  const mailboxView = window.StudyBridgeMailbox.create({ api, getUser: () => state.user,
    onChange: () => { if (state.user && state.page === "email") render(); }, notice: setToast });
  const studyReplies = new Map();
  let deferredStudyReply = null, deferredStudyTasks = false;
  const studySummaries = new Set();
  const studyDrafts = window.StudyBridgeStudyDrafts.create(() => state.user?.id);
  const practiceDrafts = new Map();
  const studyThinkingByAccount = new Map();
  const uploadPreviewUrls = new Map();
  const cheatsheetCourses = new Map();
  let nextStudyReplyId = 0;
  const replyPhases = {
    reading: "读取附件中", preparing: "整合课程资料中", thinking: "思考中",
    searching: "检索中", integrating: "整合中", writing: "正在回答", saving: "保存中"
  };
  const studyReplyKey = (userId = state.user?.id, courseId = state.activeCourseId, conversationId = state.activeConversationId) => courseChats.key(userId, courseId, conversationId || courseChats.DEFAULT_ID);
  const activeStudyReply = () => studyReplies.get(studyReplyKey());
  const studyTasks = window.StudyBridgeStudyTasks?.create({
    request: (path, options) => options?.method ? apiWithTimeout(path, options) : studyRead(path),
    onUncertain: () => { state.studyStatus = "retry"; render(); },
    getContext: () => ({ userId: state.user?.id, courseId: state.activeCourseId, conversationId: state.activeConversationId }),
    visible: () => state.page === "study" && state.mode === "student", onChange: updateStudyTasks, text: (value) => ui.text(value),
    progress: (done, total) => ui.message`已完成 ${done}/${total} 题` });
  const activeStudyTask = () => studyTasks?.active();
  let classmatesPoll = null;
  let classmatesSyncing = false;
  let classmatesSyncQueued = false;
  let classmatesGeneration = 0;
  const classmateNotifications = window.StudyBridgeClassmateNotifications.create({
    getUserId: () => state.user?.id, enabled: () => state.mode !== "admin", hidden: () => document.hidden,
    request: () => api("/api/classmates/unread"), onChange: updateClassmateUnreadDots,
    shouldNotify: (message) => !isClassmateChatVisible(message.chatId), onToast: showClassmateMessageToast,
    onEvent: () => void syncClassmatesLive()
  });
  let pageLoadGeneration = 0;
  let classmateListScroll = 0;
  let classmateListDraft = "";
  let classmateRequestsOpen = false;
  let classmateProfileChatScroll = 0;
  let classmateProfileChatAtBottom = true;
  const classmateReadPending = new Set();
  const classmateMutations = new Set();
  const classmatePendingMessages = new Map();
  const directAttachments = window.StudyBridgeDirectAttachments;
  const dmAttachments = directAttachments.createDrafts({ userId: () => state.user?.id, chatId: () => state.activeClassmateId });
  const communityMutations = new Set();
  let communityEditOpenGeneration = 0;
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

  let scheduleVoiceRequest = null;
  let scheduleQuickRequest = null;
  const scheduleVoiceRecorder = window.StudyBridgeScheduleVoice.createRecorder({
    onState: ({ phase, message }) => { state.scheduleVoicePhase = phase; state.scheduleVoiceMessage = message; updateScheduleVoiceUi(); },
    onAudio: (blob) => transcribeScheduleVoice(new File([blob], `recording.${blob.type.includes("mp4") ? "m4a" : "webm"}`, { type: blob.type }))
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
        else render();
      }
    }, 2600);
  }

  function setPage(page, entryMenu = false) {
    if (page !== "schedule") cancelScheduleVoice();
    if (state.mode !== "admin" && page === "tools" && state.tool === "email") { page = "email"; state.tool = "docs"; localStorage.setItem("studybridge.tool", "docs"); }
    if (state.mode === "admin") page = "admin";
    if (state.mode !== "admin" && !STUDENT_PAGES.includes(page)) page = "study";
    state.page = page;
    document.title = ui.text("学习空间 · StudyBridge");
    if (page !== "classmates") {
      state.classmateChatOpen = false;
      state.classmateProfileOpen = false;
    }
    if (page !== "classmates") stopClassmatesLive();
    if (page !== "tools") creativeTools.stop();
    // A narrow-screen landing is not a new desktop preference or a new history entry.
    if (entryMenu && page === "menu") return;
    localStorage.setItem("studybridge.page", page);
    const sharedFragment = page === "tools" && state.officeEntry?.share ? officeTools.shareFragment(state.officeEntry.share) : "";
    history.replaceState(mobileNavigation.historyState(), "", `/app?page=${encodeURIComponent(page)}&v=${VERSION}${sharedFragment}`);
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(ui.locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function dueText(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const diff = date.getTime() - Date.now();
    if (diff <= 0) return ui.text("已到期");
    const minutes = Math.max(1, Math.ceil(diff / 60000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    if (days > 0) return ui.message`${days}天${restHours}小时`;
    return hours ? ui.message`${hours}小时${minutes % 60}分钟` : ui.message`${minutes}分钟`;
  }

  function formatInlineText(text) {
    let safe = esc(text || "");
    safe = safe.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    safe = safe.replace(/\[(.+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    safe = safe.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>');
    return safe;
  }

  function parseMarkdownTable(lines, start) {
    const header = lines[start];
    const divider = lines[start + 1];
    if (!header || !divider) return null;
    const hasTableShape = (line) => {
      const trimmed = String(line || "").trim();
      return trimmed.startsWith("|") && trimmed.endsWith("|") && (trimmed.match(/\|/g) || []).length >= 2;
    };
    const isDivider = (line) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(String(line || "").trim());
    if (!hasTableShape(header) || !hasTableShape(divider) || !isDivider(divider)) return null;

    const rows = [];
    let index = start;
    while (index < lines.length && hasTableShape(lines[index])) {
      if (!isDivider(lines[index])) {
        rows.push(lines[index].trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      }
      index += 1;
    }
    if (rows.length < 2) return null;
    const head = rows[0];
    const body = rows.slice(1);
    const html = `
      <div class="markdown-table-wrap">
        <table class="markdown-table">
          <thead><tr>${head.map((cell) => `<th>${formatInlineText(cell)}</th>`).join("")}</tr></thead>
          <tbody>${body.map((row) => `<tr>${head.map((_, cellIndex) => `<td>${formatInlineText(row[cellIndex] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>
    `;
    return { html, next: index };
  }

  function formatText(text) {
    const lines = String(text || "").split(/\r?\n/);
    const blocks = [];
    let paragraph = [];
    const flushParagraph = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${paragraph.map(formatInlineText).join("<br>")}</p>`);
      paragraph = [];
    };

    for (let index = 0; index < lines.length; index += 1) {
      const table = parseMarkdownTable(lines, index);
      if (table) {
        flushParagraph();
        blocks.push(table.html);
        index = table.next - 1;
        continue;
      }

      if (!lines[index].trim()) {
        flushParagraph();
        continue;
      }
      paragraph.push(lines[index]);
    }
    flushParagraph();
    return blocks.join("");
  }

  function authHtml(mode) {
    const register = mode === "register";
    const reset = mode === "reset";
    const registerWithCode = register && state.authConfig?.emailVerificationRequired !== false;
    return ui.html`
      <main class="auth-shell auth-entry">
        <header class="auth-header">
          <a class="auth-brand" href="/landing.html" aria-label="StudyBridge 首页">
            ${brandMarkHtml()}
            <span>StudyBridge.</span>
          </a>
          ${ui.selector()}
          <a class="auth-home-link" href="/landing.html">返回首页 <span aria-hidden="true">↗</span></a>
        </header>
        <div class="auth-content">
        <section class="auth-card" aria-labelledby="authTitle">
          <div class="auth-intro">
            <p class="auth-eyebrow">YOUR STUDY, CONNECTED</p>
            <h1 id="authTitle">${reset ? ui.text("重置密码") : register ? ui.text("创建你的学习空间") : ui.text("欢迎回到 StudyBridge")}</h1>
            <p>${reset ? ui.text("使用账号邮箱接收验证码，然后设置新密码。") : register ? ui.text("注册普通账号，填写有效邀请码可成为 Plus 用户。") : ui.text("Google 可直接进入，首次使用将自动创建普通账号。")}</p>
          </div>
          ${reset ? "" : ui.html`<div class="segmented" role="group" aria-label="选择登录或注册">
            <button data-action="auth-tab" data-tab="login" aria-pressed="${!register}" class="${register ? "" : "active"}">登录</button>
            <button data-action="auth-tab" data-tab="register" aria-pressed="${register}" class="${register ? "active" : ""}">注册</button>
          </div>`}
          ${!reset && state.authConfig?.wechatEnabled ? ui.html`
            <button type="button" class="ghost wide" data-action="wechat-login">使用微信继续</button>
            <p class="auth-code-help">首次使用微信会创建账号。已有账号请先按原方式登录，再到设置绑定微信。</p>` : ""}
          ${register ? ui.html`<label>姓名<input id="authName" placeholder="你的名字"></label>` : ""}
          ${register || reset ? '<label>Email<input id="authEmail" type="email" autocomplete="email" placeholder="you@example.com"></label>'
            : ui.html`<label>邮箱或 SB ID<input id="authEmail" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="输入邮箱或 SB ID"></label>`}
          ${reset ? authCodeHtml(true) : ""}
          <label>${ui.text(reset ? "新密码" : "密码")}<input id="authPassword" type="password" autocomplete="${register || reset ? "new-password" : "current-password"}" placeholder="${ui.text(reset ? "8–128 个字符" : "至少 8 位")}"></label>
          ${register || reset ? ui.html`<label>${ui.text(reset ? "确认新密码" : "确认密码")}<input id="authPasswordConfirm" type="password" autocomplete="new-password" placeholder="再输入一次密码"></label>` : ""}
          ${register ? ui.html`
            <label>邀请码（选填）<input id="authInvite" placeholder="有邀请码可成为 Plus 用户" aria-describedby="authInviteHelp"></label><p id="authInviteHelp" class="auth-code-help">留空即可注册普通用户，也可登录后在设置中补填。Plus 享有 4 倍每周 AI 额度。</p>
            ${registerWithCode ? authCodeHtml(false) : ""}
          ` : ""}
          ${reset ? ui.html`
            <button class="primary wide" data-action="confirm-password-reset" ${passwordResetPending ? "disabled" : ""}>保存新密码</button>
            <button class="link-button" data-action="back-to-login">返回登录</button>
          ` : ui.html`
            <button class="primary wide" data-action="${register ? "register" : "login"}" ${register && !state.authConfig ? "disabled" : ""}>${ui.text(register ? "创建账号" : "登录")}</button>
            <div class="or-line"><span>或</span></div>
            <button class="ghost wide auth-google" data-action="google-login" data-auth-mode="${mode}" ${state.googleEnabled ? "" : "disabled"}>使用 Google 继续${state.googleEnabled ? "" : ui.text("待配置")}</button>
            ${register ? "" : ui.html`<button class="link-button" data-action="forgot-password">忘记密码？</button>`}
          `}
          <p class="notice auth-feedback" role="status" aria-live="polite" ${state.toast ? "" : "hidden"}>${esc(ui.text(state.toast))}</p>
        </section>
        <p class="auth-footnote">课程、资料与对话，都在你的学习空间。</p>
        </div>
      </main>
    `;
  }

  function authCodeHtml(reset) {
    return ui.html`<label for="authEmailCode">邮箱验证码</label>
      <div class="inline-fields">
        <input id="authEmailCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" aria-describedby="authCodeHelp" placeholder="输入 6 位验证码">
        <button data-action="send-email-code">发送验证码</button>
      </div>
      <p id="authCodeHelp" class="auth-code-help">${ui.text(reset
        ? "验证码会发送到已注册的邮箱，请查看收件箱或垃圾邮件。"
        : "确认邮箱无误后发送验证码，收取邮件并填写后才能创建账号。")}</p>`;
  }

  let passwordResetPending = false;
  const emailCooldowns = new Map();
  const sendingEmailCodes = new Set();
  const emailCodeKey = (email) => `${state.authMode}:${email}`;
  const authEmail = () => $("authEmail")?.value.trim().toLowerCase() || "";
  function switchAuthMode(mode, { email = "", message = "", focus } = {}) {
    state.authMode = mode;
    state.toast = message;
    root.innerHTML = authHtml(mode);
    $("authEmail").value = email;
    updateEmailCooldown();
    if (focus) $(focus)?.focus();
  }
  let emailCooldownTimer;
  function authMessage(message) {
    const node = root.querySelector(".auth-feedback");
    if (node) { node.textContent = message; node.hidden = !message; }
  }
  function updateEmailCooldown() {
    const button = root.querySelector('[data-action="send-email-code"]');
    if (!button) { clearInterval(emailCooldownTimer); emailCooldownTimer = null; return; }
    const key = emailCodeKey(authEmail());
    const sending = sendingEmailCodes.has(key);
    const seconds = Math.max(0, Math.ceil(((emailCooldowns.get(key) || 0) - Date.now()) / 1000));
    button.disabled = sending || seconds > 0;
    button.textContent = sending ? ui.text("发送中…") : seconds ? ui.message`${seconds} 秒后重发` : ui.text("发送验证码");
    if (seconds > 0 && !emailCooldownTimer) emailCooldownTimer = setInterval(updateEmailCooldown, 1000);
    if (!seconds && emailCooldownTimer) { clearInterval(emailCooldownTimer); emailCooldownTimer = null; }
  }
  function startEmailCooldown(key, seconds) {
    emailCooldowns.set(key, Date.now() + seconds * 1000);
    clearInterval(emailCooldownTimer);
    emailCooldownTimer = null;
    updateEmailCooldown();
  }

  function sidebarHtml(mobileOnly = false) {
    const p = profile();
    const navOrder = ["community", "classmates", "schedule", "study", "grades", "tools", "email"];
    const userNav = navOrder.map((page) => navButton(page)).join("");
    const devSwitch = canManageInvites()
      ? ui.html`<div class="mode-switch">
          <button class="${state.mode === "student" ? "active" : ""}" data-action="mode-student">用户端</button>
          <button class="${state.mode === "admin" ? "active" : ""}" data-action="mode-admin">${ui.text(isAdmin() ? "开发者端" : "Co-admin 工作台")}</button>
        </div>`
      : "";
    return ui.html`
      <aside class="sidebar${mobileOnly ? " mobile-chat-menu" : ""}" data-sidebar-context="${esc(`${state.user.id}:${state.mode}`)}" data-sidebar-page="${esc(state.page)}" data-study-directory="${state.mode === "student" && state.page === "study" && !state.studyMainMenu}">
        <header class="mobile-study-bar"><button type="button" data-mobile-action="menu">‹ 主菜单</button><strong>课程与聊天</strong><button type="button" data-mobile-action="close-panel">返回学习</button></header>
        <header class="side-head">
          <div class="brand-mark">${brandMarkHtml()}</div>
          <div><strong>StudyBridge</strong><span>${esc(state.user.name)} | ${esc(state.user.email)}</span></div>
          ${state.mode === "student" ? dailyChecklist.entry() : ""}
          <button data-action="settings" aria-haspopup="dialog" title="Settings">设置</button>
        </header>
        ${state.mode === "student" && state.page === "study" ? ui.html`<button type="button" class="study-directory-back" data-action="show-main-menu">‹ 主菜单</button>` : ""}
        ${state.mode === "student" ? `
          <button class="profile-card ${state.page === "profile" ? "active" : ""}" data-page="profile">
            <div class="cover" style="${p.backgroundUrl ? `background-image:url('${esc(p.backgroundUrl)}')` : ""}">
              ${profileAvatarHtml(p)}
            </div>
            <div class="profile-card-info">
              <h3>${esc(state.user.name)}</h3>
              <p>${esc([p.school, p.major].filter(Boolean).join(" · ") || ui.text("完善学校和专业"))}</p>
              <span class="membership-badge" data-current-membership data-membership="${esc(state.user.membershipTier || "standard")}">${ui.membershipLabel(state.user.membershipTier)}</span>
              <strong>SB ID: ${esc(profileSbId() || ui.text("未设置"))}</strong>
            </div>
            <span class="profile-card-arrow" aria-hidden="true">↗</span>
          </button>
          <button type="button" class="plans-entry" data-action="plus-plans"><strong>${ui.text("StudyBridge 会员")}</strong><span>${ui.text("查看套餐")} ›</span></button>
          ${usageView.disclosureHtml()}
          ${storageView?.button() || ""}
          <nav class="side-nav">${userNav}</nav>
        ` : ""}
        ${ui.selector()}
        ${state.mode === "student" ? ui.html`<button type="button" class="feedback-link" data-action="open-feedback">反馈问题</button>` : ""}
        ${devSwitch}
        ${state.mode === "admin" && isAdmin() ? adminSideHint() : state.page === "study" ? studySidebarHtml() : ""}
      </aside>
    `;
  }

  // Keep the main icons self-contained: external <use> references can briefly
  // lose their painted SVG instance when route renders replace the sidebar.
  // Match the existing Lucide-derived symbols; retain the sprite for old clients.
  const navIconPaths = Object.freeze({
    community: '<path d="M21 15a2 2 0 0 1-2 2H7l-5 4V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2z"/><path d="M7 7h10M7 11h6"/>',
    classmates: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
    schedule: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h2M14 14h2"/>',
    study: '<path d="M12 7v14M3 3h3a6 6 0 0 1 6 3 6 6 0 0 1 6-3h3v16h-3a6 6 0 0 0-6 2 6 6 0 0 0-6-2H3z"/>',
    grades: '<path d="M4 20h16M7 16v-5M12 16V5M17 16V8"/>',
    tools: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M17.5 14v7"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'
  });

  function scheduleSubtitle(fallback) {
    const due = nextDue();
    return due ? ui.message`${due.title} · 还有 ${dueText(due.startsAt)}` : ui.text(fallback);
  }

  function navButton(page) {
    const [, title, sub] = pageLabels[page];
    const active = state.page === page ? "active" : "";
    return `
      <button class="nav-card ${active}" data-page="${page}" ${active ? 'aria-current="page"' : ""}>
        <span aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">${navIconPaths[page]}</svg></span>
        <b>${esc(ui.text(title))}${page === "classmates" ? classmateUnreadDot() : ""}</b>
        <small>${esc(page === "schedule" ? scheduleSubtitle(sub) : ui.text(sub))}</small>
      </button>
    `;
  }

  function classmateUnreadDot() {
    return `<i class="classmate-unread-dot" data-classmates-unread role="img" aria-label="${esc(ui.text("有未读消息"))}" ${classmateNotifications.hasUnread() ? "" : "hidden"}></i>`;
  }

  function isClassmateChatVisible(chatId) {
    if (state.page !== "classmates" || !state.classmateChatOpen || state.classmateProfileOpen
      || state.activeClassmateId !== chatId || document.querySelector("dialog[open]")) return false;
    const mobile = mobileNavigation.snapshot();
    return !(mobile.active && (mobile.view !== "page" || mobile.panel))
      && root.querySelector(".chat-panel")?.dataset.chatId === chatId;
  }

  function showClassmateMessageToast(message) {
    document.querySelector(".classmate-message-toast")?.remove();
    if (!message) return;
    const toast = document.createElement("aside");
    toast.className = "classmate-message-toast";
    toast.innerHTML = `<div role="status" aria-live="polite" aria-atomic="true"><strong>${esc(ui.text("同学新消息"))}</strong><p>${esc(ui.text("你收到了一条新消息，可前往「同学」查看。"))}</p></div><button type="button" aria-label="${esc(ui.text("关闭消息提醒"))}">×</button>`;
    toast.querySelector("button").addEventListener("click", () => classmateNotifications.dismissToast());
    document.body.append(toast);
  }

  function updateClassmateUnreadDots() {
    root.querySelectorAll("[data-classmates-unread]").forEach((dot) => {
      dot.hidden = !classmateNotifications.hasUnread();
      dot.setAttribute("aria-label", ui.text("有未读消息"));
    });
    root.querySelectorAll('[data-mobile-action="menu"]').forEach((button) => {
      button.setAttribute("aria-label", ui.text(classmateNotifications.hasUnread() ? "返回主菜单，有同学未读消息" : "返回主菜单"));
    });
  }

  function courseMaterials() {
    return state.docs.filter((doc) =>
      String(doc.type || "").toLowerCase() !== "schedule" &&
      !String(doc.title || "").startsWith(SCHEDULE_PREFIX) &&
      !String(doc.title || "").startsWith("[SCHEDULE ITEM]"));
  }

  function studyMaterialListHtml() {
    const materials = courseMaterials();
    const status = state.studyDocsError ? ui.html`<p class="muted" role="status">课程资料暂时无法刷新，聊天仍可使用。<button data-action="retry-study-materials">重试加载</button></p>`
      : state.studyDocsLoading && !materials.length ? ui.html`<p class="muted" role="status">正在加载课程资料…</p>` : "";
    return status + (materials.length ? materials.map(doc => `
      <div class="study-material-entry">
        <button type="button" class="study-material-open" data-action="open-study-material" data-id="${esc(doc.id)}"><b>${esc(doc.title)}</b><small>${esc(doc.blankNote ? ui.text("空白笔记") : doc.type || "Note")}</small></button>
        <button type="button" class="study-side-icon study-material-delete" data-action="delete-study-material" data-id="${esc(doc.id)}"
          aria-label="${esc(ui.message`删除课程资料：${doc.title}`)}" title="${esc(ui.text("删除课程资料"))}"><svg aria-hidden="true"><use href="/classmates-icons.svg#trash"></use></svg></button>
      </div>`).join("")
      : status ? "" : ui.html`<p class="muted">暂无课程资料</p>`);
  }
  function updateStudyMaterials() {
    const section = root.querySelector(".study-materials");
    if (!section) return;
    const count = courseMaterials().length;
    for (const badge of root.querySelectorAll("[data-material-count]")) badge.textContent = count;
    section.querySelector(".section-title span").textContent = count;
    const list = section.querySelector(".study-material-list");
    const scrollTop = list.scrollTop;
    list.innerHTML = studyMaterialListHtml();
    list.scrollTop = scrollTop;
  }
  function updateStudySchedule() {
    const menuLabel = root.querySelector('.side-nav [data-page="schedule"] small');
    if (menuLabel) menuLabel.textContent = scheduleSubtitle(pageLabels.schedule[2]);
    syncDailyEntries();
    const banner = root.querySelector(".study-workspace > :is(.study-upcoming, .deadline-banner)");
    if (banner) banner.outerHTML = upcomingBanner();
    refreshStudyDailyIfIdle();
  }

  function studyMaterialsDialogHtml() {
    return ui.html`<dialog id="courseMaterials" data-doc-dropzone="true" closedby="any" class="side-section study-materials" aria-labelledby="courseMaterialsLabel" data-owner="${esc(state.user.id)}" data-course="${esc(state.activeCourseId)}" data-lang="${ui.getLanguage()}">
        <div class="section-title"><b id="courseMaterialsLabel">课程资料</b><span aria-live="polite">${courseMaterials().length}</span><button type="button" data-action="close-course-materials">关闭</button></div>
        <textarea id="docText" aria-label="课程资料内容" rows="3" placeholder="粘贴课程大纲、笔记或作业要求"></textarea>
        <div class="study-material-row">
          <input id="docTitle" aria-label="资料标题" placeholder="资料标题（选填）">
          <button class="study-side-icon" data-action="save-doc" title="保存课程资料" aria-label="保存课程资料"><svg aria-hidden="true"><use href="/classmates-icons.svg#save"></use></svg></button>
        </div>
        <p class="muted">选择文件或拖入此窗口，即可上传到当前课程。</p>
        <div class="study-material-row study-file-row">
          <input id="docFile" type="file" aria-label="选择课程资料文件" aria-describedby="courseUploadStatus" accept="${SUPPORTED_UPLOAD_ACCEPT}" multiple>
        </div>
        <div class="study-material-list">${studyMaterialListHtml()}</div>
        <p class="muted">课程资料每个文件最多 50 MB，多文件逐个上传。较大 PDF 优先使用提取文字；扫描件建议拆分或先做文字识别。</p>
        <p id="courseUploadStatus" class="muted" role="status" aria-live="polite"></p>
      </dialog>`;
  }

  function studySidebarHtml() {
    const courses = courseChats.visibleCourses(state.courses);
    return ui.html`
      <section class="side-section study-course-directory" data-doc-dropzone="true">
        <div class="directory-heading"><b>课程与聊天</b></div>
        <button class="course-item directory-main-chat ${isGeneralChat() ? "active" : ""}" data-action="select-course" data-id="${chatSpaces.general.id}" ${isGeneralChat() ? 'aria-current="page"' : ""}>
          <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H9l-5 2 1.2-4.5A7.5 7.5 0 0 1 11.5 4h1a7.5 7.5 0 0 1 7.5 7.5Z"/><path d="M9 10h7m-7 3h4"/></svg></i>
          <b>${ui.text(chatSpaces.general.name)}</b><small>${ui.text(chatSpaces.general.term)}</small>
        </button>
        ${state.mode === "student" ? usageView.disclosureHtml() : ""}
        <div class="directory-section-title"><b>我的课程</b><button type="button" data-action="add-course"><i aria-hidden="true">＋</i>新增课程</button></div>
        <div class="course-list">
          ${courses.length ? courses.map(courseFolderHtml).join("") : ui.html`<p class="muted">还没有课程。导入课表可自动添加，也可点击新增。</p>`}
        </div>
      </section>
      <details class="side-section study-preferences"><summary class="section-title"><b>学习偏好</b><span data-learning-style-status role="status">${learningStyleStatus()}</span></summary>
        <p class="study-preference-scope">用于课程学习、作业和考试；日常问题按提问语言自然回答。</p>
        <div class="study-preference-options">
          ${prefBox("englishTerms", ui.text("保留英文术语"))}
          ${prefBox("englishAnswers", ui.text("英文作答 / 草稿"))}
          ${prefBox("chineseExplanations", ui.text("中文解释解题思路"))}
        </div>
        <p hidden data-learning-style-summary>${esc(learningStyle.summary(getLearningStyleEditor().saver.snapshot().draft))}</p>
        <label class="study-instruction-label" for="customInstruction">自定义要求<span>选填</span></label>
        <textarea id="customInstruction" maxlength="500" rows="3" placeholder="例如：先给英文答案，再用中文解释">${esc(getLearningStyleEditor().saver.snapshot().draft.customInstruction)}</textarea>
        <div class="study-preference-footer"><small class="muted">本次提问的要求优先</small><button class="study-side-icon" data-action="save-prefs" title="保存偏好" aria-label="保存偏好"><svg aria-hidden="true"><use href="/classmates-icons.svg#save"></use></svg></button></div>
      </details>
    `;
  }

  function studyCourseDialog({ title, description, submitLabel, askName = false, destructive = true, submit }) {
    if (document.querySelector(".study-course-dialog[open]")) return Promise.resolve(null);
    const opener = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "study-course-dialog";
    dialog.setAttribute("aria-labelledby", "studyCourseDialogTitle");
    dialog.setAttribute("aria-describedby", "studyCourseDialogDescription");
    dialog.innerHTML = ui.html`
      <form novalidate>
        <header>
          <h2 id="studyCourseDialogTitle">${esc(title)}</h2>
          <p id="studyCourseDialogDescription">${esc(description)}</p>
        </header>
        ${askName ? ui.html`<label>课程名称<input name="courseName" maxlength="120" placeholder="例如 ECO101" aria-describedby="studyCourseDialogError" required autofocus></label>` : ""}
        <p id="studyCourseDialogError" class="study-dialog-error" role="alert" hidden></p>
        <footer>
          <button type="button" data-study-dialog-cancel ${askName ? "" : "autofocus"}>取消</button>
          <button type="submit" class="${askName || !destructive ? "study-dialog-primary" : "study-dialog-danger"}">${esc(submitLabel)}</button>
        </footer>
      </form>
    `;
    const form = dialog.querySelector("form");
    const nameField = form.elements.namedItem("courseName");
    const errorMessage = dialog.querySelector(".study-dialog-error");
    const cancelButton = dialog.querySelector("[data-study-dialog-cancel]");
    const submitButton = dialog.querySelector('button[type="submit"]');
    let result = null;
    let pending = false;
    const showError = (message) => {
      errorMessage.hidden = !message;
      errorMessage.textContent = message;
    };
    nameField?.addEventListener("input", () => { nameField.removeAttribute("aria-invalid"); showError(""); });
    cancelButton.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (pending) return;
      const name = nameField?.value.trim();
      if (askName && !name) {
        nameField.setAttribute("aria-invalid", "true");
        showError(ui.text("请输入课程名称。"));
        nameField.focus();
        return;
      }
      showError("");
      pending = cancelButton.disabled = submitButton.disabled = true;
      if (nameField) nameField.readOnly = true;
      form.setAttribute("aria-busy", "true");
      try {
        result = await submit(name);
        dialog.close();
      } catch (error) {
        showError(ui.text(error.message));
        if (error.status === 401) {
          const loginLink = document.createElement("a");
          loginLink.href = "/login?page=study";
          loginLink.textContent = ui.text("重新登录");
          errorMessage.replaceChildren(ui.text("登录状态已失效。"), " ", loginLink);
        }
      } finally {
        pending = cancelButton.disabled = submitButton.disabled = false;
        if (nameField) nameField.readOnly = false;
        form.removeAttribute("aria-busy");
      }
    });
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        dialog.remove();
        if (opener?.isConnected) opener.focus({ preventScroll: true });
        resolve(result);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  function prefBox(key, label) {
    const checked = getLearningStyleEditor().saver.snapshot().draft[key] ? "checked" : "";
    return `<label class="check"><input id="${key}" type="checkbox" ${checked}>${esc(label)}</label>`;
  }

  function getLearningStyleEditor() {
    if (!learningStyleEditor || learningStyleEditor.userId !== state.user.id) {
      learningStyleEditor?.saver.dispose();
      clearTimeout(learningStyleTimer);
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
          if (summary) summary.textContent = learningStyle.summary(learningStyleEditor.saver.snapshot().draft);
          appearanceController.refreshLearning();
        }
      });
      learningStyleEditor = { userId, saver };
    }
    return learningStyleEditor;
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
    clearTimeout(learningStyleTimer);
    learningStyleTimer = setTimeout(() => void editor.saver.flush().catch(() => {}), 400);
  }

  const adminUsage = globalThis.StudyBridgeAdminUsage.create({
    api, root, getAdmin: () => state.user && state.mode === "admin" && isAdmin() ? state.user.id : null
  });

  function adminSideHint() {
    return ui.html`<section class="side-section"><p class="muted">在开发者端查看使用概况和管理用户。</p></section>`;
  }

  function shellHtml(content) {
    const fullChat = state.mode !== "admin" && state.page === "classmates" && state.classmateChatOpen;
    const admin = state.mode === "admin";
    const mobileDaily = admin || (state.page === "schedule" && state.dailyView === "today") ? "<span></span>" : headerDailyEntry();
    return ui.html`
      <div class="app-shell${fullChat ? " classmate-chat-shell" : ""}${admin ? " admin-shell" : ""}">
        ${sidebarHtml(fullChat)}
        <main class="workspace${state.mode !== "admin" && state.page === "study" ? " study-workspace" : state.page === "grades" ? " grades-workspace" : ""}${state.mode !== "admin" && state.page === "classmates" ? " classmates-workspace" : ""}${fullChat ? " classmate-chat-workspace" : ""}${admin ? " admin-workspace" : ""}" id="workspace" data-course-id="${esc(state.activeCourseId)}" data-conversation-id="${esc(state.activeConversationId)}">
          <header class="mobile-page-bar">${!admin && state.page === "study" ? ui.html`<button type="button" data-mobile-action="study-panel" aria-expanded="false">‹ 课程与聊天</button><strong>学习</strong>${!isGeneralChat() && state.activeCourseId ? ui.html`<button type="button" data-action="show-course-materials" aria-haspopup="dialog">课程资料</button>` : "<span></span>"}` : `<button type="button" data-mobile-action="menu" aria-label="${esc(ui.text(classmateNotifications.hasUnread() ? "返回主菜单，有同学未读消息" : "返回主菜单"))}">${esc(ui.text("‹ 主菜单"))}${classmateUnreadDot()}</button><strong>${esc(ui.text(admin && !isAdmin() ? "Co-admin 工作台" : pageLabels[state.page]?.[1] || "StudyBridge"))}</strong>${mobileDaily}`}</header>
          ${content}
        </main>
      </div>
    `;
  }

  function headerDailyEntry() {
    return dailyChecklist.entry("", { study: state.page !== "schedule" });
  }

  function pageHeader(kicker, title, subtitle, back = true, action = "") {
    return `
      <header class="page-header">
        <div><h1 title="${esc(subtitle || title)}" aria-describedby="pageDescription">${esc(title)}</h1><p id="pageDescription">${esc(subtitle)}</p></div>
        ${state.mode === "student" ? headerDailyEntry() : action}
        ${back && state.page !== "study" ? ui.html`<button data-page="study">返回学习</button>` : ""}
      </header>
    `;
  }

  function routeHtml() {
    if (!state.user) return authHtml(state.authMode);
    if (state.mode === "admin" && canManageInvites()) return shellHtml(adminPage());
    const pages = {
      menu: () => ui.html`<header class="page-header"><h1>主导航</h1>${headerDailyEntry()}</header>`,
      study: studyPage,
      grades: () => `<div id="grade-module" data-user-id="${esc(state.user.id)}" aria-label="${esc(ui.text("成绩规划"))}">${headerDailyEntry()}</div>`,
      community: communityPage,
      classmates: classmatesPage,
      schedule: schedulePage,
      tools: toolsPage,
      email: emailPage,
      profile: profilePage
    };
    return shellHtml((pages[state.page] || studyPage)());
  }

  function courseFolderHtml(course) {
    const open = Boolean(state.expandedCourses[course.id]);
    const rows = state.courseConversations[course.id] ?? [{ id: "default", title: ui.text("默认对话") }];
    const failed = state.courseConversationErrors[course.id];
    const pending = courseFolderLoads.has(course.id);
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
    if (rename && state.renamingConversation?.courseId === courseId) state.renamingConversation.title = rename.value;
    // Preserve an in-progress rename and its caret when a background refresh returns.
    if (rename && focused === rename && state.expandedCourses[courseId]) return;
    const template = document.createElement('template');
    template.innerHTML = courseFolderHtml(course);
    const next = template.content.firstElementChild;
    folder.replaceWith(next);
    if (restoreToggle) next.querySelector('[data-action="toggle-course"]').focus({preventScroll:true});
  }

  function studyHistoryPending() {
    return state.studyHistoryLoading && state.studyHistoryKey !== studyReplyKey();
  }

  function onboardingHtml() {
    if (state.messages.length || state.page !== "study" || studyHistoryPending() || state.studyHistoryError) return "";
    const hasCourse = !isGeneralChat() && state.courses.some((c) => c.id === state.activeCourseId);
    const hasDocs = hasCourse && courseMaterials().some(doc => !doc.blankNote);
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

  function canSummarizeStudyChat() {
    return state.activeCourseId && !studySendBlocked() && !studyHistoryPending() && !activeStudyReply() && !activeStudyTask()
      && state.messages.some((message) => message.id && typeof message.content === "string" && message.content.trim());
  }

  function studySummaryButtonState() {
    const pending = studySummaries.has(studyReplyKey());
    return { pending, disabled: pending || !canSummarizeStudyChat(), label: ui.text(pending ? "正在总结…" : "总结成文档") };
  }

  function updateStudySummaryButton() {
    const button = root.querySelector('[data-action="summarize-study-chat"]');
    if (!button) return;
    const { pending, disabled, label } = studySummaryButtonState();
    button.disabled = disabled;
    button.textContent = label;
    button.setAttribute("aria-busy", String(pending));
  }

  async function summarizeStudyChat() {
    const key = studyReplyKey();
    if (studySummaries.has(key) || !canSummarizeStudyChat()) return;
    const userId = state.user.id, courseId = state.activeCourseId, conversationId = state.activeConversationId;
    const generation = pageLoadGeneration;
    const isCurrent = () => state.page === "study" && generation === pageLoadGeneration && studyReplyKey() === key;
    studySummaries.add(key);
    updateStudySummaryButton();
    let project;
    try {
      ({ project } = await api(`/api/courses/${encodeURIComponent(courseId)}/chat-summary`, {
        method: "POST", body: { ownerId: userId, conversationId, language: ui.getLanguage() }
      }));
      if (!/^office_[\w-]{1,80}$/.test(project?.id || "")) throw new Error(ui.text("聊天总结暂未完成，请重试。"));
      officeTools.invalidate(userId);
    } catch (error) {
      if (isCurrent()) {
        const message = ui.text(error.message);
        setToast(message);
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(message)}</div>`);
      }
      return;
    } finally {
      studySummaries.delete(key);
      if (state.page === "study" && studyReplyKey() === key) updateStudySummaryButton();
    }
    if (isCurrent() && !activeStudyReply() && !activeStudyTask()) {
      await loadPage("tools", { officeDocumentId: project.id });
    }
  }

  const newDailyOptions = (courseId = "") => ({ filter: "all", completedOpen: false, pastOpen: false, courseId, notice: "", undo: null });
  let scheduleDailyOptions = newDailyOptions();
  let studyDaily = null;
  const dailyWrites = new Set();

  function syncDailyEntries(scope = root) {
    if (!state.user || state.mode !== "student") return;
    const pending = dailyChecklist.hasPendingDeadline(state.scheduleItems);
    for (const entry of scope.querySelectorAll(".daily-entry")) {
      entry.toggleAttribute("data-pending-ddl", pending);
      if (entry.dataset.action === "daily-study-open") entry.setAttribute("aria-expanded", String(Boolean(currentStudyDaily())));
      if (pending) entry.setAttribute("aria-label", ui.getLanguage() === "en" ? "Today's checklist, unfinished deadlines" : "今日清单，有未完成的 DDL");
      else entry.removeAttribute("aria-label");
    }
  }

  // A direct visit to another workspace may never mount Study or Calendar.
  // Share their last successful read and never delay or repaint the current editor.
  let dailyPreviewRequest = null;
  function refreshDailyPreview() {
    if (state.page === "menu" && state.menuSchedule) return;
    if (!state.user || state.mode !== "student" || dailyWrites.has(state.user.id)
      || Date.now() - (state.scheduleLoadedAt || 0) < 30000) return;
    const generation = pageLoadGeneration;
    if (dailyPreviewRequest === generation) return;
    dailyPreviewRequest = generation;
    const userId = state.user.id;
    const current = () => generation === pageLoadGeneration && state.user?.id === userId && !dailyWrites.has(userId);
    void loadScheduleItems(false, false, current).then(() => {
      if (current()) updateStudySchedule();
    }).catch(() => { /* Keep the last successful data. The panel also offers manual refresh. */ })
      .finally(() => { if (dailyPreviewRequest === generation) dailyPreviewRequest = null; });
  }

  function dailyCourses() {
    return state.courses.length ? state.courses : state.scheduleCourses || [];
  }

  function dailyPanelKey() {
    return JSON.stringify([state.user?.id, state.page, state.page === "study" ? studyReplyKey() : ""]);
  }

  function dailyTrigger() {
    return [...root.querySelectorAll('[data-action="daily-study-open"]')].find(button => button.getClientRects().length);
  }

  function currentStudyDaily() {
    return studyDaily && state.user && state.mode === "student" && studyDaily.key === dailyPanelKey()
      ? studyDaily : null;
  }

  function syncStudyDaily() {
    if (!studyDaily) return;
    if (!currentStudyDaily()) {
      studyDaily.panel.remove();
      studyDaily = null;
      return;
    }
    const { panel } = studyDaily;
    const workspace = root.querySelector(".study-workspace") || root;
    if (panel.parentNode !== workspace) workspace.append(panel);
    syncDailyEntries();
  }

  function showStudyDaily() {
    const session = currentStudyDaily();
    if (!session) return;
    const { panel, timeline, options } = session;
    const scroll = panel.scrollTop;
    panel.classList.toggle("is-timeline", timeline);
    panel.innerHTML = dailyChecklist.panelHeader(timeline) + dailyChecklist.render(state.scheduleItems, dailyCourses(), { ...options, compact: !timeline });
    panel.scrollTop = scroll;
    syncStudyDaily();
  }

  function handleStudyDaily(action, courseId) {
    const session = currentStudyDaily();
    if (action === "daily-study-open") {
      if (!state.user || state.mode !== "student" || state.page === "schedule") return;
      if (session) { handleStudyDaily("daily-study-close"); return; }
      const panel = document.createElement("dialog");
      panel.className = "daily-study-panel";
      panel.setAttribute("aria-labelledby", "dailyStudyTitle");
      panel.open = true;
      studyDaily = { key: dailyPanelKey(), panel, timeline: false, options: newDailyOptions(courseId) };
      showStudyDaily();
      refreshDailyPreview();
      panel.querySelector("h2")?.focus({ preventScroll: true });
      return;
    }
    if (!session) return;
    if (action === "daily-study-close") {
      session.panel.remove();
      studyDaily = null;
      syncDailyEntries();
      dailyTrigger()?.focus({ preventScroll: true });
      return;
    }
    if (action === "daily-study-full" || action === "daily-study-side") {
      session.timeline = action === "daily-study-full";
      if (session.timeline) session.options.filter = "all";
      session.panel.scrollTop = 0;
      showStudyDaily();
      session.panel.querySelector(session.timeline ? "h2" : '[data-action="daily-study-full"]')?.focus({ preventScroll: true });
    }
  }

  function refreshStudyDailyIfIdle() {
    const session = currentStudyDaily();
    if (session && !dailyWrites.has(state.user.id) && !session.panel.querySelector(".daily-add details[open], .daily-item-actions[open], input:focus, select:focus")) showStudyDaily();
  }

  async function handleDailyAction(button) {
    const { action } = button.dataset;
    if (action.startsWith("daily-study-")) { handleStudyDaily(action, button.dataset.course); return; }
    if (action === "daily-open") {
      if (button.closest(".side-head") && mobileNavigation.enter("schedule") === null) return;
      scheduleDailyOptions = newDailyOptions(button.dataset.course);
      await loadPage("schedule", { scheduleView: "today" });
      if (state.page === "schedule" && state.dailyView === "today") $("dailyTimelineTitle")?.focus({ preventScroll: true });
      return;
    }
    if (action === "daily-back") {
      state.dailyView = "calendar";
      render();
      [...root.querySelectorAll(".workspace .daily-entry")].find(entry => entry.getClientRects().length)?.focus();
      return;
    }
    const study = currentStudyDaily();
    const userId = state.user?.id, generation = pageLoadGeneration;
    const isCurrent = () => state.user?.id === userId && generation === pageLoadGeneration
      && (study ? currentStudyDaily() === study : state.page === "schedule" && state.dailyView === "today");
    if (!userId || !isCurrent()) return;
    const options = study ? study.options : scheduleDailyOptions;
    const paint = study ? showStudyDaily : render;
    if (action === "daily-filter") {
      if (!["all", "tasks", "events"].includes(button.dataset.filter)) return;
      options.filter = button.dataset.filter;
      paint();
      root.querySelector('.daily-filters [aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    if (dailyWrites.has(userId)) return;
    dailyWrites.add(userId);
    state.dailyWriteRevision++;
    try {
      await dailyChecklist.handle(button, { state, courses: dailyCourses(), api, isCurrent: () => state.user?.id === userId,
        reload: (current) => {
          // Older reads may have started while the write was in flight.
          state.dailyWriteRevision++;
          return loadScheduleItems(false, false, current);
        },
        renderPage: ({ item } = {}) => {
          syncDailyEntries();
          if (!isCurrent()) {
            if (currentStudyDaily()) { updateStudySchedule(); showStudyDaily(); }
            else if (state.page === "study") updateStudySchedule();
            else if (state.page === "schedule" && state.dailyView === "today") render();
            return;
          }
          options.notice = "";
          options.undo = null;
          if (item && (action === "daily-toggle" || action === "daily-progress")) {
            const saved = state.scheduleItems.find(row => row.docId === item.docId && row.courseId === item.courseId);
            if (saved?.completedAt && !item.completedAt) {
              options.completedOpen = true;
              options.undo = saved;
              options.notice = ui.getLanguage() === "en" ? "Moved to Completed." : "已移到底部的「已完成」。";
            } else if (saved && item.completedAt && !saved.completedAt) {
              if (options.filter === "events") options.filter = "all";
              options.notice = ui.getLanguage() === "en" ? "Moved back to your tasks." : "已移回待办。";
            }
          }
          if (study) updateStudySchedule();
          paint();
          const board = $("dailyChecklist");
          const controls = board?.querySelectorAll('button[data-action="daily-toggle"]') || [];
          const itemControl = item && [...controls].find(control => control.dataset.doc === item.docId && control.dataset.course === item.courseId);
          const focus = options.notice ? board?.querySelector(".daily-notice button") || board?.querySelector('.daily-notice [role="status"]')
            : itemControl || board?.querySelector('[data-action="daily-refresh"]');
          focus?.focus({ preventScroll: true });
        }
      });
    } catch (error) {
      if (!isCurrent()) return;
      const notice = $("dailyChecklist")?.querySelector(".daily-notice");
      if (notice) {
        notice.hidden = false;
        notice.querySelector('[role="status"]').textContent = error.message;
      }
    } finally {
      dailyWrites.delete(userId);
    }
  }

  function isStudyToolPreviewCurrent(dialog) {
    return state.user && state.page === "study" && state.mode === "student"
      && dialog.dataset.studyContext === studyReplyKey();
  }

  function openStudyToolPreview(button) {
    if (!state.user || state.page !== "study" || state.mode !== "student" || $("studyToolPreview")) return;
    const course = state.courses.find((item) => item.id === button.dataset.id);
    if (!course || course.id !== state.activeCourseId) return;

    const dialog = document.createElement("dialog");
    dialog.id = "studyToolPreview";
    dialog.className = "study-tool-preview";
    dialog.dataset.studyContext = studyReplyKey();
    dialog.setAttribute("aria-labelledby", "studyToolPreviewTitle");
    dialog.setAttribute("aria-describedby", "studyToolPreviewDescription");

    dialog.innerHTML = ui.html`
      <header class="dialog-heading">
        <h2 id="studyToolPreviewTitle">课堂笔记</h2>
      </header>
      <div class="dialog-body">
        <strong>${esc(course.name)}</strong>
        <p id="studyToolPreviewDescription">打开本课程的笔记，或新建笔记、批注资料。</p>
      </div>
      <form class="dialog-footer" method="dialog">
        <button type="submit" value="cancel" autofocus>取消</button>
        <button type="button" class="primary" data-action="open-course-notes" data-id="${esc(course.id)}">进入课堂笔记</button>
      </form>
    `;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  function studyPage() {
    const course = isGeneralChat() ? chatSpaces.general : state.courses.find((item) => item.id === state.activeCourseId);
    const conversation = state.courseConversations[state.activeCourseId]?.find((item) => item.id === state.activeConversationId);
    const courseName = isGeneralChat() ? ui.text(chatSpaces.general.name) : course?.name;
    const summary = studySummaryButtonState();
    const chatTitle = conversation?.title || courseName || ui.text("请选择课程");
    return `
      <header class="page-header">
        <div class="study-heading-row">
          <div class="course-chat-heading">${!isGeneralChat() ? `<small>${esc(courseName || ui.text("请选择课程"))}${ui.text(" · 课程资料共享")}</small>` : ""}<h1 title="${esc(chatTitle)}">${esc(chatTitle)}</h1></div>
          ${dailyChecklist.entry(course?.id, { study: true })}
          ${course ? ui.html`<button type="button" class="study-actions-toggle" aria-controls="studyChatActions" aria-expanded="false" aria-label="对话操作" title="对话操作">···</button>` : ""}
        </div>
        ${course ? ui.html`<div id="studyChatActions" class="course-chat-actions">
          ${!isGeneralChat() ? ui.html`<button class="desktop-course-materials" type="button" data-action="show-course-materials" aria-haspopup="dialog">课程资料 <span data-material-count>${courseMaterials().length}</span></button><button type="button" data-action="pick-course-file" aria-haspopup="dialog">上传资料</button><button data-action="learning-open">学习清单 · 练习</button><button data-action="preview-course-notes" data-id="${esc(course.id)}" aria-haspopup="dialog">课堂笔记</button><button data-action="new-conversation" data-id="${esc(course.id)}">＋ 新对话</button>${courseHistoryPicker(course.id)}` : ""}
          <button type="button" data-action="summarize-study-chat" title="总结当前聊天并存入 SB Docs" aria-live="polite" aria-busy="${summary.pending}" ${summary.disabled ? "disabled" : ""}>${summary.label}</button>
        </div>` : ""}
      </header>
      ${upcomingBanner()}
      <section class="chat-area">
        <div class="messages" id="messages">
          ${state.studyHistoryError ? ui.html`<p class="course-chat-status" role="status">聊天记录暂时无法刷新，已显示的记录会保留。<button data-action="retry-study">重试加载</button></p>` : studyHistoryPending() ? ui.html`<p class="course-chat-status" role="status">正在加载聊天记录…</p>` : ""}${onboardingHtml()}${state.messages.length ? state.messages.map(messageHtml).join("") : studyHistoryPending() || state.studyHistoryError ? "" : `<div class="message ai"><b>AI</b><div>${isGeneralChat() ? ui.text("你好，有什么想问的？") : ui.text("欢迎回来。先保存课程资料，然后问我预习、复习、deadline、作业要求或模拟考试。")}</div></div>`}
        </div>
      </section>
      ${composerHtml()}
      ${course && !isGeneralChat() ? studyMaterialsDialogHtml() : ""}
    `;
  }

  const upcomingTypes = { ALL: "全部类型", DDL: "DDL", LEC: "Lecture", TUT: "Tutorial", EVENT: "活动 / 会议" };
  const upcomingKey = () => "studybridge.upcomingType." + state.user.id;
  function upcomingBanner(selected) {
    if (!selected) {
      try { selected = localStorage.getItem(upcomingKey()); } catch { /* Storage unavailable. */ }
    }
    if (!Object.hasOwn(upcomingTypes, selected)) selected = "ALL";
    const [due, ...later] = upcomingScheduleItems().filter(item =>
      selected === "ALL" || scheduleImport.kind(item.kind) === selected);
    if (!due && selected === "ALL") return ui.html`<section class="deadline-banner deadline-empty"><div><span>暂无 upcoming deadline</span><b>添加作业、考试或课程提醒后，这里会显示最近时间。</b></div></section>`;

    const details = (item) => esc([item.course, formatDate(item.startsAt), item.location].filter(Boolean).join(" · "));
    const countdown = item => `<span data-countdown="${esc(item.startsAt)}">${esc(dueText(item.startsAt))}</span> <small>${scheduleImport.kind(item.kind) === "DDL" ? ui.text("后截止") : ui.text("后开始")}</small>`;
    const rows = items => items.map(item => `
      <li><div><b>${esc(item.title)}</b><span>${details(item)}</span></div><strong>${countdown(item)}</strong></li>
    `).join("");
    const options = Object.entries(upcomingTypes).map(([value, label]) =>
      `<option value="${value}" ${selected === value ? "selected" : ""}>${ui.text(label)}</option>`).join("");
    const chevron = '<svg class="study-upcoming-chevron" aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>';
    const previous = $("studyUpcoming");
    const sameUser = previous?.dataset.owner === state.user.id;
    const open = sameUser && previous.open;
    const moreOpen = open && previous.querySelector(".study-upcoming-more")?.open;
    const typeLabel = selected === "ALL" ? "" : " · " + ui.text(upcomingTypes[selected]);
    const headline = ui.html`
      <div><span>${ui.text("最近要做")}${typeLabel}</span><b>${due ? esc(due.title) : ui.text("当前筛选下没有安排")}</b>${due ? `<p>${details(due)}</p>` : ""}</div>
      ${due ? `<strong>${countdown(due)}</strong>` : ""}
    `;

    const preview = later.slice(0, 3);
    const remaining = later.slice(3);
    return ui.html`
      <details id="studyUpcoming" class="study-upcoming" data-owner="${esc(state.user.id)}" ${open ? "open" : ""}>
        <summary class="deadline-banner study-upcoming-summary">${headline}${chevron}</summary>
        <div class="study-upcoming-panel">
          ${preview.length ? `<ul>${rows(preview)}</ul>` : ""}
          ${remaining.length ? ui.html`
            <details class="study-upcoming-more" ${moreOpen ? "open" : ""}>
              <summary><span>展开全部任务</span><span>收起其余任务</span>${chevron}</summary>
              <ul>${rows(remaining)}</ul>
            </details>
          ` : ""}
          <div class="study-upcoming-footer">
            <a href="/app?page=schedule" data-page="schedule">前往日程</a>
            <select id="studyUpcomingType" aria-label="${ui.text("日程范围")}">${options}</select>
          </div>
        </div>
      </details>
    `;
  }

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

  function draftReferences(key = studyReplyKey()) {
    return studyDrafts.get(key)?.references || [];
  }

  function setDraftReferences(references, key = studyReplyKey()) {
    studyDrafts.set(key, { ...studyDrafts.get(key), references });
  }

  function referenceChips(references, removable = false) {
    if (!references?.length) return "";
    return `<div class="file-reference-list" aria-label="${esc(ui.text("已引用文件"))}">${references.map(({ number, name }) => {
      const label = ui.message`文件 ${number}`;
      const removeLabel = ui.message`移除引用：${label} · ${name}`;
      return `<span class="file-reference-chip"><span class="file-reference-number">${esc(label)}</span><span class="file-reference-name" title="${esc(name)}">${esc(name)}</span>${removable ? `<button type="button" data-action="remove-file-reference" data-number="${number}" aria-label="${esc(removeLabel)}" title="${esc(removeLabel)}">×</button>` : ""}</span>`;
    }).join("")}</div>`;
  }

  function bindChatFileLibrary(panel) {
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
      const file = files.find(item => item.number === number);
      if (!file) return;
      const selected = draftReferences();
      if (!selected.some(item => item.number === number)) {
        setDraftReferences([...selected, { number, name: file.name }]);
        render();
      }
      $("chatInput")?.focus();
    };
    panel.refreshFiles();
  }

  const dictation = window.StudyBridgeScheduleVoice.createDictation({
    current: () => state.user && studyWorkspaceVisible() ? studyReplyKey() : null,
    input: () => $("chatInput"),
    async transcribe(blob, signal) {
      blob = await window.StudyBridgeScheduleVoice.prepareSpeech(blob);
      signal.throwIfAborted();
      if (!blob) throw new Error(ui.text("未录到语音，请重试。"));
      const extension = blob.type.includes("wav") ? "wav" : blob.type.includes("mp4") ? "m4a" : "webm";
      const file = new File([blob], `voice.${extension}`, { type: blob.type });
      const [body] = await readFiles([file], 8 * 1024 * 1024);
      signal.throwIfAborted();
      if (!isGeneralChat()) body.courseName = state.courses.find(course => course.id === state.activeCourseId)?.name;
      return (await api("/api/study/transcribe", { method: "POST", body, signal })).text;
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
      if (send) send.disabled = studySendBlocked() || active;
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
  }

  document.addEventListener("input", event => { if (event.target.id === "chatInput") rememberComposer(true); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) rememberComposer(); });
  window.addEventListener("pagehide", () => rememberComposer());

  function draftNotice() {
    const draft = studyDrafts.get(studyReplyKey());
    return ui.html`
      <small role="status" data-study-draft-storage ${draft?.unsaved ? "" : "hidden"}>草稿暂时无法保存，请保留当前页面。</small>
      ${draft?.reselect ? ui.html`<small role="status" data-study-draft-files>附件未保留，请重新选择。 <button type="button" data-action="dismiss-draft-files">知道了</button></small>` : ""}
      ${draft?.unconfirmed ? ui.html`<small role="status">上次发送结果未确认，请先核对聊天记录。</small>` : ""}`;
  }

  function composerHtml() {
    const thinkingEffort = studyThinkingEffort();
    const advancedThinking = canUseAdvancedThinking();
    return ui.html`
      <footer class="composer composer-light" data-chat-dropzone="true">
        <div class="study-toolbar${isGeneralChat() ? " general-toolbar" : ""}">
          ${isGeneralChat() ? "" : ui.html`<label class="study-mode-control"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 7v14M3 3h3a6 6 0 0 1 6 3 6 6 0 0 1 6-3h3v16h-3a6 6 0 0 0-6 2 6 6 0 0 0-6-2H3z"/></svg><select id="studyMode" aria-label="学习模式" title="学习模式">
            ${Object.entries(studyModes.modes).map(([id, mode]) => `<option value="${id}" ${state.studyMode === id ? "selected" : ""}>${esc(ui.text(mode.label))}</option>`).join("")}
          </select></label>`}
          <div class="quick-prompts" aria-label="${isGeneralChat() ? ui.text("主聊天快捷问题") : ui.text("学习快捷指令")}">${quickPromptsHtml()}</div>
        </div>
        <details class="chat-file-library" data-owner="${esc(state.user?.id)}" data-language="${ui.getLanguage()}"><summary><svg class="chat-files-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7v12h18V7h-9l-2-2H3z"/></svg><span class="chat-files-label">对话文件库</span><small></small></summary><div class="file-library-body"><input type="search" aria-label="搜索对话文件" placeholder="搜索编号、文件名或内容"><div class="file-results" aria-live="polite"></div></div></details>
        ${referenceChips(draftReferences(), true)}
        ${state.studyStatus === "unavailable" ? ui.html`<small data-study-status role="status">任务组件未加载，请保留草稿并刷新页面。</small>` : ""}
        ${state.studyStatus === "checking" ? ui.html`<small data-study-status role="status">正在确认后台任务，可以先写问题。</small>` : ""}
        ${state.studyStatus === "retry" ? ui.html`<small data-study-status role="status">暂时无法确认后台任务，已暂停发送。 <button type="button" data-action="retry-study-status">重新检查任务状态</button></small>` : ""}
        ${draftNotice()}
        <div class="compose-row">
          <textarea id="chatInput" rows="1" placeholder="输入问题…" aria-label="问题"></textarea>
          <button type="button" class="attach" data-action="pick-chat-file" aria-label="上传附件" title="上传附件；也可拖放文件，或在输入框按 Ctrl+V 粘贴截图"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
          <input id="chatFile" class="hidden" type="file" multiple accept="${SUPPORTED_UPLOAD_ACCEPT},*/*">
          <div class="study-input-tools"><label class="study-thinking-control" title="思考强度"><select id="studyThinkingEffort" aria-label="思考强度">
            ${Object.entries(studyThinking.levels).map(([effort, { label, plusOnly }]) => `<option value="${effort}" ${thinkingEffort === effort ? "selected" : ""} ${plusOnly && !advancedThinking ? "disabled" : ""}>${esc(ui.text(label))}</option>`).join("")}
          </select></label>
          <button type="button" class="study-mic" data-action="study-voice" aria-label="语音输入" title="语音输入">
            <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg>
          </button></div>
          <button class="send" data-action="${activeStudyTask() ? "stop-study-task" : activeStudyReply() ? "stop-chat" : "send-chat"}" ${studySendBlocked() ? "disabled" : ""} ${activeStudyReply() || activeStudyTask() ? ui.text('title="正在生成，点击停止" aria-label="停止生成"') : ui.text('aria-label="发送"')}>${sendButtonContent(Boolean(activeStudyReply() || activeStudyTask()))}</button>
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

  function messageHtml(message) {
    const mine = message.role === "user";
    return `<div class="message ${mine ? "user" : "ai"}" ${!mine && message.studyJobId ? `data-study-job="${esc(message.studyJobId)}"` : ""} ${message.clientReplyId ? `data-reply-id="${esc(message.clientReplyId)}" aria-busy="${Boolean(message.pending)}"` : ""}><b>${mine ? ui.text("你") : "AI"}</b><div>${mine ? userMessageBody(message) : replyBodyHtml(message)}</div></div>`;
  }

  function userMessageBody(message) {
    return referenceChips(message.fileReferences) + formatText(message.displayText ?? message.content) + window.StudyBridgeChatAttachments.render(message.attachments);
  }

  function showChatImage(url, name) {
    if (!window.StudyBridgeChatAttachments.isPreviewUrl(url) && !directAttachments.isUrl(url)) return;
    const dialog = document.createElement("dialog");
    dialog.className = "chat-image-dialog";
    dialog.setAttribute("aria-label", ui.text("图片预览"));
    const download = directAttachments.isUrl(url)
      ? `<a class="dm-image-download" href="${esc(url)}&amp;download=1" download>${ui.message`下载 ${ui.text("图片")}`}</a>` : "";
    dialog.innerHTML = ui.html`<header><strong>${esc(name || ui.text("图片"))}</strong>${download}<button type="button" aria-label="关闭图片预览">关闭</button></header><div class="chat-image-body"><img src="${esc(url)}" alt="${esc(name || ui.text("图片"))}"><p role="status"></p></div>`;
    dialog.querySelector("button").addEventListener("click", () => dialog.close());
    dialog.querySelector("img").addEventListener("error", () => { dialog.querySelector("p").textContent = ui.text("图片暂时无法加载，请重新登录或稍后重试。"); });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  function practiceDraftKey(paperId) {
    return "studybridge.practice." + JSON.stringify([studyReplyKey(), paperId]);
  }

  function practiceDraft(paperId) {
    const key = practiceDraftKey(paperId);
    if (practiceDrafts.has(key)) return practiceDrafts.get(key);
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
    } catch { /* Drafts still survive navigation in this tab. */ }
    return {};
  }

  function savePracticeDraft(paperId, answers) {
    const key = practiceDraftKey(paperId);
    practiceDrafts.set(key, answers);
    try { sessionStorage.setItem(key, JSON.stringify(answers)); } catch { /* Keep the in-memory draft. */ }
  }

  function practicePaperHtml(message) {
    const paperId = message.id;
    if (!paperId || message.pending || message.interrupted || !/^\s*:::exam(?:[ \t]*\r?\n|$)/.test(message.content || "")) return "";
    const grade = state.messages.findLast(item => item.practiceGrade?.paperId === paperId && !item.interrupted);
    const pending = activeStudyReply()?.practice?.paperId === paperId;
    const attempt = grade && state.messages.find(item => item.id === grade.practiceGrade.attemptId);
    const answers = attempt?.practiceAttempt?.answers || practiceDraft(paperId);
    const html = window.StudyBridgeMarkdown.renderPractice(message.content, { answers, locked: Boolean(grade || pending) });
    if (!html) return "";
    const label = grade ? "试卷已提交" : pending ? "正在批改试卷…" : "提交试卷";
    return '<form class="reply-content practice-exam" data-practice-paper="' + esc(paperId) + '">' + html +
      '<div class="practice-exam-actions"><button type="submit"' + (grade || pending ? " disabled" : "") + ">" + esc(ui.text(label)) +
      '</button><span role="status" data-practice-status></span></div></form>';
  }

  function practiceDetailHtml(message) {
    const paperId = message.practiceGrade?.paperId;
    if (!paperId || message.pending || message.interrupted) return "";
    const pending = activeStudyReply()?.practice?.action === "explain" && activeStudyReply().practice.paperId === paperId;
    const reviewed = state.messages.some(item => item.practiceReview?.gradeId === message.id && !item.interrupted);
    const label = reviewed ? "已生成逐题详解" : pending ? "正在生成逐题详解…" : "查看逐题详解";
    return '<button type="button" class="practice-exam-detail" data-action="practice-explain" data-paper="' + esc(paperId) + '"' +
      (pending || reviewed ? " disabled" : "") + ">" + esc(ui.text(label)) + "</button>";
  }

  function replyBodyHtml(message) {
    if (message.studyTask && studyTasks) return `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content || "", true)}</div>${studyTasks.html(message.studyTask)}`;
    const practice = practicePaperHtml(message);
    const content = practice || (message.content || message.pending ? `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content, true)}</div>` : "");
    const status = message.pending
      ? `<div class="reply-status" role="status"><span class="reply-spinner" aria-hidden="true"></span><span>${esc(ui.text(replyPhases[message.phase] || replyPhases.thinking))}</span></div>`
      : message.interrupted ? ui.markup('<div class="reply-notice" role="status">回复已中断，可重新提问。</div>') : "";
    return content + status + practiceDetailHtml(message);
  }

  function studyWorkspaceVisible() {
    const { active, view, panel } = mobileNavigation.snapshot();
    return state.page === "study" && state.mode === "student" && (!active || view === "page" && !panel);
  }

  function resumeStudyWorkspace() {
    classmateNotifications.reconcileToast();
    if (state.page === "classmates") requestAnimationFrame(acknowledgeClassmateRead);
    if (!studyWorkspaceVisible()) return;
    const reply = deferredStudyReply;
    deferredStudyReply = null;
    if (reply) updateStudyReply(reply);
    if (deferredStudyTasks) updateStudyTasks();
    studyComposer.resize();
  }

  function updateStudyReply(reply) {
    if (reply.assistant.studyJobId) { updateStudyTasks(); return; }
    if (state.page !== "study" || state.mode !== "student" || studyReplyKey() !== reply.key) return;
    if (!studyWorkspaceVisible()) { deferredStudyReply = reply; return; }
    const message = root.querySelector(`[data-reply-id="${reply.assistant.clientReplyId}"]`);
    const chat = root.querySelector(".study-workspace .chat-area");
    if (!message || !chat) return;
    const followLatest = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48
      || (!reply.hasDisplayedText && Boolean(reply.assistant.content));
    const question = root.querySelector(`[data-reply-id="${reply.user.clientReplyId}"] > div`);
    if (question && reply.userNeedsRender) {
      question.innerHTML = userMessageBody(reply.user);
      reply.userNeedsRender = false;
    }
    message.setAttribute("aria-busy", String(Boolean(reply.assistant.pending)));
    const body = message.querySelector(":scope > div");
    let content = body.querySelector(".reply-content");
    if (!content) {
      body.insertAdjacentHTML("afterbegin", '<div class="reply-content"></div>');
      content = body.querySelector(".reply-content");
    }
    const paper = !reply.assistant.pending && reply.assistant.id && reply.assistant.content?.trimStart().startsWith(":::exam")
      ? practicePaperHtml(reply.assistant) : "";
    if (paper) content.outerHTML = paper;
    else window.StudyBridgeMarkdown.renderInto(content, reply.assistant.content, true);
    if (reply.assistant.content) reply.hasDisplayedText = true;
    const status = body.querySelector(".reply-status");
    if (reply.assistant.pending && status) status.lastElementChild.textContent = ui.text(replyPhases[reply.assistant.phase] || replyPhases.thinking);
    if (!reply.assistant.pending) {
      status?.remove();
      if (reply.assistant.practiceGrade && !body.querySelector(".practice-exam-detail"))
        body.insertAdjacentHTML("beforeend", practiceDetailHtml(reply.assistant));
      if (reply.assistant.interrupted && !body.querySelector(".reply-notice")) body.insertAdjacentHTML("beforeend", ui.markup('<div class="reply-notice" role="status">回复已中断，可重新提问。</div>'));
    }
    if (followLatest) chat.scrollTop = chat.scrollHeight;
    const send = root.querySelector(".compose-row .send");
    const pending = Boolean(activeStudyReply());
    const action = pending ? "stop-chat" : "send-chat";
    // Preserve the spinner node across streamed text updates so its animation
    // does not restart with every incoming token.
    if (send.dataset.action !== action) send.innerHTML = sendButtonContent(pending);
    send.dataset.action = action;
    send.title = pending ? ui.message`${ui.text(replyPhases[activeStudyReply()?.assistant.phase] || "正在生成")}，点击停止` : ui.text("发送");
    send.setAttribute("aria-label", pending ? ui.text("停止生成") : ui.text("发送"));
    send.disabled = studySendBlocked() || (!pending && dictation.active);
    if (!pending) updateStudySummaryButton();
  }

  function updateStudyTasks() {
    if (!studyTasks || state.page !== "study" || state.mode !== "student") return;
    if (!studyWorkspaceVisible()) { deferredStudyTasks = true; return; }
    deferredStudyTasks = false;
    state.messages = studyTasks.mergeMessages(state.messages);
    updateStudySummaryButton();
    const chat = root.querySelector(".study-workspace .chat-area"), source = window.StudyBridgeStudySource;
    const openSources = source?.openDisclosures(chat) || new Set();
    const follow = chat && !openSources.size && !source?.isOpen() && chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48;
    for (const message of state.messages.filter((item) => item.role === "assistant" && item.studyTask)) {
      const node = root.querySelector(`[data-study-job="${message.studyJobId}"] > div`);
      if (!node) continue;
      const status = node.querySelector(".study-task-status"), reply = node.querySelector(".reply-content");
      if (!reply || !status) node.innerHTML = replyBodyHtml(message);
      else {
        if (node.dataset.taskRevision !== String(message.studyTask.revision))
          window.StudyBridgeMarkdown.renderInto(reply, message.content, true);
        status.outerHTML = studyTasks.html(message.studyTask);
      }
      node.dataset.taskRevision = String(message.studyTask.revision);
    }
    source?.restoreDisclosures(chat, openSources);
    if (follow) chat.scrollTop = chat.scrollHeight;
    const send = root.querySelector(".compose-row .send");
    if (send) {
      const task = activeStudyTask(), reply = activeStudyReply(), action = task ? "stop-study-task" : reply ? "stop-chat" : "send-chat";
      if (send.dataset.action !== action) send.innerHTML = sendButtonContent(Boolean(task || reply));
      send.disabled = studySendBlocked() || (!task && !reply && dictation.active);
      send.dataset.action = action; send.setAttribute("aria-label", ui.text(task || reply ? "停止生成" : "发送")); send.title = ui.text(task || reply ? "停止生成" : "发送");
    }
  }

  function scheduleStudyReply(reply) {
    if (!studyWorkspaceVisible()) { updateStudyReply(reply); return; }
    if (reply.frame || reply.renderTimer) return;
    // Coalesce network bursts without changing the accumulated answer. Leave
    // time for typing/scrolling between paints, especially on slower devices.
    const delay = Math.max(0, (reply.lastPaintAt || 0) + 80 - performance.now());
    reply.renderTimer = setTimeout(() => {
      reply.renderTimer = 0;
      reply.frame = requestAnimationFrame(() => {
        reply.frame = 0;
        updateStudyReply(reply);
        reply.lastPaintAt = performance.now();
      });
    }, delay);
  }

  function mergeStudyReply(messages, reply) {
    if (!reply || (!reply.started && !reply.assistant.pending)) return messages;
    const ids = new Set([reply.user.id, reply.assistant.id].filter(Boolean));
    return messages.filter((message) => !ids.has(message.id)).concat(reply.user, reply.assistant);
  }

  async function sendStudyChat(practice = null) {
    if (!practice && dictation.active) return;
    if (studySendBlocked() || activeStudyReply() || activeStudyTask()) {
      if (practice) throw new Error(ui.text("请等待当前回复完成，再提交试卷。"));
      return;
    }
    if (!state.activeCourseId) throw new Error(ui.text("请先选择或新增课程，然后再提问。"));
    const input = $("chatInput");
    if (!practice) dictation.cancel();
    const text = practice ? ui.text(practice.action === "submit" ? "提交了模拟试卷。" : "请逐题详细解析这份模拟试卷。") : input?.value || "";
    const files = practice ? [] : [...state.uploadFiles];
    const references = practice ? [] : draftReferences();
    if (!text.trim() && !files.length && !references.length) throw new Error(ui.text("请输入问题或上传文件。"));
    const preferenceEditor = captureLearningStyle();
    const previewUrls = [];
    const previews = files.map((file) => {
      const image = /^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type);
      const url = image ? URL.createObjectURL(file) : null;
      if (url) previewUrls.push(url);
      return { name: file.name, kind: image ? "image" : "file", ...(url ? { url } : {}) };
    });
    const reply = {
      key: studyReplyKey(), userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId, mode: state.studyMode,
      thinkingEffort: studyThinkingEffort(), practice,
      controller: new AbortController(), frame: 0, started: false,
      user: { role: "user", content: text || (references.length ? "" : ui.text("请分析我上传的文件。")), fileReferences: references, clientReplyId: `question-${nextStudyReplyId + 1}`, attachments: previews },
      assistant: { role: "assistant", content: "", clientReplyId: `reply-${++nextStudyReplyId}`, pending: true, phase: files.length ? "reading" : "preparing" }
    };
    const submission = !practice && studyDrafts.begin(reply.key, text, files);
    function markAccepted() {
      reply.started = true;
      studyDrafts.finish(reply.key, submission, true);
    }
    studyReplies.set(reply.key, reply);
    state.messages.push(reply.user, reply.assistant);
    if (!practice) {
      setDraftReferences([]);
      state.uploadFiles = [];
      if (input) input.value = "";
    }
    render();
    const refreshFiles = () => {
      if (files.length && studyReplyKey() === reply.key) document.querySelector(".chat-file-library")?.refreshFiles?.();
    };
    let attempt;
    try {
      const attachments = await readFiles(files);
      if (!practice) {
        clearTimeout(learningStyleTimer);
        try { await preferenceEditor.saver.flush(); }
        catch { throw new Error(ui.text("偏好保存失败，尚未发送问题。请点击保存偏好后重试。")); }
        reply.learningStyle = preferenceEditor.saver.snapshot().draft;
      }
      reply.controller.signal.throwIfAborted();
      reply.assistant.phase = "preparing";
      scheduleStudyReply(reply);
      attempt = { path: `/api/courses/${reply.courseId}/chat`, method: "POST", userId: reply.userId, page: "study" };
      const response = await fetch(attempt.path, {
        method: "POST", credentials: "same-origin", signal: reply.controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ conversationId: reply.conversationId, message: text, fileNumbers: references.map(file => file.number), mode: reply.mode, attachments, learningStyle: reply.learningStyle, stream: true,
          thinkingEffort: reply.thinkingEffort,
          ...(practice ? { practice: { ...practice, ownerId: reply.userId, language: ui.getLanguage() } } : {}),
          background: !practice && Boolean(studyTasks), requestId: crypto.randomUUID() })
      });
      attempt.requestId = response.headers.get("x-request-id");
      attempt.stream = response.ok;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "UPLOAD_STORAGE_LIMIT" && data.storage && state.user?.id === reply.userId) storageView?.reject(data.storage);
        throw Object.assign(new Error(data.error ? ui.text(data.error) : ui.message`请求失败 (${response.status})`), { status: response.status, code: data.code });
      }
      let completed = false;
      if (!(response.headers.get("content-type") || "").includes("text/event-stream")) {
        // Keep compatibility with a server that has not yet received the update.
        const data = await response.json();
        refreshFiles();
        if (data.job && studyTasks) {
          Object.assign(reply.user, data.message); reply.userNeedsRender = true; markAccepted();
          Object.assign(reply.assistant, { id: data.job.assistantId, studyJobId: data.job.id, studyTask: data.job, content: data.job.content, pending: false });
          studyTasks.accept({ userId: reply.userId, courseId: reply.courseId, conversationId: reply.conversationId }, data.job);
          if (studyReplyKey() === reply.key) render();
          completed = true;
        } else {
          if (data.messages?.length !== 2) throw new Error(ui.text("没有收到完整回复，请重试。"));
          Object.assign(reply.user, data.messages[0]);
          reply.userNeedsRender = true;
          Object.assign(reply.assistant, data.messages[1]);
          markAccepted();
          completed = true;
        }
      } else {
        await window.StudyBridgeChatStream.readEvents(response, ({ event, data }) => {
          const packet = JSON.parse(data);
          if (event === "start") {
            refreshFiles();
            Object.assign(reply.user, packet.message);
            reply.userNeedsRender = true;
            markAccepted();
          }
          if (event === "status" && replyPhases[packet.phase]) reply.assistant.phase = packet.phase;
          if (event === "delta" && typeof packet.text === "string") {
            reply.assistant.content += packet.text;
            reply.assistant.phase = "writing";
          }
          if (event === "done" || event === "error") {
            if (packet.messages?.[0]) { Object.assign(reply.user, packet.messages[0]); reply.userNeedsRender = true; markAccepted(); }
            if (packet.messages?.[1]) Object.assign(reply.assistant, packet.messages[1]);
            if (event === "error") throw Object.assign(new Error(packet.error || ui.text("回复已中断，请重试。")), { status: packet.diagnosticStatus });
            completed = true;
            return false;
          }
          scheduleStudyReply(reply);
        });
      }
      if (!completed) throw new Error(ui.text("连接已中断，请重新提问。"));
      if (!reply.started) markAccepted();
    } catch (error) {
      const restoreDraft = studyDrafts.finish(reply.key, submission, reply.started);
      if (reply.started) {
        reply.assistant.interrupted = true;
      } else if (studyReplyKey() === reply.key) {
        state.messages = state.messages.filter((message) => message !== reply.user && message !== reply.assistant);
        // The ticket already contains its references. Never mix a failed submission
        // into a newer draft, even if the new text is identical or already cleared.
        if (restoreDraft) {
          state.uploadFiles = [...files];
          if ($("chatInput")) $("chatInput").value = text;
        }
        render();
        studyComposer.resize();
      }
      if (!reply.controller.signal.aborted && studyReplyKey() === reply.key) {
        if (attempt && error.code !== "UPLOAD_STORAGE_LIMIT") feedbackView.remember({ ...attempt, status: error.status || 0 });
        setToast(error.message);
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast">${esc(error.message)}</div>`);
      }
    } finally {
      void usageView.refresh(true);
      if (files.length && state.user?.id === reply.userId) void storageView?.refresh(true);
      reply.assistant.pending = false;
      studyReplies.delete(reply.key);
      clearTimeout(reply.renderTimer);
      reply.renderTimer = 0;
      cancelAnimationFrame(reply.frame);
      reply.frame = 0;
      updateStudyReply(reply);
      previewUrls.forEach((url) => URL.revokeObjectURL(url));
      // Before the server accepts a request there may be no reply bubble to patch.
      if (!reply.started && studyReplyKey() === reply.key) render();
      if (reply.courseId !== chatSpaces.general.id && state.user?.id === reply.userId) {
        await refreshCourseConversations(reply.courseId).catch(() => {});
        if (state.page === "study") render();
        if (!practice && !reply.assistant.interrupted && ["guided", "review", "preview", "cram"].includes(reply.mode) && studyReplyKey() === reply.key) learningLoop.offer("lesson");
      } else if (practice && state.page === "study" && studyReplyKey() === reply.key) render();
    }
  }

  function profileAvatarHtml(p) {
    return `<b aria-hidden="true">${esc(initials(state.user.name))}</b>${p.avatarUrl ? `<img data-profile-avatar src="${esc(p.avatarUrl)}" alt="" decoding="async" fetchpriority="low">` : ""}`;
  }

  function profilePage() {
    const p = profile();
    return ui.html`
      ${pageHeader("PERSONAL PROFILE", ui.text("个人资料"), ui.text("头像、背景、学校、专业和 SB ID 都在这里管理。"))}
      <section class="profile-layout">
        <div class="profile-overview">
        <article class="profile-preview card">
          <div class="cover large" style="${p.backgroundUrl ? `background-image:url('${esc(p.backgroundUrl)}')` : ""}">
            ${profileAvatarHtml(p)}
          </div>
          <div class="profile-identity">
            <h2>${esc(state.user.name)}</h2>
            <p>${esc([p.school, p.campus, p.faculty].filter(Boolean).join(" · ") || ui.text("还没有填写学校"))}</p>
            <p class="profile-major">${esc(p.major || ui.text("还没有填写专业"))}</p>
            <span class="profile-id">SB ID <strong>${esc(profileSbId() || ui.text("未设置"))}</strong></span>
          </div>
        </article>
        ${schoolInfoHtml(p.school)}
        </div>
        <article class="card profile-editor">
          <header class="profile-editor-heading"><h2>编辑资料</h2><p>让同学更容易认识你。</p></header>
          <section class="profile-form-section">
          <h3>基本信息</h3>
          <div class="profile-fields">
          <label>姓名<input id="profileName" value="${esc(state.user.name)}"></label>
          <label>学校<input id="profileSchool" list="schoolOptions" value="${esc(p.school || "")}"></label>
          <datalist id="schoolOptions">${schoolOptions().map((item) => `<option value="${esc(item)}"></option>`).join("")}</datalist>
          <label>校区（选填）<input id="profileCampus" list="campusOptions" maxlength="100" value="${esc(p.campus || "")}" placeholder="例如 St. George / UTM / UTSC"></label>
          <datalist id="campusOptions">${(/^(?:university of toronto|toronto university|uoft|u of t|多伦多大学)$/i.test(p.school || "") ? ["St. George", "Mississauga", "Scarborough"] : []).map((item) => `<option value="${item}"></option>`).join("")}</datalist>
          <label>学院（选填）<input id="profileFaculty" maxlength="100" value="${esc(p.faculty || "")}" placeholder="例如 Arts & Science"></label>
          <label>专业<input id="profileMajor" list="majorOptions" value="${esc(p.major || "")}"></label>
          <datalist id="majorOptions">${["Finance", "Economics", "Business", "Computer Science", "Engineering", "Nursing", "Mathematics", "Statistics", "Psychology", "Biology"].map((item) => `<option value="${item}"></option>`).join("")}</datalist>
          <label>SB ID<input id="profileSbId" required maxlength="8" pattern="[A-Za-z0-9]{1,8}" title="1–8 位数字或字母，区分大小写" value="${esc(profileSbId())}" placeholder="1–8 位数字或字母，区分大小写"></label>
          </div>
          </section>
          <section class="profile-form-section">
          <h3>头像与封面</h3>
          <div class="profile-uploads">
          <label>头像<input id="profileAvatarFile" type="file" accept="image/*"></label>
          <label>封面<input id="profileCoverFile" type="file" accept="image/*"></label>
          </div>
          <p class="profile-upload-note">支持 25 MB 以内的照片，保存时自动缩放压缩。未选择的图片会保留；若 HEIC 无法读取，请导出为 JPG 或 PNG。</p>
          <p id="profileSaveStatus" class="profile-upload-note" role="status" aria-live="polite"></p>
          </section>
          <footer class="profile-editor-footer"><button class="primary" data-action="save-profile">保存资料</button></footer>
        </article>
      </section>
    `;
  }

  function schoolInfoHtml(school) {
    const key = String(school || "").toLowerCase().trim();
    const info = schoolFacts[key] || (school ? { name: school, rank: ui.text("信息待补充"), place: ui.text("地点待补充"), points: [ui.text("StudyBridge 会把学校写入 AI 学习上下文"), ui.text("回答会优先贴近你的学校、课程语境和学习需求"), ui.text("后续可以继续补充排名、专业和课程要求")] } : null);
    if (!info) return "";
    return ui.html`
      <div class="school-info">
        <h3>${esc(info.name)} 概览</h3>
        <div class="fact-grid"><span><b>类型 / 排名</b>${esc(info.rank)}</span><span><b>地点</b>${esc(info.place)}</span></div>
        <ul>${info.points.map((point) => `<li>${esc(ui.text(point))}</li>`).join("")}</ul>
      </div>
    `;
  }

  function schoolOptions() {
    return [
      "University of Toronto", "University of British Columbia", "McGill University", "University of Waterloo", "McMaster University", "Western University", "Queen's University", "University of Alberta", "University of Calgary", "York University", "Toronto Metropolitan University", "Centennial College", "Seneca Polytechnic", "George Brown College", "Sheridan College", "University of California Berkeley", "UCLA", "University of Michigan", "New York University", "Boston University", "Northeastern University"
    ];
  }

  function communityValue() {
    return state.communityChannel === "all" ? "" : state.communitySelections[state.communityChannel] ?? profile()[state.communityChannel] ?? "";
  }

  function communityQuery() {
    const query = new URLSearchParams({ channel: state.communityChannel });
    if (state.communityChannel !== "all") query.set("value", communityValue());
    if (state.communitySearch) query.set("search", state.communitySearch);
    return query.toString();
  }

  function communityThreadHtml(postId) {
    const thread = communityReplies.thread(postId);
    const disabled = thread.loading || thread.sending;
    return ui.html`<section class="community-thread" id="community-thread-${esc(postId)}" data-community-thread="${esc(postId)}" aria-label="帖子回复" ${thread.open ? "" : "hidden"}>
      ${thread.open ? ui.html`<div class="community-thread-heading"><h5>帖子回复</h5><button type="button" data-action="community-replies-refresh" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>刷新回复</button></div>
      ${thread.nextBefore ? ui.html`<button type="button" data-action="community-replies-older" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>加载更早回复</button>` : ""}
      <div class="community-reply-list">${thread.replies.map((reply) => `<article class="community-reply"><div><b>${esc(reply.authorName)}${reply.mine ? ui.text(" · 我") : ""}</b><time datetime="${esc(reply.createdAt)}">${esc(formatDate(reply.createdAt))}</time></div><p>${esc(reply.content)}</p>${reply.mine || ["admin", "owner"].includes(state.user?.role) ? ui.html`<button type="button" data-action="community-reply-delete" data-id="${esc(postId)}" data-reply-id="${esc(reply.id)}" ${disabled ? "disabled" : ""}>删除回复</button>` : ""}</article>`).join("")}</div>
      ${thread.loading ? ui.html`<p role="status" class="muted">正在加载回复…</p>` : thread.loaded && !thread.replies.length ? ui.html`<p class="muted">还没有回复，来分享你的想法吧。</p>` : ""}
      ${thread.error ? `<p class="community-reply-error" role="alert">${esc(thread.error)}</p>` : ""}
      <label for="community-reply-${esc(postId)}">参与讨论</label><textarea id="community-reply-${esc(postId)}" data-community-reply="${esc(postId)}" maxlength="1600" rows="3" placeholder="写下你的回复…" ${thread.sending ? "disabled" : ""}>${esc(thread.draft)}</textarea>
      <div class="community-reply-actions"><label class="community-anonymous"><input type="checkbox" data-community-reply-anon="${esc(postId)}" ${thread.anonymous ? "checked" : ""} ${disabled ? "disabled" : ""}>匿名回复</label><small>${thread.anonymous ? ui.text("显示为匿名同学") : ui.text("显示账号姓名")}</small><button type="button" class="primary" data-action="community-reply-send" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>${thread.sending ? ui.text("发送中…") : ui.text("发送回复")}</button></div>` : ""}
    </section>`;
  }

  function updateCommunityThread(postId) {
    if (state.page !== "community") return;
    const section = document.getElementById(`community-thread-${postId}`);
    if (!section) return;
    const focused = document.activeElement;
    const restore = focused?.dataset?.communityReply === postId;
    const selection = restore ? [focused.selectionStart, focused.selectionEnd] : null;
    section.outerHTML = communityThreadHtml(postId);
    const thread = communityReplies.thread(postId);
    const toggle = root.querySelector(`[data-action="community-replies-toggle"][data-id="${CSS.escape(postId)}"]`);
    if (toggle) { toggle.setAttribute("aria-expanded", String(thread.open)); toggle.textContent = thread.open ? ui.text("收起讨论") : ui.text("回复 / 讨论"); }
    const input = document.getElementById(`community-reply-${postId}`);
    if (restore && input && !input.disabled) { input.focus({ preventScroll: true }); input.setSelectionRange(...selection); }
  }

  function updateEditedCommunityPost(post) {
    if (state.community) {
      const matches = post.channels.some((entry) => entry.key === state.community.channel?.key)
        && `${post.topic}\n${post.content}`.normalize("NFKC").toLowerCase().includes(String(state.communitySearch || "").normalize("NFKC").toLowerCase());
      state.community.posts = state.community.posts.flatMap((item) => item.id === post.id ? (matches ? [post] : []) : [item]);
    }
    if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = post;
    for (const notice of state.communityNotices?.notifications || []) if (notice.postId === post.id) notice.topic = post.topic;
    state.communityChoices = null;
    setToast(ui.text("帖子已更新，点赞和回复已保留。"));
    if (state.page === "community") {
      if (state.busy) void loadPage("community");
      else { pageLoadGeneration++; state.communityMoreLoading = false; }
    }
  }

  function communityEditHtml() {
    const draft = communityEditor.snapshot();
    if (!draft) return "";
    return ui.html`<section class="community-edit-card" aria-labelledby="communityEditTitle">
      <h3 id="communityEditTitle">编辑帖子</h3><p class="muted">修改将同步到所有选中频道，原有点赞和回复会保留。</p>
      <fieldset ${draft.saving ? "disabled" : ""}>
        <legend>发布到（可多选）</legend>
        ${["all", "school", "major"].map((type) => `<label class="community-edit-destination"><input type="checkbox" data-community-edit-channel="${type}" ${draft.channels.includes(type) ? "checked" : ""}>${ui.text(type === "all" ? "全部社区" : type === "school" ? "学校社区" : "专业社区")}</label>
          ${type !== "all" && draft.channels.includes(type) ? ui.html`<label for="communityEdit-${type}">${ui.text(type === "school" ? "学校名称" : "专业名称")}</label><input id="communityEdit-${type}" data-community-edit-value="${type}" maxlength="90" value="${esc(draft.values[type])}" placeholder="${ui.text(type === "school" ? "学校名称" : "专业名称")}">` : ""}`).join("")}
        <label for="communityEditTopic">讨论主题</label><input id="communityEditTopic" data-community-edit-field="topic" maxlength="40" value="${esc(draft.topic)}">
        <label for="communityEditContent">帖子内容</label><textarea id="communityEditContent" data-community-edit-field="content" maxlength="1600" rows="5">${esc(draft.content)}</textarea>
        <label class="community-edit-destination"><input type="checkbox" data-community-edit-anonymous ${draft.anonymous ? "checked" : ""}>匿名发布（所有频道一致）</label>
        ${draft.error ? `<p class="community-reply-error" role="alert">${esc(ui.text(draft.error))}</p>` : ""}
        <div class="community-edit-actions"><button type="button" class="primary" data-action="community-edit-save">${ui.text(draft.saving ? "保存中…" : "保存修改")}</button><button type="button" data-action="community-edit-cancel">取消编辑</button></div>
      </fieldset></section>`;
  }

  function communityPage() {
    const data = state.community;
    const posts = state.communityFocusedPost ? [state.communityFocusedPost] : data?.posts || [];
    const channel = state.communityChannel;
    const channelName = channel === "all" ? ui.text("全部社区") : communityValue() || (channel === "school" ? ui.text("请选择学校") : ui.text("请选择专业"));
    const canPost = !state.communityPosting && state.communityDraft.channels.length > 0;
    const kind = channel === "school" ? ui.text("学校") : ui.text("专业");
    const choices = [...new Set([profile()[channel], communityValue(), ...(channel === "school" ? schoolOptions() : ["Finance", "Economics", "Business", "Computer Science", "Engineering", "Nursing", "Mathematics", "Statistics", "Psychology", "Biology"]), ...(state.communityChoices?.[channel === "school" ? "schools" : "majors"] || [])].filter(Boolean))];
    const conversationIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-3 3V11.5A7.5 7.5 0 0 1 9.5 4h3a7.5 7.5 0 0 1 7.5 7.5Z"/><path d="M7 10h8M7 14h5"/></svg>`;
    return ui.html`
      ${pageHeader("COMMUNITY", ui.text("社区"), ui.text("与同学交流想法，一起找到答案。"))}
      <details class="community-notifications" ${state.communityNoticesOpen ? "open" : ""}><summary>回复通知 · ${(state.communityNotices?.notifications || []).filter((notice) => !notice.read).length} 条未读（已加载）</summary>
        <p>你的帖子收到回复时，会在这里通知你。进入社区或点击刷新可获取新回复。</p>
        <button type="button" data-action="community-notifications-refresh">刷新通知</button>
        ${state.communityNoticeError ? `<p role="alert">${esc(state.communityNoticeError)}</p>` : ""}
        <div>${(state.communityNotices?.notifications || []).map((notice) => ui.html`<button type="button" class="community-notification ${notice.read ? "is-read" : ""}" data-action="community-notification-open" data-id="${esc(notice.id)}" data-post-id="${esc(notice.postId)}"><strong>${notice.read ? "" : "● "}${esc(notice.authorName)} 回复了「${esc(notice.topic || ui.text("讨论")) }」</strong><span>${esc(notice.content)}</span><time>${esc(formatDate(notice.createdAt))}</time></button>`).join("") || ui.html`<p class="muted">还没有回复通知。</p>`}</div>
        ${state.communityNotices?.nextBefore ? ui.html`<button type="button" data-action="community-notifications-more">加载更早通知</button>` : ""}
      </details>
      <div class="community-layout">
        <section class="community-discussions" aria-labelledby="communityFeedTitle">
          <div class="community-intro"><span class="community-kicker">一起学习 · 一起交流</span><h2>在这里，遇见同路的同学</h2><p>聊聊选课、分享经验，或把卡住你的问题交给大家。</p></div>
          <nav class="community-tabs" aria-label="社区频道">
            ${["all", "school", "major"].map((item) => `<button type="button" class="${channel === item ? "active" : ""}" aria-pressed="${channel === item}" data-action="community-channel" data-channel="${item}">${item === "all" ? ui.text("全部社区") : item === "school" ? ui.text("学校社区") : ui.text("专业社区")}</button>`).join("")}
          </nav>
          ${channel !== "all" ? ui.html`<div class="community-channel-picker"><label for="communityChannelValue">选择${kind}</label><div class="community-picker-row"><input id="communityChannelValue" list="communityChannelChoices" maxlength="90" value="${esc(communityValue())}" placeholder="选择或输入${kind}名称"><datalist id="communityChannelChoices">${choices.map((item) => `<option value="${esc(item)}"></option>`).join("")}</datalist><button type="button" data-action="community-select">查看</button></div><div class="community-picker-hint"><span>可从列表选择，也可以输入其他${kind}名称。</span>${profile()[channel] ? ui.html`<button type="button" data-action="community-default">我的${kind}</button>` : ""}</div></div>` : ""}
          <div class="community-search"><label for="communitySearchInput">搜索当前频道</label><div class="community-picker-row"><input id="communitySearchInput" type="search" maxlength="80" value="${esc(state.communitySearchDraft)}" placeholder="搜索主题或正文"><button type="button" data-action="community-search">搜索</button>${state.communitySearch ? ui.html`<button type="button" data-action="community-search-clear">清除</button>` : ""}<button type="button" data-action="community-retry">刷新</button></div></div>
          ${data?.indexing ? ui.html`<p class="community-feed-status" role="status">正在分批整理历史讨论，点击刷新可继续加载。</p>` : ""}
          ${state.communityFocusedPost ? ui.html`<button type="button" data-action="community-focus-close">返回频道列表</button>` : ""}
          <div class="community-feed-heading"><h3 id="communityFeedTitle">${state.communityFocusedPost ? ui.text("通知中的讨论") : esc(channelName)}</h3><span>已加载 ${posts.length} 条讨论</span></div>
          ${communityEditHtml()}
          <div class="community-feed">
            ${state.busy ? ui.html`<p class="community-feed-status" role="status">正在加载讨论…</p>` : state.communityError ? ui.html`<div class="community-feed-status" role="alert"><p>${esc(state.communityError)}</p><button type="button" data-action="community-retry">重新加载</button></div>` : !state.communityFocusedPost && channel !== "all" && !communityValue().trim() ? ui.html`<p class="community-feed-status">先选择或输入一个${kind}，看看大家在聊什么。</p>` : posts.length ? posts.map((post) => ui.html`
              <article class="community-post">
                <div class="community-post-meta"><span class="community-avatar" aria-hidden="true">${esc((post.authorName || ui.text("同")).slice(0, 1))}</span><div><b>${esc(post.authorName)}</b><time datetime="${esc(post.createdAt)}">${esc(formatDate(post.createdAt))}</time></div><span class="community-channel-badge">${esc(post.channels?.map((entry) => entry.label).join(" · ") || post.channelLabel || ui.text("全部社区"))}</span></div>
                <h4>${esc(post.topic)}</h4>
                <div class="formatted-text">${formatText(post.content)}</div>
                ${post.editedAt ? ui.html`<small class="community-edited">已编辑 · ${esc(formatDate(post.editedAt))}</small>` : ""}
                ${post.mine ? ui.html`<button type="button" class="community-edit-button" data-action="community-edit" data-id="${esc(post.id)}">编辑帖子</button>` : ""}
                <footer><button type="button" class="community-like ${post.likedByMe ? "is-liked" : ""}" aria-pressed="${Boolean(post.likedByMe)}" aria-label="${post.likedByMe ? ui.text("取消赞同") : ui.text("赞同")}" data-action="community-like" data-id="${esc(post.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H3V10h4Zm0 0 5-7c2 0 3 1 2 4l-1 3h5a2 2 0 0 1 2 2l-1 7a2 2 0 0 1-2 2H7"/></svg>赞同 <span>${post.likeCount || 0}</span></button>${post.mine || ["admin", "owner"].includes(state.user?.role) ? ui.html`<button type="button" data-action="community-delete" data-id="${esc(post.id)}">删除帖子</button>` : ""}</footer>
                <button type="button" class="community-replies-toggle" data-action="community-replies-toggle" data-id="${esc(post.id)}" aria-expanded="${communityReplies.thread(post.id).open}" aria-controls="community-thread-${esc(post.id)}">${communityReplies.thread(post.id).open ? ui.text("收起讨论") : ui.text("回复 / 讨论")}</button>
                ${communityThreadHtml(post.id)}
              </article>`).join("") : ui.html`<div class="community-empty"><span class="community-empty-icon">${conversationIcon}</span><h4>${state.communitySearch ? ui.text("这一批没有匹配的讨论") : ui.text("第一条讨论，从你开始")}</h4><p>${state.communitySearch ? ui.text("可继续加载更早内容，或换一个关键词。") : ui.text("这里还没有讨论，分享一个问题或一点经验吧。")}</p><div class="community-topic-hints"><span>选课交流</span><span>作业求助</span><span>学习搭子</span></div><button type="button" data-action="community-compose">发起第一条讨论 <span aria-hidden="true">↗</span></button></div>`}
          </div>
          ${!state.communityFocusedPost && data?.nextBefore ? `<button type="button" data-action="community-more" ${state.communityMoreLoading ? "disabled" : ""}>${state.communityMoreLoading ? ui.text("加载中…") : state.communitySearch ? ui.text("继续搜索更早讨论") : ui.text("加载更多讨论")}</button>` : ""}
        </section>
        <aside class="community-compose-column" aria-labelledby="communityComposeTitle">
          <section class="community-composer-card">
            <div class="community-compose-heading"><span>${conversationIcon}</span><div><h3 id="communityComposeTitle">发起讨论</h3><p>让交流从一个想法开始</p></div></div>
            <fieldset class="community-destinations"><legend>发布到（可多选）</legend>
              ${["all", "school", "major"].map((type) => { const value = type === "all" ? "" : state.communitySelections[type] ?? profile()[type] ?? ""; return `<label><input type="checkbox" data-community-destination="${type}" ${state.communityDraft.channels.includes(type) ? "checked" : ""} ${type !== "all" && !value ? "disabled" : ""}>${esc(type === "all" ? ui.text("全部社区") : (type === "school" ? ui.text("学校：") : ui.text("专业：")) + (value || ui.text("请先选择或填写")))}</label>`; }).join("")}
              <small>仅发布到勾选的频道；所有频道共享点赞、回复和匿名设置。</small>
            </fieldset>
            <label for="postTopic">讨论主题</label>
            <input id="postTopic" maxlength="40" value="${esc(state.communityDraft.topic)}" placeholder="例如 ECO101 / 选课建议">
            <label for="postContent">想和大家聊什么？</label>
            <textarea id="postContent" maxlength="1600" placeholder="写下你的问题，或分享一段学习经验……">${esc(state.communityDraft.content)}</textarea>
            <div class="community-compose-footer"><label class="community-anonymous"><input id="postAnon" type="checkbox" ${state.communityDraft.anonymous ? "checked" : ""}>匿名发布</label><button type="button" class="primary" data-action="community-post" ${canPost ? "" : "disabled"}>${state.communityPosting ? ui.text("发布中…") : ui.text("发布讨论")} <span aria-hidden="true">↗</span></button></div>
          </section>
          <p class="community-guidance">友善交流，尊重每一种声音。<br>分享时请留意自己和他人的隐私。</p>
        </aside>
      </div>
    `;
  }

  function classmatesPage() {
    const classmates = state.classmates?.classmates || [];
    const requests = state.classmates?.requests || { incoming: [], outgoing: [] };
    const active = classmates.find((item) => item.id === state.activeClassmateId) || null;
    if (state.classmateChatOpen) return state.classmateProfileOpen ? classmateProfilePage(active?.peer) : classmateChatPage(active);
    return ui.html`
      ${pageHeader("CLASSMATES", ui.text("同学"), "")}
      <div class="schedule-push-entry"><button type="button" data-action="open-push-settings">${ui.text("消息通知设置")}</button></div>
      <section class="two-col classmates-layout">
        <aside class="classmates-sidebar" aria-label="同学列表">
          <h2>添加同学</h2>
          <p class="muted">当前学校：${esc(state.classmates?.school || profile().school || ui.text("未填写"))}</p>
          <div class="inline-fields">
            <input id="classmateSbId" aria-label="同学的 SB ID（区分大小写）" maxlength="8" placeholder="输入 SB ID（区分大小写）" value="${esc(classmateListDraft)}">
            <button data-action="add-classmate">发送申请</button>
          </div>
          <details class="request-box" ${classmateRequestsOpen ? "open" : ""}>
            <summary>申请列表 ${(requests.incoming || []).length ? `<span class="dot"></span>` : ""}</summary>
            ${(requests.incoming || []).length ? requests.incoming.map((req) => ui.html`
              <div class="mini-row"><b>${esc(req.from?.name || ui.text("同学"))}</b><small>SB ID: ${esc(req.from?.sbId || "")}</small><button data-action="friend-accept" data-id="${esc(req.id)}">通过</button><button data-action="friend-ignore" data-id="${esc(req.id)}">忽略</button></div>
            `).join("") : ui.html`<p class="muted">还没有好友申请。</p>`}
            ${(requests.outgoing || []).length ? ui.html`<h3>已发送</h3>${requests.outgoing.map((req) => ui.html`<div class="mini-row"><b>${esc(req.to?.name || ui.text("同学"))}</b><small>等待对方通过</small></div>`).join("")}` : ""}
          </details>
          <h2>同学列表</h2>
          <div class="friend-list">
          ${classmates.length ? classmates.map((mate) => `
            <button class="friend-row ${mate.id === state.activeClassmateId ? "active" : ""}" data-action="select-classmate" data-id="${esc(mate.id)}">
              <span class="classmate-avatar" aria-hidden="true">${mate.peer?.avatarUrl ? `<img src="${esc(mate.peer.avatarUrl)}" alt="">` : esc(initials(mate.peer?.name))}</span>
              <span class="friend-info"><b>${esc(mate.peer?.name || ui.text("同学"))}</b>
              <small>SB ID: ${esc(mate.peer?.sbId || "")}</small>
              ${mate.lastMessage ? `<span class="friend-preview">${esc(mate.lastMessage.mine ? ui.text("你：") : "")}${esc(mate.lastMessage.content || "")}</span>` : ""}</span>
              ${mate.unreadCount > 0 ? ui.html`<span class="friend-unread" aria-label="${esc(mate.unreadCount)} 条未读消息">${mate.unreadCount > 99 ? "99+" : esc(mate.unreadCount)}</span>` : ""}
            </button>
          `).join("") : ui.html`<p class="muted">还没有添加同学。</p>`}
          </div>
        </aside>
      </section>
    `;
  }

  function classmateChatPage(active) {
    const pending = classmatePendingMessages.get(JSON.stringify([state.user?.id, state.activeClassmateId]));
    const messages = pending ? [...state.directMessages, pending] : state.directMessages;
    return ui.html`
      <section class="classmates-chat-view">
        <article class="chat-panel" data-chat-id="${esc(active?.id || "")}" aria-label="同学聊天">
          <header class="dm-header">
            <button class="dm-icon-button" data-action="back-classmates" title="返回同学列表" aria-label="返回同学列表"><svg aria-hidden="true"><use href="/classmates-icons.svg#back"></use></svg></button>
            ${active ? classmateProfileAvatar(active.peer) : ""}
            <div class="dm-peer"><h2>${esc(active?.peer?.name || ui.text("请选择一位同学"))}</h2>${active ? `<p>SB ID: ${esc(active.peer?.sbId || "")}${active.peer?.school ? ` · ${esc(active.peer.school)}` : ""}</p>` : ""}</div>
            ${headerDailyEntry()}
            <button class="dm-icon-button" data-action="refresh-classmates" title="刷新聊天" aria-label="刷新聊天"><svg aria-hidden="true"><use href="/classmates-icons.svg#refresh"></use></svg></button>
          </header>
          <div class="dm-list" role="log" aria-label="聊天记录">${messages.length ? messages.map((msg) => `<div class="dm-row ${msg.mine ? "mine" : ""}">${!msg.mine && active ? classmateProfileAvatar(active.peer) : ""}<div class="dm ${msg.mine ? "mine" : ""}">${!msg.mine ? `<span class="dm-sender">${esc(active?.peer?.name || ui.text("同学"))}</span>` : ""}<div class="dm-content">${esc(msg.content)}</div>${msg === pending ? pending.attachmentPreview : directAttachments.render(msg.attachments)}<small>${esc(msg.pending ? ui.text("正在发送") : formatDate(msg.createdAt))}</small></div></div>`).join("") : `<p class="empty">${state.busy ? ui.text("正在加载聊天记录…") : active ? ui.text("还没有聊天记录。先打个招呼吧。") : ui.text("选择同学后，这里会显示你们的聊天。")}</p>`}</div>
          <form class="dm-compose" data-dm-dropzone>
            <div class="dm-file-queue" aria-label="待发送附件">${dmAttachments.files().map((file, index) => {
              const preview = dmAttachments.preview(file);
              return ui.html`<div class="dm-pending-file">${preview ? ui.html`<img src="${esc(preview)}" alt="待发送图片：${esc(file.name)}">` : ui.markup('<span aria-hidden="true">文件</span>')}<span><b>${esc(file.name)}</b><small>${directAttachments.sizeLabel(file.size)}</small></span><button type="button" data-action="remove-dm-file" data-index="${index}" aria-label="移除附件：${esc(file.name)}">×</button></div>`;
            }).join("")}</div>
            <div class="dm-compose-row"><input id="dmFiles" type="file" multiple hidden><button class="dm-icon-button dm-attach" type="button" data-action="attach-dm" title="添加图片或文件" aria-label="添加图片或文件" ${active ? "" : "disabled"}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m21 11-8.5 8.5a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.9L15 6.5"/></svg></button><input id="dmInput" aria-label="聊天消息" autocomplete="off" maxlength="1200" placeholder="写消息，或添加图片、文件" value="${esc(state.directMessageDrafts[state.activeClassmateId] || "")}" ${active ? "" : "disabled"}><button class="send dm-icon-button" data-action="send-dm" type="submit" title="发送消息" aria-label="发送消息" ${active ? "" : "disabled"}><svg aria-hidden="true"><use href="/classmates-icons.svg#send"></use></svg></button></div>
            <p class="dm-send-status" role="status" aria-live="polite">可粘贴截图或拖入文件 · 单个 12 MB，合计 20 MB</p>
          </form>
        </article>
      </section>
    `;
  }

  function classmateProfileAvatar(peer) {
    const label = ui.message`查看${peer?.name || ui.text("同学")}的主页`;
    return `<button type="button" class="classmate-avatar peer-avatar-button" data-action="view-classmate-profile" title="${esc(label)}" aria-label="${esc(label)}">${peer?.avatarUrl ? `<img src="${esc(peer.avatarUrl)}" alt="">` : esc(initials(peer?.name))}</button>`;
  }

  function classmateProfilePage(peer) {
    return ui.html`
      <section class="classmates-chat-view peer-profile-page">
        <header class="dm-header">
          <button class="dm-icon-button" data-action="back-classmate-chat" title="返回聊天" aria-label="返回聊天"><svg aria-hidden="true"><use href="/classmates-icons.svg#back"></use></svg></button>
          <div class="dm-peer"><h2>${esc(peer?.name || ui.text("同学"))}的主页</h2></div>
          ${headerDailyEntry()}
        </header>
        <div class="peer-profile-body">
          <div class="peer-profile-cover">${peer?.backgroundUrl ? ui.html`<img src="${esc(peer.backgroundUrl)}" alt="${esc(peer.name)}的背景图片">` : ""}</div>
          <div class="peer-profile-info">
            <div class="peer-profile-summary">
              <span class="classmate-avatar peer-profile-avatar">${peer?.avatarUrl ? ui.html`<img src="${esc(peer.avatarUrl)}" alt="${esc(peer.name)}的头像">` : esc(initials(peer?.name))}</span>
              <div><h1>${esc(peer?.name || ui.text("同学"))}</h1><p>SB ID: ${esc(peer?.sbId || ui.text("未设置"))}</p></div>
            </div>
            <dl class="peer-profile-facts">
              <div><dt>学校</dt><dd>${esc(peer?.school || ui.text("未填写"))}</dd></div>
              <div><dt>专业</dt><dd>${esc(peer?.major || ui.text("未填写"))}</dd></div>
            </dl>
            <button class="primary" data-action="back-classmate-chat">发消息</button>
          </div>
        </div>
      </section>
    `;
  }

  function emailPage() {
    const reply = ui.html`<div class="mailbox-reply-layout">
        <article class="card mailbox-compose-card">
          <header class="mailbox-panel-heading"><h2>收到的邮件</h2><p>粘贴来信，告诉我你想怎样回复。</p></header>
          <label for="emailOriginal">邮件原文</label><textarea id="emailOriginal" rows="7" placeholder="把老师、TA、学校办公室或同学发来的邮件粘贴在这里"></textarea>
          <label>你想怎么回复<textarea id="emailGoal" placeholder="例如：我想礼貌申请延期 / 确认 meeting time / 解释我会晚交"></textarea></label>
          <div class="mailbox-reply-options"><label>回复语气<select id="emailTone"><option value="专业、自然">专业、自然</option><option value="更礼貌正式">更礼貌正式</option><option value="简短直接">简短直接</option></select></label><label>输出内容<select id="emailOutput"><option value="中文解读 + 英文回复">中文解读 + 英文回复</option><option value="只要英文回复">只要英文回复</option></select></label></div>
          ${emailDraft.error ? `<p class="mailbox-card-error" role="alert">${esc(emailDraft.error)}</p>` : ""}
          <div class="mailbox-compose-actions"><button type="button" class="primary" data-action="draft-email" ${emailDraft.generating ? "disabled" : ""}>${emailDraft.generating ? ui.text("正在生成…") : ui.text("解读并生成回复")}</button><span>生成草稿后，可复制并修改。</span></div>
        </article>
        <article class="card mailbox-result-card"><header class="mailbox-result-heading"><div><h2>建议回复</h2><p>看懂邮件重点，整理合适的英文回复。</p></div><button type="button" data-action="copy-output" ${!emailDraft.output || emailDraft.generating ? "disabled" : ""}>复制回复</button></header><div id="toolOutput" class="output-box mailbox-reply-output" aria-live="polite" aria-busy="${Boolean(emailDraft.generating)}">${emailDraft.generating ? ui.markup('<div class="mailbox-reply-empty"><span class="mailbox-writing-indicator" aria-hidden="true"></span><h3>正在整理邮件和回复…</h3><p>请稍候，你的来信与回复要求会保留。</p></div>') : emailDraft.output || ui.markup('<div class="mailbox-reply-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="m16 3 5 5-9 9H7v-5z"/></svg><h3>你的回复草稿会显示在这里</h3><p>填写来信与回复意图，即可开始。</p></div>')}</div></article>
      </div>`;
    return `${pageHeader("EMAIL ASSISTANT", ui.text("邮箱助手"), ui.text("读懂来信，写好回复，跟进重要安排。"))}${mailboxView.html(reply)}`;
  }

  function schedulePage() {
    if (state.dailyView === "today") return ui.html`
      <header class="page-header checklist-page-header">
        <div><h1 id="dailyTimelineTitle" tabindex="-1">${ui.getLanguage() === "en" ? "Today’s timeline" : "今日时间线"}</h1></div>
        <button type="button" data-action="daily-back">返回月历</button>
      </header>
      ${dailyChecklist.render(state.scheduleItems, state.courses, scheduleDailyOptions)}
    `;
    const model = scheduleMonthModel();
    state.scheduleMonth = model.month;
    state.scheduleSelectedDate = model.selectedDate;
    const draft = state.scheduleManualDraft;
    const parts = scheduleCalendarView.renderParts(model, { agendaView: state.scheduleAgendaView, agendaTypes: state.scheduleAgendaTypes, countdown: dueText });
    state.scheduleClockSignature = scheduleClockSignature(model);
    return ui.html`
      ${pageHeader("SCHEDULE", ui.text("日程"), ui.text("一个月历，收好你的课程、作业与生活安排。"))}
      <section class="schedule-layout">
        <div class="schedule-push-entry schedule-page-actions">
          <button type="button" data-action="open-push-settings">系统提醒设置</button>
        </div>
        <div id="scheduleCalendarView" class="planner-view">${parts.calendar}</div>
        ${scheduleCalendarView.courseManagementHtml(state.scheduleItems)}
        <details class="card schedule-manual" id="scheduleManual" ${state.scheduleManualOpen || state.scheduleDraftOrigin === "quick" && state.scheduleDrafts.length ? "open" : ""}>
          <summary><span><b>＋ 新增安排</b><small>${state.scheduleQuickText || state.scheduleDrafts.length ? ui.text("有本机草稿，展开继续核对") : ui.text("课程、作业截止、个人计划，都放在这里")}</small></span><span class="schedule-disclosure" aria-hidden="true">⌄</span></summary>
          ${scheduleQuickHtml(model)}
          ${state.scheduleDraftOrigin === "quick" ? scheduleReviewHtml() : ""}
          <details class="schedule-manual-fields" ${Object.entries(draft).some(([key, value]) => key !== "date" && value) ? "open" : ""}><summary>手动填写详细信息</summary>
          <div class="schedule-manual-form">
            <label class="schedule-field-wide">标题<input id="scheduleTitle" data-manual-field="title" maxlength="160" value="${esc(draft.title || "")}" placeholder="例如 复习 STA437 或 Essay 1 截止"></label>
            <label>类型<select id="scheduleKind" data-manual-field="kind">${[["EVENT", ui.text("个人安排")], ["DDL", ui.text("作业 / 截止")], ["LEC", "Lecture"], ["TUT", "Tutorial"]].map(([kind, label]) => `<option value="${kind}" ${(draft.kind || "EVENT") === kind ? "selected" : ""}>${label}</option>`).join("")}</select></label>
            <label>日期<input id="scheduleDate" data-manual-field="date" type="date" min="2000-01-01" max="2200-12-31" value="${esc(draft.date || model.selectedDate)}"></label>
            <label>开始 / 截止时间<input id="scheduleClock" data-manual-field="time" type="time" value="${esc(draft.time || "")}"></label>
            <label>结束时间（选填，当天）<input id="scheduleEndClock" data-manual-field="endTime" type="time" value="${esc(draft.endTime || "")}"></label>
            <label>课程（选填）<input id="scheduleCourse" data-manual-field="course" maxlength="80" value="${esc(draft.course || "")}" placeholder="例如 STA437"></label>
            <label>地点 / 链接（选填）<input id="scheduleLocation" data-manual-field="location" maxlength="160" value="${esc(draft.location || "")}" placeholder="教室、会议地点或提交入口"></label>
            <label class="schedule-field-wide">备注（选填）<textarea id="scheduleNotes" data-manual-field="notes" maxlength="600" placeholder="补充要求或备注">${esc(draft.notes || "")}</textarea></label>
            <div class="schedule-field-wide schedule-form-actions"><button class="primary" data-action="add-schedule" ${state.scheduleSaving ? "disabled" : ""}>${state.scheduleSaving ? ui.text("正在保存…") : ui.text("保存安排")}</button></div>
          </div>
          </details>
        </details>
        <details class="card planner-import" id="scheduleImportPanel" ${state.scheduleImportOpen || state.scheduleDraftOrigin === "file" && (state.scheduleImportBusy || state.scheduleDrafts.length) ? "open" : ""}>
          <summary><span>从课程文件导入</span><small>上传课表、syllabus 或课程资料，自动提取安排 ⌄</small></summary>
          <div class="schedule-upload">
          <div class="schedule-upload-intro">
            <span class="schedule-kicker">AI IMPORT</span>
            <h2>把课程文件变成日程</h2>
            <p>上传 syllabus 提取 quiz、考试和作业时间；已有课程会自动去重。课表按每周重复，并根据学校校历跳过停课日期。</p>
            <div class="schedule-steps" aria-label="导入步骤"><span><b>1</b> 上传文件</span><span><b>2</b> 核对时间</span><span><b>3</b> 开始倒计时</span></div>
          </div>
          <div class="schedule-upload-controls">
            <div class="schedule-file-row">
              <label class="schedule-file-picker ${state.scheduleImportBusy || state.scheduleDrafts.length ? "is-disabled" : ""}">
                <input id="scheduleFile" aria-label="选择课程文件" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.json" ${state.scheduleImportBusy || state.scheduleDrafts.length ? "disabled" : ""}>
                <span class="schedule-file-symbol" aria-hidden="true">↑</span>
                <span><strong id="scheduleFileName">${esc(state.scheduleUploadFile?.name || ui.text("选择课程文件"))}</strong><small>课表截图、PDF、Word、PPT、Excel 或文字文件</small></span>
              </label>
              <button type="button" class="schedule-remove-file" data-action="remove-schedule-file" ${state.scheduleUploadFile ? "" : "hidden"} ${state.scheduleImportBusy && !scheduleExtractionRequest ? "disabled" : ""}>移除文件</button>
            </div>
            <div class="schedule-upload-bottom"><small>PDF ≤ 8 MB · 其他文件 ≤ 12 MB</small><button class="primary" data-action="extract-schedule" ${state.scheduleImportBusy || state.scheduleDrafts.length ? "disabled" : ""}>${state.scheduleImportBusy ? ui.text("处理中…") : ui.text("AI 提取时间")}</button></div>
          </div>
          ${state.scheduleImportStatus ? `<p class="schedule-import-status" role="status" aria-live="polite">${esc(state.scheduleImportStatus)}</p>` : ""}
          </div>
        ${state.scheduleDraftOrigin === "file" ? scheduleReviewHtml() : ""}
        </details>
        <div id="scheduleAgendaView" class="planner-view">${parts.agenda}</div>
        <p class="schedule-timezone">日程按录入的日期和钟点显示，出国或切换时区后保持一致。<br>Lecture / Tutorial 按结束时间自动完成；未填写结束时间时，按课表记录的开始时间处理。</p>
      </section>
    `;
  }

  function scheduleMonthModel() {
    return scheduleCalendarView.buildModel({ items: state.scheduleItems || [], month: state.scheduleMonth, selectedDate: state.scheduleSelectedDate });
  }

  function scheduleQuickHtml(model) {
    const blocked = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    const voiceBusy = state.scheduleVoicePhase !== "idle" || state.scheduleVoicePending;
    return ui.html`<section class="schedule-quick" aria-label="白话或语音新增安排" aria-busy="${Boolean(state.scheduleImportBusy && state.scheduleDraftOrigin === "quick")}">
      <label for="scheduleQuickText">说说你的安排</label><p>可以一次描述多件事。未提日期时使用所选的 ${esc(model.selectedDate)}；“明天、下周”按今天计算。</p>
      <textarea id="scheduleQuickText" maxlength="6000" placeholder="比如：明天下午三点到四点在图书馆讨论作业；周五晚上八点交 STA437 作业。" ${blocked ? "disabled" : ""}>${esc(state.scheduleQuickText)}</textarea>
      <div class="schedule-quick-actions"><button class="${state.scheduleVoicePhase === "recording" ? "is-recording" : ""}" data-action="schedule-voice" ${state.scheduleVoicePhase === "stopping" || state.scheduleVoicePending || state.scheduleVoicePhase === "idle" && (blocked || !scheduleVoiceRecorder.supported) ? "disabled" : ""}>${state.scheduleVoicePhase === "recording" ? ui.text("结束录音") : state.scheduleVoicePhase === "requesting" ? ui.text("取消录音") : ui.text("语音输入")}</button>
        <label class="schedule-audio-picker ${blocked || voiceBusy ? "is-disabled" : ""}">导入语音<input id="scheduleAudioFile" type="file" aria-label="导入语音文件" accept=".mp3,.mp4,.m4a,.wav,.webm,.mpeg,.mpga" ${blocked || voiceBusy ? "disabled" : ""}></label>
        <button data-action="schedule-voice-retry" ${state.scheduleVoiceFile && !voiceBusy ? "" : "hidden"} ${blocked ? "disabled" : ""}>重试转写</button>
        <button class="primary" data-action="parse-schedule-text" ${blocked || voiceBusy ? "disabled" : ""}>${state.scheduleImportBusy && state.scheduleDraftOrigin === "quick" ? ui.text("正在整理…") : ui.text("AI 整理安排")}</button>
        <button data-action="cancel-schedule-parse" ${scheduleQuickRequest ? "" : "hidden"}>取消整理</button>
      </div>
      <p class="schedule-voice-hint">${scheduleVoiceRecorder.supported ? ui.text("结束录音后会转成文字，可修改后再整理。录音最多 2 分钟，语音文件最多 8 MB。") : ui.text("直接录音需要安全连接和浏览器支持；可导入语音文件，或点手机键盘的麦克风输入。")}</p>
      ${state.scheduleDrafts.length && state.scheduleDraftOrigin === "file" ? ui.html`<p>请先确认或取消课程文件的待加入项目，再整理新的安排。</p>` : ""}
      <p id="scheduleVoiceStatus" role="status" aria-live="polite" ${state.scheduleVoiceMessage ? "" : "hidden"}>${esc(state.scheduleVoiceMessage)}</p>
      <p id="scheduleQuickStatus" class="schedule-import-status" role="status" aria-live="polite" ${state.scheduleQuickStatus ? "" : "hidden"}>${esc(state.scheduleQuickStatus)}</p>
    </section>`;
  }

  function updateScheduleVoiceUi() {
    const button = root.querySelector('[data-action="schedule-voice"]');
    if (!button) return;
    const busy = state.scheduleVoicePhase !== "idle" || state.scheduleVoicePending;
    const blocked = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    button.textContent = state.scheduleVoicePhase === "recording" ? ui.text("结束录音") : state.scheduleVoicePhase === "requesting" ? ui.text("取消录音") : ui.text("语音输入");
    button.disabled = state.scheduleVoicePending || state.scheduleVoicePhase === "stopping" || state.scheduleVoicePhase === "idle" && (blocked || !scheduleVoiceRecorder.supported);
    button.classList.toggle("is-recording", state.scheduleVoicePhase === "recording");
    const status = $("scheduleVoiceStatus");
    status.textContent = state.scheduleVoiceMessage; status.hidden = !state.scheduleVoiceMessage;
    root.querySelector('[data-action="parse-schedule-text"]').disabled = blocked || busy;
    $("scheduleAudioFile").disabled = blocked || busy;
    $("scheduleAudioFile").closest("label").classList.toggle("is-disabled", blocked || busy);
    const retry = root.querySelector('[data-action="schedule-voice-retry"]');
    retry.hidden = !state.scheduleVoiceFile || busy; retry.disabled = blocked;
  }

  function cancelScheduleVoice() {
    if (scheduleVoiceRequest) state.scheduleVoiceMessage = ui.text("已取消语音转写，原有文字已保留。");
    scheduleVoiceRequest?.abort(); scheduleVoiceRequest = null;
    state.scheduleVoicePending = false;
    if (scheduleVoiceRecorder.phase !== "idle") scheduleVoiceRecorder.cancel();
    updateScheduleVoiceUi();
  }

  async function transcribeScheduleVoice(file) {
    if (!file || state.scheduleImportBusy || state.scheduleDrafts.length || state.scheduleVoicePending) return;
    const userId = state.user?.id;
    if (!userId) return;
    const controller = new AbortController();
    scheduleVoiceRequest = controller;
    state.scheduleVoiceFile = file; state.scheduleVoicePending = true;
    state.scheduleVoiceMessage = ui.text("正在把语音转成文字…"); updateScheduleVoiceUi();
    try {
      const [payload] = await readFiles([file], 8 * 1024 * 1024);
      if (controller.signal.aborted) return;
      const result = await api("/api/schedule/transcribe", { method: "POST", signal: controller.signal, body: payload });
      if (controller.signal.aborted || state.user?.id !== userId) return;
      const text = [state.scheduleQuickText.trim(), result.text].filter(Boolean).join("\n");
      if (text.length > 6000) throw new Error(ui.text("合并后的文字超过 6000 字，请先缩短输入内容，再重试转写。"));
      state.scheduleQuickText = text;
      if ($("scheduleQuickText")) $("scheduleQuickText").value = text;
      state.scheduleVoiceFile = null;
      state.scheduleVoiceMessage = ui.text("已转成文字，可修改后点击“AI 整理安排”。");
    } catch (error) { if (!controller.signal.aborted && state.user?.id === userId) state.scheduleVoiceMessage = error.message || ui.text("语音转写失败，可以重试。"); }
    finally {
      if (scheduleVoiceRequest === controller) { scheduleVoiceRequest = null; state.scheduleVoicePending = false; updateScheduleVoiceUi(); }
    }
  }

  function setScheduleImportStatus(message) {
    if (state.scheduleDraftOrigin === "quick") state.scheduleQuickStatus = message;
    else state.scheduleImportStatus = message;
  }

  function updateScheduleQuickUi() {
    const section = root.querySelector(".schedule-quick");
    if (!section) return;
    const busy = state.scheduleImportBusy && state.scheduleDraftOrigin === "quick";
    section.setAttribute("aria-busy", String(busy));
    const status = $("scheduleQuickStatus");
    status.hidden = !state.scheduleQuickStatus;
    status.textContent = state.scheduleQuickStatus;
    $("scheduleQuickText").disabled = state.scheduleImportBusy || Boolean(state.scheduleDrafts.length);
    const button = section.querySelector('[data-action="parse-schedule-text"]');
    button.textContent = busy ? ui.text("正在整理…") : ui.text("AI 整理安排");
    section.querySelector('[data-action="cancel-schedule-parse"]').hidden = !scheduleQuickRequest;
    updateScheduleVoiceUi();
  }

  function revealScheduleReview() {
    requestAnimationFrame(() => {
      if (state.page !== "schedule") return;
      const heading = root.querySelector(".schedule-review > h2");
      if (!heading) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  }

  async function parseScheduleQuick() {
    if (state.scheduleImportBusy || state.scheduleVoicePending || state.scheduleVoicePhase !== "idle" || state.scheduleDrafts.length) return;
    const text = state.scheduleQuickText.trim();
    if (!text) throw new Error(ui.text("先写下或说出你的安排，例如“明天下午三点去图书馆”。"));
    const userId = state.user.id;
    const controller = new AbortController();
    scheduleQuickRequest = controller;
    const started = Date.now();
    state.scheduleDraftOrigin = "quick"; state.scheduleImportBusy = true;
    state.scheduleQuickStatus = ui.text("正在整理日期、时间和安排内容…"); updateScheduleQuickUi();
    const progress = window.setInterval(() => {
      if (state.user?.id !== userId) { controller.abort(); return; }
      const seconds = Math.floor((Date.now() - started) / 1000);
      state.scheduleQuickStatus = ui.message`${seconds >= 12 ? ui.text("AI 仍在整理，请稍候；也可取消后重试。") : ui.text("正在整理日期、时间和安排内容…")}（已等待 ${seconds} 秒）`;
      const status = $("scheduleQuickStatus");
      if (status) status.textContent = state.scheduleQuickStatus;
    }, 1000);
    const timeout = window.setTimeout(() => controller.abort("timeout"), 65000);
    let reveal = false;
    try {
      const result = await api("/api/schedule/parse-text", { method: "POST", signal: controller.signal, body: { text, selectedDate: state.scheduleSelectedDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      if (state.user?.id !== userId || controller.signal.aborted) return;
      state.scheduleReviewError = "";
      state.scheduleDrafts = result.items; state.scheduleSource = ui.text("白话 / 语音输入");
      state.scheduleCalendar = null; state.scheduleFromDate = "";
      state.scheduleQuickStatus = result.items.length ? ui.message`整理出 ${result.items.length} 条安排，请核对后确认加入。${result.duplicateCount ? ui.message`${result.duplicateCount} 条重复安排已标记，默认不勾选。` : ""}${result.clarification || ""}` : result.clarification || (result.duplicateCount ? ui.text("这些安排已存在，已跳过重复项目。") : ui.text("还没有找到明确安排，请补充日期、时间或事情内容。"));
      reveal = Boolean(result.items.length);
    } catch (error) {
      if (state.user?.id === userId) state.scheduleQuickStatus = controller.signal.aborted
        ? controller.signal.reason === "timeout" ? ui.text("整理超时，原文已保留，可重试或手动填写。") : ui.text("已取消整理，原文已保留。")
        : error.message;
    } finally {
      window.clearInterval(progress); window.clearTimeout(timeout);
      if (scheduleQuickRequest === controller) scheduleQuickRequest = null;
      if (state.user?.id === userId) {
        state.scheduleImportBusy = false;
        if (state.page === "schedule") { render(); if (reveal) revealScheduleReview(); }
      }
    }
  }

  function scheduleClockSignature(model) {
    return JSON.stringify([model.today, model.next?.docId, model.upcoming.length, model.completed.length, model.overdue.length, model.ongoing.map((item) => item.docId)]);
  }

  function scheduleReviewHtml() {
    if (!state.scheduleDrafts.length) return "";
    return ui.html`<article class="card schedule-review"><p data-draft-storage role="status">${ui.text(draftSaveError ? "本机草稿保存失败，请保留页面。" : "草稿仅保存在本机，确认后才加入账号日程。")}</p><h2 tabindex="-1">核对提取结果（${state.scheduleDrafts.length} 条）</h2>
      <p>${esc(state.scheduleSource)} · ${ui.text("先看课程和时间，勾选要加入的项目；需要更改时再点「修改」。")}</p>
      <fieldset ${state.scheduleImportBusy ? "disabled" : ""}>
      ${state.scheduleDrafts.some((item) => item.weekly) ? scheduleCalendarHtml() : ""}
      <div class="schedule-review-toolbar"><label><input type="checkbox" data-review-select-all>全选</label><span data-review-selected-count aria-live="polite">已选 ${state.scheduleDrafts.filter((item) => item.selected).length} 项</span><button type="button" data-action="collapse-schedule-review">收起全部</button></div>
      <div class="schedule-review-validation" data-review-validation role="status" aria-live="polite" hidden><b data-review-validation-text></b><button type="button" data-action="focus-schedule-issue">定位待补充项</button></div>
      ${state.scheduleDrafts.map((item, index) => scheduleDraftHtml(item, index)).join("")}
      <div class="schedule-review-actions">${scheduleSaveProgressHtml()}<span data-review-selected-count aria-live="polite">已选 ${state.scheduleDrafts.filter((item) => item.selected).length} 项</span><button class="primary" data-action="confirm-schedule">${state.scheduleImportProgress ? ui.text("正在加入…") : ui.text("确认加入")}</button><button data-action="cancel-schedule">取消</button></div>
      </fieldset>
      ${state.scheduleDraftOrigin === "file" && state.scheduleImportedCourses.length ? ui.html`<p class="schedule-review-footnote">已识别的课程已自动加入「对话与课程」，取消预览不会删除课程。</p>` : ""}
      </article>`;
  }

  function scheduleDraftSummary(item) {
    const valid = item.weekly ? scheduleImport.validWeekly(item.weekly) : scheduleImport.validTime(item.startsAt);
    const parts = scheduleImport.draftDateTime(item);
    return {
      title: item.title.trim() || ui.text("未命名项目"), kind: item.kind === "EVENT" ? ui.text("个人安排") : item.kind,
      time: item.weekly ? ui.message`每周${item.weekly.weekdays.map((weekday) => (ui.getLanguage() === "en" ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["日", "一", "二", "三", "四", "五", "六"])[weekday]).join("、") || ui.text("（待补星期）")} ${item.weekly.startTime || ui.text("时间待补充")}${item.weekly.endTime ? `–${item.weekly.endTime}` : ""}` : valid ? `${item.startsAt.replace("T", " ")}${item.endsAt ? ` → ${item.endsAt.replace("T", " ")}` : ""}` : parts.date ? `${parts.date} · ${item.timeAmbiguity ? ui.message`“${item.timeAmbiguity.text}”待确认时段` : ui.text("时间待补充")}` : parts.time ? ui.message`日期待补充 · ${parts.time}` : ui.text("日期 / 时间待补充"),
      context: [item.course, item.location].filter(Boolean).join(" · "), notes: item.notes.trim(),
      warning: item.warning || ""
    };
  }

  function scheduleDraftHtml(item, index) {
    const summary = scheduleDraftSummary(item);
    const parts = scheduleImport.draftDateTime(item);
    const open = scheduleDraftDisclosure.get(item) === true;
    return ui.html`<section class="schedule-draft" data-draft="${index}">
      <label class="schedule-review-select"><input type="checkbox" data-draft-field="selected" aria-label="加入日程：${esc(summary.title)}" ${item.selected ? "checked" : ""}></label>
      <details class="schedule-draft-editor" data-review-editor="${index}" ${open ? "open" : ""}>
        <summary class="schedule-draft-summary"><b data-review-title>${esc(summary.title)}</b><span class="schedule-review-toggle"><span class="schedule-review-edit-label">修改</span><span class="schedule-review-close-label">收起</span><span class="schedule-review-chevron" aria-hidden="true">⌄</span></span>
          <span class="schedule-review-meta"><span data-review-kind>${esc(summary.kind)}</span><span data-review-time>${esc(summary.time)}</span></span>
          <span class="schedule-review-context" data-review-context ${summary.context ? "" : "hidden"}>${esc(summary.context)}</span>
          <span class="schedule-review-required" data-review-required hidden></span>
          <span class="schedule-review-duplicate" data-review-duplicate ${scheduleImport.duplicateNotice(item) ? "" : "hidden"}>${esc(scheduleDraftDuplicateSummary(item))}</span>
          <span class="schedule-review-warning" data-review-warning ${summary.warning ? "" : "hidden"}>有待核对信息，展开查看</span>
        </summary>
        <div class="schedule-draft-fields">
        ${item.timeAmbiguity ? ui.html`<div class="schedule-time-choices" role="group" aria-label="确认原文时间" data-review-time-choices><p>已识别“${esc(item.timeAmbiguity.text)}”，请选择时段（均为上述日期）：</p>${item.timeAmbiguity.options.map((time) => `<button type="button" data-action="choose-schedule-time" data-time="${esc(time)}" aria-pressed="${parts.time === time}">${time.startsWith("00:") ? ui.text("当天凌晨") : time.startsWith("12:") ? ui.text("中午") : Number(time.slice(0, 2)) < 12 ? ui.text("上午") : Number(time.slice(0, 2)) < 18 ? ui.text("下午") : ui.text("晚上")} ${esc(time)}</button>`).join("")}</div>` : ""}
        <div class="inline-fields"><label>类型<select data-draft-field="kind">${(item.weekly ? ["LEC", "TUT"] : ["EVENT", "DDL", "LEC", "TUT"]).map((kind) => `<option value="${kind}" ${item.kind === kind ? "selected" : ""}>${kind === "EVENT" ? ui.text("个人安排") : kind}</option>`).join("")}</select></label>
        ${item.weekly ? ui.html`<label>每周上课时间<input type="time" data-weekly-field="startTime" value="${esc(item.weekly.startTime)}"></label><label>结束时间<input type="time" data-weekly-field="endTime" value="${esc(item.weekly.endTime)}"></label>` : ui.html`<label>日期<input type="date" data-draft-field="date" value="${esc(parts.date)}"></label><label><span data-review-time-label>时间${!parts.time ? item.timeAmbiguity ? ui.text("（待确认时段）") : ui.text("（待补充）") : ""}</span><input type="time" data-draft-field="time" value="${esc(parts.time)}"></label><label>结束日期与时间（选填）<input type="datetime-local" data-draft-field="endsAt" value="${esc(item.endsAt || "")}"></label>`}</div>
        ${item.weekly ? ui.html`<div class="schedule-weekdays" aria-label="每周上课日">${["日", "一", "二", "三", "四", "五", "六"].map((day, weekday) => ui.html`<label><input type="checkbox" data-weekday="${weekday}" ${item.weekly.weekdays.includes(weekday) ? "checked" : ""}>周${day}</label>`).join("")}</div><p class="muted">每周重复；只在授课日安排，跳过官网停课日期。</p>` : ""}
        <label>标题<input data-draft-field="title" value="${esc(item.title)}" maxlength="160"></label>
        <div class="inline-fields"><label>课程<input data-draft-field="course" value="${esc(item.course)}"></label><label>地点 / 链接<input data-draft-field="location" value="${esc(item.location)}"></label></div>
        <label>备注<textarea data-draft-field="notes">${esc(item.notes)}</textarea></label>
        ${item.evidence ? ui.html`<p class="muted">原文：${esc(item.evidence)}</p>` : ""}
        <p class="schedule-review-duplicate" data-review-detail-duplicate ${scheduleImport.duplicateNotice(item) ? "" : "hidden"}>${esc(ui.text(scheduleImport.duplicateNotice(item)))}</p>
        <p class="schedule-warning" data-review-detail-warning ${item.warning ? "" : "hidden"}>${item.warning ? ui.message`需核对：${esc(item.warning)}` : ""}</p>
        </div>
      </details>
    </section>`;
  }

  function refreshScheduleDraftSummary(section, item) {
    if (!section || !item) return;
    const summary = scheduleDraftSummary(item);
    for (const key of ["title", "kind", "time", "context"]) {
      const element = section.querySelector(`[data-review-${key}]`);
      if (!element) continue;
      const value = summary[key];
      element.textContent = value || "";
      element.hidden = !value;
    }
    const warning = section.querySelector("[data-review-warning]");
    if (warning) warning.hidden = !summary.warning || scheduleImport.draftIssues(item).length > 0;
    const detailWarning = section.querySelector("[data-review-detail-warning]");
    if (detailWarning) { detailWarning.textContent = summary.warning ? ui.message`需核对：${summary.warning}` : ""; detailWarning.hidden = !summary.warning; }
    section.querySelectorAll('[data-action="choose-schedule-time"]').forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.time === scheduleImport.draftDateTime(item).time)));
    applyScheduleDraftValidation(section, item);
    updateScheduleReviewValidationNotice();
    const duplicate = section.querySelector("[data-review-duplicate]");
    if (duplicate) { duplicate.textContent = scheduleDraftDuplicateSummary(item); duplicate.hidden = !duplicate.textContent; }
    const detailDuplicate = section.querySelector("[data-review-detail-duplicate]");
    if (detailDuplicate) { detailDuplicate.textContent = ui.text(scheduleImport.duplicateNotice(item)); detailDuplicate.hidden = !detailDuplicate.textContent; }
    section.querySelector('[data-draft-field="selected"]').setAttribute("aria-label", ui.message`加入日程：${summary.title}`);
  }

  function scheduleDraftDuplicateSummary(item) {
    if (!scheduleImport.duplicateNotice(item)) return "";
    const review = item.duplicateReview;
    return review.duplicate ? ui.text("已有安排，默认不选") : review.coverageUnknown ? ui.text("有重复安排，学期范围待核对") : ui.message`仅添加 ${review.newCount} 次新增安排`;
  }

  function applyScheduleDraftValidation(section, item) {
    const allIssues = scheduleImport.draftIssues(item);
    const issues = item.selected ? allIssues : [];
    const timeLabel = section.querySelector("[data-review-time-label]");
    if (timeLabel) timeLabel.textContent = scheduleImport.draftDateTime(item).time ? ui.text("时间") : item.timeAmbiguity ? ui.text("时间（待确认时段）") : ui.text("时间（待补充）");
    section.classList.toggle("has-input-issues", issues.length > 0);
    const badge = section.querySelector("[data-review-required]");
    if (badge) { badge.textContent = allIssues.length ? ui.message`待补充：${allIssues.map((issue) => ui.text(issue.label)).join("、")}` : ""; badge.hidden = !allIssues.length; }
    section.querySelectorAll('.schedule-draft-fields [data-draft-field], [data-weekly-field], .schedule-weekdays').forEach((control) => {
      const field = control.dataset.draftField || control.dataset.weeklyField || "weekdays";
      const issue = issues.find((entry) => entry.field === field);
      const id = `schedule-issue-${section.dataset.draft}-${field}`;
      let hint = section.querySelector(`#${id}`);
      if (issue) {
        control.setAttribute("aria-invalid", "true"); control.setAttribute("aria-describedby", id);
        if (field === "weekdays") control.setAttribute("tabindex", "-1");
        if (!hint) { hint = document.createElement("small"); hint.id = id; hint.className = "schedule-field-error"; (control.closest("label") || control).append(hint); }
        hint.textContent = issue.message;
      } else { control.removeAttribute("aria-invalid"); control.removeAttribute("aria-describedby"); hint?.remove(); }
    });
  }

  function updateScheduleReviewValidationNotice() {
    const notice = root.querySelector("[data-review-validation]");
    if (!notice) return;
    const pending = state.scheduleDrafts.filter((item) => item.selected && scheduleImport.draftIssues(item).length);
    const needsCalendar = !state.scheduleCalendar && state.scheduleDrafts.some((item) => item.selected && item.weekly);
    notice.hidden = !pending.length && !needsCalendar && !state.scheduleReviewError;
    notice.querySelector("[data-review-validation-text]").textContent = state.scheduleReviewError || (needsCalendar ? ui.text(state.scheduleCalendarScopes.length ? "请先匹配校历，或手动确认学期范围，再加入每周课程。" : "请补充一次学期范围，再加入每周课程。") : pending.length ? ui.message`已选项目中有 ${pending.length} 项待补充，点开修改或取消勾选。` : "");
    notice.querySelector('[data-action="focus-schedule-issue"]').hidden = !pending.length && !needsCalendar;
  }

  function focusScheduleDraftIssue() {
    if (!state.scheduleCalendar && state.scheduleDrafts.some((item) => item.selected && item.weekly)) {
      const calendar = root.querySelector("#scheduleCalendarDetails");
      if (calendar) {
        state.scheduleCalendarOpen = true;
        calendar.open = true;
        const matcher = calendar.querySelector("[data-calendar-matcher]");
        if (!matcher) { state.scheduleCalendarEditing = true; calendar.querySelector("details").open = true; }
        const fields = [...(matcher || calendar).querySelectorAll("input, select")];
        (fields.find((field) => !field.value) || fields[0])?.focus({ preventScroll: true });
        calendar.scrollIntoView({ block: "center" }); return;
      }
    }
    const section = root.querySelector(".schedule-draft.has-input-issues");
    if (!section) { root.querySelector("[data-review-validation]")?.scrollIntoView({ block: "center" }); return; }
    const details = section.querySelector("details");
    details.open = true;
    const item = state.scheduleDrafts[Number(section.dataset.draft)];
    scheduleDraftDisclosure.set(item, true);
    const field = section.querySelector('[aria-invalid="true"]');
    field?.focus({ preventScroll: true });
    (field || section).scrollIntoView({ block: "center" });
  }

  function collapseScheduleReview() {
    state.scheduleDrafts.forEach((item) => scheduleDraftDisclosure.set(item, false));
    state.scheduleCalendarOpen = false;
    root.querySelectorAll("[data-review-editor], #scheduleCalendarDetails").forEach((details) => { details.open = false; });
  }

  function selectScheduleDrafts(selected) {
    if (state.scheduleImportBusy) return;
    state.scheduleReviewError = "";
    state.scheduleDrafts.forEach((item) => { item.selected = selected; item.selectionTouched = true; });
    root.querySelectorAll('[data-draft-field="selected"]').forEach((input) => { input.checked = selected; });
    updateSchedulePreviewCount();
  }

  function scheduleCalendarHtml() {
    const calendar = state.scheduleCalendar;
    const draft = state.scheduleCalendarDraft;
    let count = null;
    try { if (calendar) count = scheduleImport.deduplicate(scheduleImport.expandWeekly(state.scheduleDrafts.filter((item) => item.selected), calendar, { fromDate: state.scheduleFromDate }), state.scheduleItems).items.length; } catch {}
    return ui.html`<details class="schedule-calendar" id="scheduleCalendarDetails" ${state.scheduleCalendarOpen ? "open" : ""}>
      <summary class="schedule-calendar-summary"><span><strong>学期与停课规则</strong>${calendar?.campus || calendar?.faculty ? `<span class="schedule-calendar-count">${esc([calendar.campus, calendar.faculty].filter(Boolean).join(" · "))}</span>` : ""}<span class="schedule-calendar-range">${calendar ? calendar.teachingPeriods.map((period) => `${esc(period.startDate)} — ${esc(period.endDate)}`).join("；") : ui.text(state.scheduleCalendarScopes.length ? "待匹配校历" : "待补充学期范围")}</span><span class="schedule-calendar-count" data-schedule-preview-count>${calendar ? count !== null ? ui.message`新增 ${count} 次安排（自动跳过重复）` : ui.text("课程信息补齐后显示安排数量") : ui.text(state.scheduleCalendarScopes.length ? "补齐缺少的信息，即可读取校历存档。" : "所有每周课程共用，只需填写一次。")}</span></span><span class="schedule-review-toggle"><span class="schedule-review-edit-label">查看 / 修改</span><span class="schedule-review-close-label">收起</span><span class="schedule-review-chevron" aria-hidden="true">⌄</span></span></summary>
      <div class="schedule-calendar-details"><p>${esc(ui.text(!calendar && state.scheduleCalendarScopes.length ? "课程已识别。补齐下方信息，即可匹配校历存档。" : state.scheduleCalendarNotice))}</p>
      ${calendar ? ui.html`<p><strong>${esc([calendar.school, calendar.campus, calendar.faculty, calendar.label].filter(Boolean).join(" · "))}</strong></p><p>从 ${esc(state.scheduleFromDate)} 起生成；自动跳过停课日期。</p>
      <p>停课：${calendar.breaks.length ? calendar.breaks.map((pause) => `${esc(pause.startDate)}${pause.endDate !== pause.startDate ? ` — ${esc(pause.endDate)}` : ""} ${esc(pause.label)}`).join("；") : ui.text("本次校历未列出范围内的停课日")}</p>
      ${(calendar.sources || []).map((source) => `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)}</a>`).join(" · ")}` : !state.scheduleCalendarScopes.length ? ui.html`<p class="schedule-warning">只需填写一次学期范围，所有已识别的每周课程都会使用它。</p>` : ""}
      ${!calendar && state.scheduleCalendarScopes.length ? scheduleCalendarMatcherHtml() : ""}
      <details id="scheduleCalendarEditor" ${state.scheduleCalendarEditing || !calendar && !state.scheduleCalendarScopes.length ? "open" : ""}><summary>手动确认或调整本学期</summary><div class="inline-fields"><label>授课开始<input type="date" data-calendar-field="startDate" value="${esc(draft.startDate)}"></label><label>最后授课日<input type="date" data-calendar-field="endDate" value="${esc(draft.endDate)}"></label></div><label>停课日期（每行一个日期或起止范围）<textarea data-calendar-field="breaks" placeholder="2026-10-12&#10;2026-10-26 / 2026-10-30">${esc(draft.breaks)}</textarea></label></details>
      </div></details>${calendar?.notice ? `<p class="schedule-warning">${esc(ui.text(calendar.notice))}</p>` : ""}`;
  }

  function scheduleCalendarMatcherHtml() {
    const match = state.scheduleCalendarMatch;
    return ui.html`<div data-calendar-matcher>
      ${match.campus ? ui.html`<p>已确定校区 <strong>${esc(match.campus)}</strong></p>` : ""}
      <div class="inline-fields"><label>年份<input type="number" min="2000" max="2100" data-calendar-match="year" value="${esc(match.year)}" placeholder="2027"></label>
      <label>学期<select data-calendar-match="season"><option value="">请选择学期</option>${["winter", "spring", "summer", "fall", "full-year"].map((value) => `<option value="${value}" ${match.season === value ? "selected" : ""}>${{ winter: "Winter", spring: "Spring", summer: "Summer", fall: "Fall", "full-year": "Fall–Winter" }[value]}</option>`).join("")}</select></label></div>
      <label>${ui.text(match.campus ? "学院" : "校区 / 学院")}<select data-calendar-match="scopeId"><option value="">${ui.text(match.campus ? "请选择课表所属学院" : "请选择课表所属校区 / 学院")}</option>${state.scheduleCalendarScopes.map((scope) => `<option value="${esc(scope.id)}" ${match.scopeId === scope.id ? "selected" : ""}>${esc(match.campus ? scope.faculty : scope.label)}</option>`).join("")}</select></label>
      <p><button type="button" data-action="match-schedule-calendar" ${state.scheduleCalendarMatching ? "disabled" : ""}>${state.scheduleCalendarMatching ? ui.text("正在匹配存档…") : ui.text("匹配校历存档")}</button></p>
      ${state.scheduleCalendarMatchNotice ? `<p class="schedule-warning" role="status">${esc(ui.text(state.scheduleCalendarMatchNotice))}</p>` : ""}
      </div>`;
  }

  async function matchScheduleCalendar() {
    if (state.scheduleImportBusy || !state.scheduleDrafts.length) return;
    const match = state.scheduleCalendarMatch;
    if (!match.year || !match.season || !match.scopeId) {
      state.scheduleCalendarMatchNotice = ui.text("请补齐上方缺少的信息。");
      state.scheduleCalendarOpen = true;
      render(); focusScheduleDraftIssue(); return;
    }
    const userId = state.user.id;
    const drafts = state.scheduleDrafts;
    state.scheduleCalendarMatching = true;
    state.scheduleImportBusy = true;
    state.scheduleCalendarMatchNotice = "";
    render();
    try {
      const courseCodes = [...new Set(drafts.map((item) => item.course).join(" ").match(/\b[A-Z]{2,4}\d{2,4}(?:[A-Z]\d[A-Z]?)?\b/g) || [])];
      const result = await api("/api/schedule/calendar", { method: "POST", body: { year: Number(match.year), season: match.season, scopeId: match.scopeId, courseCodes } });
      if (state.user?.id !== userId || state.scheduleDrafts !== drafts) return;
      if (!result.calendar) {
        state.scheduleCalendarMatchNotice = ui.text("存档中暂时没有这个学期的校历。请核对所选范围，或展开下方手动填写；已识别的课程仍保留。");
        return;
      }
      const calendar = result.calendar;
      state.scheduleCalendar = calendar;
      state.scheduleCalendarNotice = result.notice || "";
      state.scheduleCalendarDraft = { startDate: calendar.teachingPeriods[0].startDate, endDate: calendar.teachingPeriods.at(-1).endDate,
        breaks: scheduleImport.nonTeachingRanges(calendar).map((pause) => `${pause.startDate} / ${pause.endDate}`).join("\n"), timeZone: calendar.timeZone };
      state.scheduleCalendarOpen = false;
      state.scheduleCalendarEditing = false;
      state.scheduleReviewError = "";
      refreshScheduleDuplicateReview();
    } catch (error) {
      if (state.user?.id === userId && state.scheduleDrafts === drafts) state.scheduleCalendarMatchNotice = error.message;
    } finally {
      if (state.user?.id === userId) {
        state.scheduleCalendarMatching = false;
        state.scheduleImportBusy = false;
        render();
      }
    }
  }

  function applyScheduleCalendarDraft() {
    const draft = state.scheduleCalendarDraft;
    try {
      const breaks = draft.breaks.split(/\n/).filter((line) => line.trim()).map((line) => {
        const dates = line.match(/\d{4}-\d{2}-\d{2}/g) || [];
        if (dates.length < 1 || dates.length > 2) throw new Error(ui.text("每行填写一个停课日期，或一个起止日期范围。"));
        return { startDate: dates[0], endDate: dates[1] || dates[0], label: ui.text("手动确认停课") };
      });
      state.scheduleCalendar = scheduleImport.normalizeCalendar({ label: ui.text("手动确认的学期"), timeZone: draft.timeZone, teachingPeriods: [{ startDate: draft.startDate, endDate: draft.endDate }], breaks, sources: [], replacements: [] });
      state.scheduleCalendarNotice = ui.text("学期范围已手动确认；按这些日期生成每周安排。");
      refreshScheduleDuplicateReview();
    } catch (error) { state.scheduleCalendar = null; state.scheduleCalendarNotice = error.message; }
    state.scheduleCalendarEditing = true;
    state.scheduleCalendarOpen = true;
    render();
  }

  function refreshScheduleDuplicateReview() {
    const previous = state.scheduleDrafts;
    state.scheduleDrafts = scheduleImport.reviewDuplicates(previous, state.scheduleItems, { calendar: state.scheduleCalendar, fromDate: state.scheduleFromDate, timeZone: state.scheduleCalendar?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone, preserveSelection: true }).items;
    state.scheduleDrafts.forEach((item, index) => { if (scheduleDraftDisclosure.has(previous[index])) scheduleDraftDisclosure.set(item, scheduleDraftDisclosure.get(previous[index])); });
    root.querySelectorAll(".schedule-draft[data-draft]").forEach((section) => { const item = state.scheduleDrafts[Number(section.dataset.draft)]; if (item) section.querySelector('[data-draft-field="selected"]').checked = item.selected; });
  }

  function updateSchedulePreviewCount() {
    root.querySelectorAll(".schedule-draft[data-draft]").forEach((section) => {
      const draft = state.scheduleDrafts[Number(section.dataset.draft)];
      if (draft?.weekly && scheduleImport.validWeekly(draft.weekly) && draft.warning === "星期或上课时间未识别完整，请仅补充缺失信息。") {
        draft.warning = "";
        section.querySelector(".schedule-warning")?.remove();
      }
      if (draft && !draft.weekly && scheduleImport.validTime(draft.startsAt) && [ui.text("日期或时间不完整，请补全后确认。"), ui.text("日期已识别，请补充具体时间后确认。")].includes(draft.warning)) { draft.warning = ""; section.querySelector(".schedule-warning")?.remove(); }
      if (draft && draft.warning === "结束时间无效或早于开始时间，请核对。" && (!draft.endsAt || scheduleImport.validTime(draft.endsAt) && draft.endsAt > draft.startsAt)) { draft.warning = ""; section.querySelector(".schedule-warning")?.remove(); }
      refreshScheduleDraftSummary(section, draft);
    });
    const selectedCount = state.scheduleDrafts.filter((item) => item.selected).length;
    root.querySelectorAll("[data-review-selected-count]").forEach((element) => { element.textContent = ui.message`已选 ${selectedCount} 项`; });
    const selectAll = root.querySelector("[data-review-select-all]");
    if (selectAll) { selectAll.checked = selectedCount === state.scheduleDrafts.length; selectAll.indeterminate = selectedCount > 0 && selectedCount < state.scheduleDrafts.length; }
    const preview = root.querySelector("[data-schedule-preview-count]");
    if (!preview || !state.scheduleCalendar) return;
    try { preview.textContent = ui.message`新增 ${scheduleImport.deduplicate(scheduleImport.expandWeekly(state.scheduleDrafts.filter((item) => item.selected), state.scheduleCalendar, { fromDate: state.scheduleFromDate }), state.scheduleItems).items.length} 次安排（自动跳过重复）`; }
    catch { preview.textContent = ui.text("课程信息补齐后显示安排数量"); }
  }

  function clearScheduleFilePreview() {
    state.scheduleDrafts = [];
    state.scheduleSource = "";
    state.scheduleImportedCourses = [];
    state.scheduleReviewError = "";
    state.scheduleCalendar = null;
    state.scheduleCalendarNotice = "";
    state.scheduleCalendarScopes = [];
    state.scheduleCalendarMatch = { year: "", season: "", scopeId: "" };
    state.scheduleCalendarMatchNotice = "";
    state.scheduleCalendarDraft = { startDate: "", endDate: "", breaks: "", timeZone: "" };
    state.scheduleCalendarEditing = false;
    state.scheduleCalendarOpen = false;
    state.scheduleFromDate = "";
  }

  function removeScheduleFile() {
    if (state.scheduleImportBusy && !scheduleExtractionRequest) return;
    if (scheduleExtractionRequest) {
      scheduleExtractionRequest.abort();
      scheduleExtractionRequest = null;
      state.scheduleImportBusy = false;
    }
    const hadImportedCourses = state.scheduleDraftOrigin === "file" && state.scheduleImportedCourses.length;
    state.scheduleUploadFile = null;
    if (state.scheduleDraftOrigin === "file") clearScheduleFilePreview();
    state.scheduleImportOpen = true;
    state.scheduleImportStatus = hadImportedCourses
      ? ui.text("已移除文件和导入预览。已识别并加入的课程仍可在「对话与课程」中管理。")
      : ui.text("已移除文件，可以重新选择。");
    render();
    $("scheduleFile")?.focus({ preventScroll: true });
  }

  async function extractScheduleFile() {
    if (state.scheduleImportBusy || state.scheduleDrafts.length) return;
    cancelScheduleVoice();
    const file = $("scheduleFile")?.files?.[0] || state.scheduleUploadFile;
    if (!file) throw new Error(ui.text("请先选择一个文件。"));
    validateUploadFile(file);
    if (/\.pdf$/i.test(file.name) && file.size > 8 * 1024 * 1024) throw new Error(ui.text("PDF 最大支持 8 MB。"));
    state.scheduleDraftOrigin = "file";
    state.scheduleImportBusy = true;
    const controller = new AbortController();
    scheduleExtractionRequest = controller;
    const started = Date.now();
    let phase = "uploading";
    const messages = {
      uploading: ui.text("正在上传文件…"),
      recognizing: ui.text("正在识别课程和时间；图片识别需要一些时间…"),
      "recognizing-deeper": ui.text("首次识别结果不完整，正在仔细核对课程和时间…"),
      "calendar-cache": ui.text("课程已识别，正在匹配校历存档…"),
      "calendar-cached": ui.text("已找到匹配的校历存档，正在整理预览…"),
      "calendar-search": ui.text("课程已识别，存档未匹配，正在核对学校官网校历…"),
      reviewing: ui.text("正在检查重复安排并准备预览…")
    };
    const progress = (next = phase) => {
      if (controller.signal.aborted) return;
      if (messages[next]) phase = next;
      state.scheduleImportStatus = ui.message`${messages[phase]} 已等待 ${Math.floor((Date.now() - started) / 1000)} 秒`;
      const status = root.querySelector("#scheduleImportPanel .schedule-import-status");
      if (status) status.textContent = state.scheduleImportStatus;
    };
    progress();
    const timer = setInterval(progress, 1000);
    render();
    try {
      const [payload] = await readFiles([file]);
      controller.signal.throwIfAborted();
      const result = await api("/api/schedule/extract", { method: "POST", signal: controller.signal,
        headers: { accept: "text/event-stream" }, onProgress: progress,
        body: { ...payload, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      if (controller.signal.aborted) return;
      for (const course of result.courses || []) if (!state.courses.some((item) => item.id === course.id)) state.courses.push(course);
      state.scheduleImportedCourses = result.courses || [];
      state.scheduleReviewError = "";
      state.scheduleDrafts = result.items;
      state.scheduleSource = result.fileName;
      state.scheduleCalendar = result.calendar || null;
      state.scheduleCalendarNotice = result.calendarNotice || "";
      state.scheduleCalendarScopes = result.calendarScopes || [];
      const hint = result.termHint || {};
      state.scheduleCalendarMatch = result.calendarMatch || { year: hint.year || "", season: hint.season || "", scopeId: state.scheduleCalendarScopes.find((scope) => scope.campus === hint.campus && scope.faculty === hint.faculty)?.id || "" };
      state.scheduleCalendarMatchNotice = "";
      state.scheduleFromDate = result.importFromDate || scheduleImport.todayInZone(result.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
      state.scheduleCalendarEditing = false;
      state.scheduleCalendarOpen = false;
      state.scheduleCalendarDraft = { startDate: result.calendar?.teachingPeriods[0]?.startDate || "", endDate: result.calendar?.teachingPeriods.at(-1)?.endDate || "", breaks: (result.calendar ? scheduleImport.nonTeachingRanges(result.calendar) : []).map((pause) => `${pause.startDate} / ${pause.endDate}`).join("\n"), timeZone: result.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone };
      state.scheduleImportStatus = result.items.length ? ui.message`提取到 ${result.items.length} 条待核对安排${result.duplicateCount ? ui.message`，发现 ${result.duplicateCount} 项重复，已标记已有安排并默认取消勾选` : ""}。请在下方核对并确认。` : result.duplicateCount ? ui.message`识别的安排已存在，已跳过 ${result.duplicateCount} 项重复，无需再次添加。` : ui.text("未找到可提取的时间点。请尝试更清晰的文件或分批上传，也可以手动添加。");
      if (result.courses?.length) state.scheduleImportStatus += ui.message` ${result.createdCourses?.length ? ui.message`已自动添加 ${result.createdCourses.length} 门课程；` : ""}已识别课程可直接在「对话与课程」中打开。`;
    } catch (error) {
      if (!controller.signal.aborted) state.scheduleImportStatus = error.message;
    } finally {
      clearInterval(timer);
      if (scheduleExtractionRequest === controller) {
        scheduleExtractionRequest = null;
        state.scheduleImportBusy = false;
        render();
        if (state.scheduleDrafts.length) revealScheduleReview();
      }
    }
  }

  function scheduleSaveProgressHtml() {
    const progress = state.scheduleImportProgress;
    if (!progress) return "";
    return ui.html`<div class="schedule-save-progress" data-save-progress role="status" aria-live="polite"><span data-save-progress-text>${esc(progress.message)}</span><progress aria-label="加入日历进度" max="${progress.total || 1}" value="${progress.processed}"></progress></div>`;
  }

  function updateScheduleSaveProgress(progress) {
    state.scheduleImportProgress = { ...state.scheduleImportProgress, ...progress };
    const value = state.scheduleImportProgress;
    root.querySelectorAll("[data-save-progress-text]").forEach((element) => { element.textContent = value.message; });
    root.querySelectorAll("[data-save-progress] progress").forEach((element) => { element.max = value.total || 1; element.value = value.processed; });
  }

  async function confirmScheduleImport() {
    if (state.scheduleImportBusy) return;
    state.scheduleReviewError = "";
    updateSchedulePreviewCount();
    const selectedDrafts = state.scheduleDrafts.filter((item) => item.selected);
    if (!selectedDrafts.length) {
      state.scheduleReviewError = ui.text("请至少勾选一个要加入的项目。"); updateScheduleReviewValidationNotice(); focusScheduleDraftIssue(); return;
    }
    if (selectedDrafts.some((item) => scheduleImport.draftIssues(item).length)) { focusScheduleDraftIssue(); return; }
    if (selectedDrafts.some((item) => item.weekly) && !state.scheduleCalendar) { focusScheduleDraftIssue(); return; }
    const userId = state.user.id;
    state.scheduleImportBusy = true;
    state.scheduleImportProgress = { processed: 0, total: 0, message: ui.text("正在整理课程日期，准备批量保存…") };
    render();
    let saved = 0, duplicates = 0;
    try {
      // Paint the busy state before expanding a full semester on a phone.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const selectedDrafts = state.scheduleDrafts.filter((item) => item.selected);
      const selected = scheduleImport.expandWeekly(selectedDrafts, state.scheduleCalendar, { fromDate: state.scheduleFromDate });
      if (!selected.length) throw new Error(selectedDrafts.length ? ui.text("本学期已无可生成的未来上课日期，请核对学期范围。") : ui.text("请至少勾选一个项目。"));
      if (selected.some((item) => !item.title.trim() || !scheduleImport.validTime(item.startsAt))) throw new Error(ui.text("请为所选项目补全有效的标题、日期和时间。"));
      if (selected.some((item) => item.endsAt && (!scheduleImport.validTime(item.endsAt) || item.endsAt <= item.startsAt))) throw new Error(ui.text("结束时间应晚于开始时间。"));
      updateScheduleSaveProgress({ total: selected.length, message: ui.message`正在检查重复并批量保存：0 / ${selected.length} 条…` });
      for (let offset = 0; offset < selected.length; offset += 80) {
        if (state.user?.id !== userId) throw new Error(ui.text("登录账号已变化，请重新确认安排。"));
        const result = await api("/api/schedule/import", { method: "POST", body: {
          items: selected.slice(offset, offset + 80), source: state.scheduleSource, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
        } });
        if (state.user?.id !== userId) return;
        saved += result.saved;
        duplicates += result.duplicates;
        for (const course of result.courses || (result.course ? [result.course] : [])) if (!state.courses.some((item) => item.id === course.id)) state.courses.push(course);
        const known = new Set(state.scheduleItems.map((item) => item.docId));
        state.scheduleItems.push(...result.items.filter((item) => !known.has(item.docId)));
        const processed = Math.min(offset + 80, selected.length);
        updateScheduleSaveProgress({ processed, message: ui.message`已处理 ${processed} / ${selected.length} 条 · 已保存 ${saved} 条 · 跳过重复 ${duplicates} 条` });
        if (processed < selected.length) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      state.scheduleDrafts = [];
      state.scheduleUploadFile = null;
      setScheduleImportStatus(ui.message`已添加 ${saved} 条安排${duplicates ? ui.message`，跳过 ${duplicates} 条重复项目` : ""}。`);
      if (state.scheduleDraftOrigin === "quick") {
        const message = state.scheduleQuickStatus;
        cancelScheduleVoice();
        state.scheduleQuickText = "";
        state.scheduleQuickStatus = "";
        state.scheduleVoiceFile = null;
        state.scheduleVoiceMessage = "";
        state.scheduleVoicePhase = "idle";
        state.scheduleSource = "";
        state.scheduleManualOpen = false;
        setToast(message);
      } else {
        const message = state.scheduleImportStatus;
        state.scheduleImportOpen = false;
        state.scheduleImportStatus = "";
        clearScheduleFilePreview();
        setToast(message);
      }
    } catch (error) {
      if (state.user?.id === userId) {
        state.scheduleReviewError = ui.message`${error.message} 本次已保存 ${saved} 条，跳过重复 ${duplicates} 条；预览已保留，可修改后重试。`;
        setScheduleImportStatus(state.scheduleReviewError);
      }
    }
    finally {
      if (state.user?.id === userId) {
        updateScheduleSaveProgress({ message: ui.text("正在同步日历，已保存的安排不会丢失…") });
        await loadScheduleItems().catch(() => { setScheduleImportStatus(ui.message`${state.scheduleDraftOrigin === "quick" ? state.scheduleQuickStatus : state.scheduleImportStatus} 日历同步暂未完成，请刷新；重试添加会自动跳过重复项目。`); });
        state.scheduleImportBusy = false;
        state.scheduleImportProgress = null;
        if (state.page === "schedule") { render(); if (state.scheduleReviewError) root.querySelector("[data-review-validation]")?.scrollIntoView({ block: "center" }); }
      }
    }
  }

  function toolsPage() {
    return ui.html`
      ${pageHeader("STUDY TOOLS", ui.text("工具"), ui.text("课堂笔记、文档、表格、演示和图片"))}
      <section class="tools-tabs" aria-label="工具选择">
        ${["notes", "docs", "sheets", "slides", "images", "cheatsheet", ...(creativeTools.videoEnabled() ? ["video"] : [])].map((tool) => `<button class="${(state.tool || "docs") === tool ? "active" : ""}" aria-pressed="${(state.tool || "docs") === tool}" data-action="tool-mode" data-tool="${tool}" ${tool === "video" && !creativeTools.videoEnabled() ? ui.text('disabled title="视频生成暂未开放"') : ""}>${({ notes: ui.text("课堂笔记"), docs: "SB Docs", sheets: "SB Sheets", slides: "SB Slides", images: ui.text("图片"), cheatsheet: "Cheatsheet PDF", video: creativeTools.videoEnabled() ? ui.text("视频") : ui.text("视频 · 未开放") })[tool]}</button>`).join("")}
      </section>
      ${toolsWorkspaceHtml()}
    `;
  }

  function toolsWorkspaceHtml() {
    return ui.html`
      ${officeTools.supports(state.tool || "docs") && state.toolView !== "library" ? ui.html`<nav class="office-view-switch" aria-label="文件导航"><button data-action="office-view-library">← 返回文件库</button></nav>` : ""}
      ${state.tool === "notes" ? '<div id="courseNotesSlot"></div>' : officeTools.supports(state.tool || "docs") && state.toolView === "library" ? window.StudyBridgeOfficeLibrary.html() : officeTools.supports(state.tool || "docs") && state.toolView !== "generate" ? officeTools.html(state.tool || "docs") : creativeTools.html(creativeContext())}
    `;
  }
  function renderToolsWorkspace() {
    const tabs = state.page === "tools" && root.querySelector(".tools-tabs");
    if (!tabs) return render();
    // Keep the page shell and tab buttons mounted; replace only the editor area.
    while (tabs.nextSibling) tabs.nextSibling.remove();
    tabs.insertAdjacentHTML("afterend", toolsWorkspaceHtml());
    for (const tab of tabs.querySelectorAll("[data-tool]")) {
      const selected = tab.dataset.tool === state.tool;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-pressed", String(selected));
    }
    void officeTools.mount(creativeContext());
    window.StudyBridgeOfficeLibrary.mount(creativeContext());
    void window.StudyBridgeCourseNotes.mount(creativeContext());
  }

  function creativeContext() {
    const userId = state.user?.id, tool = state.tool || "docs";
    let savedCourse = "";
    try { savedCourse = localStorage.getItem(`studybridge.cheatsheetCourse.${userId}`) || ""; } catch { /* Storage may be disabled. */ }
    const preferredCourse = cheatsheetCourses.get(userId) || savedCourse;
    const courseId = tool === "notes"
      ? [state.courses.find(course => course.id === state.activeCourseId), ...state.courses]
        .find(course => course && course.chatType !== "general" && course.name !== SCHEDULE_COURSE)?.id || ""
      : [preferredCourse, state.activeCourseId, state.courses[0]?.id].find((id) => state.courses.some((course) => course.id === id)) || "";
    return { userId, tool, officeEntry: state.officeEntry, courseId, courses: state.courses, api, readFiles, esc, render,
      isCurrent: () => state.user?.id === userId,
      confirmOfficeDelete: (name, submit) => studyCourseDialog({
        title: ui.message`删除“${name}”？`,
        description: ui.text("删除后无法恢复，已有分享链接也会失效。"),
        submitLabel: ui.text("删除文件"),
        submit,
      }),
      confirmDelete: (_job, submit) => studyCourseDialog({ title: ui.text("删除这份作品？"),
        description: ui.text("这份作品及其生成文件将被删除，无法恢复。"), submitLabel: ui.text("删除作品"), submit }),
      openStudyCourse: (id) => selectConversation(id, "default"),
      addStudyCourse: () => addStudyCourse({ fromNotes: true }),
      selectCourse: (id) => {
        if (state.user?.id !== userId || !state.courses.some((course) => course.id === id)) return;
        cheatsheetCourses.set(userId, id);
        try { localStorage.setItem(`studybridge.cheatsheetCourse.${userId}`, id); } catch { /* Retain the selection for this session. */ }
        render();
      },
      beforeGenerate: async () => { if (tool === "cheatsheet") { clearTimeout(learningStyleTimer); await getLearningStyleEditor().saver.flush(); } },
      visible: () => state.user?.id === userId && state.mode !== "admin" && state.page === "tools" && state.tool !== "email" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate") };
  }

  const adminRoleLabel = (role) => ui.text(role === "admin" ? "管理员" : role === "co-admin" ? "Co-admin" : "用户");

  const managedLevel = user => user.role === "co-admin" ? "co-admin" : user.membershipTier;
  function adminMembershipCount(users) {
    const counts = { standard: 0, plus: 0, pro: 0 };
    for (const user of users) counts[user.membershipTier]++;
    return ui.message`共 ${users.length} 人 · 普通 ${counts.standard} · Plus ${counts.plus} · Pro ${counts.pro}`;
  }

  function userLevelControl(user) {
    if (user.role === "admin") return "";
    if (state.admin?.accountManagementUrl) {
      return ui.html`<a href="${esc(state.admin.accountManagementUrl)}">${ui.text("前往主站管理用户身份")}</a>`;
    }
    const current = managedLevel(user);
    const levels = [["standard", "普通用户"], ["plus", "Plus 用户"], ["pro", "Pro 用户"], ["co-admin", "Co-admin"]];
    return ui.html`<label class="admin-role-field">${ui.text("用户身份")}<select data-user-level data-current="${current}" aria-label="${ui.text("用户身份")} · ${esc(user.email)}">
      ${levels.map(([value, label]) => `<option value="${value}" ${current === value ? "selected" : ""}>${ui.text(label)}</option>`).join("")}
      </select></label><button type="button" data-action="set-user-membership" data-id="${esc(user.id)}" disabled>${ui.text("保存身份")}</button>`;
  }

  function adminInvitesHtml(overview, creator) {
    const invites = overview?.invites || [];
    const quota = overview?.quota;
    const disabled = !creator && (!quota || quota.remaining === 0);
    return ui.html`
        <article class="admin-section" aria-labelledby="adminInvitesTitle">
          <div class="section-title"><h2 id="adminInvitesTitle">${ui.text(creator ? "邀请码" : "我生成的邀请码")}</h2><small>共 ${invites.length} 个</small></div>
          ${!creator && quota ? ui.html`<p class="muted">${ui.message`本月剩余 ${quota.remaining} / ${quota.limit} 个 Plus 名额`} · ${esc(quota.month)} <button type="button" data-action="refresh-plus-grants">刷新</button></p>` : ""}
          ${overview?.mainGrantUrl ? ui.html`<a href="${esc(overview.mainGrantUrl)}">前往主站发放 Plus 名额</a>` : ui.html`
          <div class="admin-invite-form${creator ? "" : " is-plus-only"}">
            <label class="admin-invite-label" for="inviteLabel">备注<input id="inviteLabel" maxlength="80" placeholder="例如 Kevin / ECO101 小组"></label>
            ${creator ? ui.html`<label for="inviteRole">权限角色<select id="inviteRole"><option value="student">Plus 用户</option><option value="co-admin">Co-admin（同时为 Plus）</option></select></label>` : ""}
            <button type="button" class="primary" data-action="${creator ? "generate-invite" : "coadmin-invite"}" ${disabled ? "disabled" : ""}>生成邀请码</button>
          </div>
          ${creator ? "" : ui.html`<div class="admin-invite-form is-plus-only">
            <label for="coAdminPlusEmail">已注册账号的邮箱<input id="coAdminPlusEmail" type="email" maxlength="254" autocomplete="off"></label>
            <button type="button" data-action="coadmin-upgrade" ${disabled ? "disabled" : ""}>升级为 Plus</button>
          </div>`}`}
          <div class="admin-list">${invites.length ? invites.map((invite) => ui.html`<div class="invite-row">
            <div class="admin-record-details"><b class="admin-invite-code">${esc(invite.code)}</b><div class="admin-record-meta">${creator ? `<span>${adminRoleLabel(invite.role)}</span>` : ""}<span>注册为 Plus</span><span>仅限一次</span><span class="admin-invite-status ${invite.uses > 0 || !invite.active ? "is-disabled" : "is-active"}">${invite.uses > 0 ? ui.text("已使用") : invite.active ? ui.text("未使用") : ui.text("已停用")}</span></div>${invite.label ? `<p class="admin-record-note">${esc(invite.label)}</p>` : ""}</div>
            <div class="admin-row-actions"><button data-copy="${esc(invite.code)}" aria-label="复制邀请码 ${esc(invite.code)}">复制</button>${creator ? ui.html`<button data-action="toggle-invite" data-id="${esc(invite.id)}" data-active="${invite.active ? "false" : "true"}" ${invite.uses > 0 ? "disabled" : ""}>${invite.uses > 0 ? ui.text("已使用") : invite.active ? ui.text("停用") : ui.text("启用")}</button><button class="admin-delete-invite" data-action="delete-invite" data-id="${esc(invite.id)}" data-code="${esc(invite.code)}" aria-label="删除邀请码 ${esc(invite.code)}">删除</button>` : ""}</div>
          </div>`).join("") : ui.html`<p class="muted admin-empty">暂无邀请码。</p>`}</div>
        </article>
    `;
  }

  let releaseQueueView = {};
  function releaseQueueHtml() {
    const view = releaseQueueView.owner === state.user?.id ? releaseQueueView : {};
    const data = view.report;
    const en = ui.getLanguage() === "en", lang = en ? 1 : 0;
    const status = view.error === "hidden" ? ui.text("隐藏状态未确认，请重新核对。")
      : view.error ? ui.text("验收标记未确认，请重新核对。")
      : view.saving === "hidden" ? ui.text("正在保存隐藏状态…")
      : view.saving ? ui.text("正在保存验收标记…")
      : data?.unavailable === "production" ? ui.text("暂时无法核对正式服版本。")
      : data?.unavailable === "beta" ? ui.text("暂时无法读取测试服清单。")
      : data?.unavailable ? ui.text("暂时无法读取发布状态。")
      : data ? ui.message`已核对正式版 ${data.version} · ${formatDate(data.checkedAt)}` : ui.text("正在核对发布状态…");
    const pending = data?.pending;
    const hidden = pending?.filter(row => row.hidden) || [];
    const visible = pending?.filter(row => !row.hidden) || [];
    const showHidden = Boolean(view.showHidden);
    const rows = showHidden ? hidden : visible;
    const canHide = pending?.every(row => typeof row.hidden === "boolean");
    const disabled = view.loading || view.saving || view.error ? "disabled" : "";
    const visibilityLabel = ui.text(showHidden ? "恢复到待发布" : "隐藏");
    const empty = ui.text(showHidden ? "暂无已隐藏的更新。" : hidden.length ? "当前列表没有待发布更新。" : "测试服中的更新均已发布。");
    return ui.html`<section class="admin-management release-queue" id="adminReleaseQueue" aria-labelledby="releaseQueueTitle">
      <div class="admin-section">
        <div class="section-title"><div><h2 id="releaseQueueTitle">${esc(ui.text("待发布更新"))} ${pending ? `<small>(${visible.length})</small>` : ""}</h2>
        <small role="status">${esc(status)}</small></div><div class="release-queue-controls">
          ${canHide ? ui.html`<button type="button" data-action="toggle-hidden-releases" aria-pressed="${showHidden}" aria-controls="releaseQueueItems">已隐藏 <span>(${hidden.length})</span></button>` : ""}
          <button type="button" data-action="refresh-release-queue" ${view.loading || view.saving ? "disabled" : ""}>重新核对</button>
        </div></div>
        <div id="releaseQueueItems">
        ${rows.length ? `<ul class="release-list">${rows.map(row => ui.html`<li>
          <div class="admin-record-details"><b>${esc(row.title[lang])}</b><p class="admin-record-note">${esc(row.detail[lang])}</p>
          <div class="admin-record-meta"><span>${esc(row.area[lang])}</span>${row.commit ? `<a href="https://github.com/qinmingyu4-bot/school-helper/commit/${esc(row.commit)}" target="_blank" rel="noopener noreferrer">${esc(ui.text("提交"))} ${esc(row.commit.slice(0,7))}</a>` : ""}</div></div>
          <div class="release-timing"><span>${esc(ui.text("首次上测试服"))} <time datetime="${esc(row.betaDate)}">${esc(row.betaDate)}</time></span>
          <small>${esc(row.days === 0 ? ui.text("今天进入测试") : ui.message`已等待 ${row.days} 天`)}</small>
          <div class="release-row-actions"><label class="release-acceptance"><input type="checkbox" data-release-acceptance="${esc(row.id)}"
            aria-label="${esc(ui.text("已验收") + " · " + row.title[lang])}" ${row.accepted ? "checked" : ""}
            ${disabled}>${esc(ui.text("已验收"))}</label>
            ${canHide ? `<button type="button" data-action="set-release-visibility" data-release-visibility="${esc(row.id)}"
              aria-label="${esc(visibilityLabel + " · " + row.title[lang])}" ${disabled}>${esc(visibilityLabel)}</button>` : ""}
          </div></div>
        </li>`).join("")}</ul>` : pending ? `<p class="muted">${esc(empty)}</p>` : ""}
        </div>
      </div></section>`;
  }

  function paintReleaseQueue(view) {
    if (releaseQueueView !== view || state.user?.id !== view.owner || state.mode !== "admin") return;
    const panel = $("adminReleaseQueue");
    if (panel) panel.outerHTML = releaseQueueHtml();
  }

  const releaseHiddenTab = '[data-action="toggle-hidden-releases"]';
  const releaseRefreshButton = '[data-action="refresh-release-queue"]';
  const releaseRowControl = (attribute, id) => `[data-release-${attribute}="${CSS.escape(id)}"]`;

  function toggleHiddenReleases() {
    const view = releaseQueueView;
    view.showHidden = !view.showHidden;
    paintReleaseQueue(view);
    $("adminReleaseQueue")?.querySelector(releaseHiddenTab)?.focus({ preventScroll: true });
  }

  function saveReleaseAcceptance(input) {
    return saveReleaseMark(input.dataset.releaseAcceptance, "accepted", input.checked);
  }

  async function saveReleaseMark(id, field, value) {
    const view = { ...releaseQueueView };
    const pending = view.report?.pending;
    const row = pending?.find(item => item.id === id);
    if (!row || view.owner !== state.user?.id || view.saving || view.loading || view.error) return;
    const visibility = field === "hidden";
    const siblings = visibility ? pending.filter(item => Boolean(item.hidden) === Boolean(row.hidden)) : [];
    const index = siblings.indexOf(row);
    const next = siblings[index + 1] || siblings[index - 1];
    releaseQueueView = view;
    const previous = row[field];
    if (!visibility) row.accepted = value;
    view.saving = field;
    paintReleaseQueue(view);
    try {
      const result = await api("/api/admin/release-queue", {
        method: "PUT", headers: { "x-csrf-token": view.report.csrfToken },
        body: { id: row.id, revision: row.revision, [field]: value }
      });
      row[field] = result[field];
    } catch {
      row[field] = previous;
      view.error = field;
    } finally {
      view.saving = false;
      paintReleaseQueue(view);
      if (view === releaseQueueView && state.user?.id === view.owner && document.activeElement === document.body) {
        const selector = view.error ? releaseRefreshButton : visibility
          ? next ? releaseRowControl("visibility", next.id) : releaseHiddenTab
          : releaseRowControl("acceptance", row.id);
        $("adminReleaseQueue")?.querySelector(selector)?.focus({ preventScroll: true });
      }
    }
  }

  async function refreshReleaseQueue() {
    const owner = state.user?.id;
    if (!canManageInvites() || (releaseQueueView.owner === owner && (releaseQueueView.loading || releaseQueueView.saving))) return;
    const sameOwner = releaseQueueView.owner === owner;
    const view = { owner, loading: true, report: sameOwner ? releaseQueueView.report : null, showHidden: sameOwner && releaseQueueView.showHidden };
    releaseQueueView = view;
    paintReleaseQueue(view);
    try { view.report = await api("/api/admin/release-queue"); }
    catch { view.report = { unavailable: "request" }; }
    finally { view.loading = false; paintReleaseQueue(view); }
  }

  let releaseQueuePolling;
  async function syncVisibleReleaseQueue() {
    const panel = $("adminReleaseQueue");
    const view = releaseQueueView;
    if (document.hidden || !panel || state.mode !== "admin" || state.user?.id !== view.owner ||
        view.loading || view.saving || releaseQueuePolling === view) return;
    releaseQueuePolling = view;
    try {
      const report = await api("/api/admin/release-queue");
      if (releaseQueueView !== view || state.user?.id !== view.owner || panel !== $("adminReleaseQueue") || document.hidden) return;
      const snapshot = ({ version, pending, unavailable, csrfToken } = {}) => JSON.stringify([version, pending, unavailable, csrfToken]);
      if (!view.error && snapshot(report) === snapshot(view.report || undefined)) return;
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      // Keep keyboard position while applying changes from another reviewer.
      const controls = focused?.dataset;
      const selector = controls?.releaseAcceptance ? releaseRowControl("acceptance", controls.releaseAcceptance)
        : controls?.releaseVisibility ? releaseRowControl("visibility", controls.releaseVisibility)
        : controls?.action === "toggle-hidden-releases" ? releaseHiddenTab
        : controls?.action === "refresh-release-queue" ? releaseRefreshButton : "";
      if (focused && !selector) return;
      view.report = report;
      view.error = false;
      paintReleaseQueue(view);
      if (focused) {
        const nextPanel = $("adminReleaseQueue");
        (nextPanel?.querySelector(selector) || nextPanel?.querySelector(releaseHiddenTab) ||
          nextPanel?.querySelector(releaseRefreshButton))?.focus({ preventScroll: true });
      }
    } catch { /* Retain visible marks on a transient background failure. */ }
    finally { if (releaseQueuePolling === view) releaseQueuePolling = null; }
  }

  function adminPage() {
    const overview = state.admin;
    if (!isAdmin()) {
      return ui.html`
        ${pageHeader("", ui.text("Co-admin 工作台"), ui.text("生成邀请码或升级已注册用户，共用每月 3 个名额。每月 1 日按北京时间重置。"), false)}
        ${releaseQueueHtml()}
        <section class="admin-management">${adminInvitesHtml(overview, false)}</section>
      `;
    }
    const users = overview?.users || [];
    const manageUsersLink = ui.html`<a href="${esc(overview?.accountManagementUrl || "#adminUsersTitle")}">${ui.text(overview?.accountManagementUrl ? "前往主站管理用户身份" : "管理用户身份")}</a>`;
    return ui.html`
      ${pageHeader("CREATOR CONSOLE", ui.text("开发者端"), ui.text("查看使用情况，管理用户和邀请码。"), false, manageUsersLink)}
      ${releaseQueueHtml()}
      ${window.StudyBridgeStorage?.adminHtml(overview?.storageReport) || ""}
      ${adminUsage.html()}
      ${feedbackView.html()}
      ${adminStatusHtml()}
      <section class="admin-management">
        <article class="admin-section" aria-labelledby="adminUsersTitle">
          <div class="section-title"><h2 id="adminUsersTitle" tabindex="-1">用户</h2><small data-membership-count>${adminMembershipCount(users)}</small></div>
          ${overview?.accountManagementUrl ? ui.html`<a href="${esc(overview.accountManagementUrl)}">${ui.text("前往主站管理用户身份")}</a>` : ""}
          <div class="admin-list">${users.length ? users.map((user) => ui.html`<div class="user-row" data-membership-user-row="${esc(user.id)}">
            <div class="admin-record-details"><b>${esc(user.name || user.email)}</b><p class="admin-record-note">${esc(user.email)}</p><div class="admin-record-meta"><span data-account-role>${adminRoleLabel(user.role)}</span><span class="membership-badge" data-membership="${esc(user.membershipTier)}">${ui.membershipLabel(user.membershipTier)}</span>${user.inviteCode ? ui.html`<span>邀请码 <span class="admin-invite-code">${esc(user.inviteCode)}</span></span>` : ""}</div><p class="admin-record-note">最近在线：<time data-last-seen-user="${esc(user.id)}" ${user.lastSeenAt ? `datetime="${esc(user.lastSeenAt)}" title="${esc(new Date(user.lastSeenAt).toLocaleString())}"` : ""}>${userActivity.relativeTime(user.lastSeenAt)}</time></p></div>
            <div class="admin-user-controls"><dl class="admin-user-stats"><div><dt>课程</dt><dd>${user.stats?.courses || 0}</dd></div><div><dt>文档</dt><dd>${user.stats?.documents || 0}</dd></div><div><dt>聊天</dt><dd>${user.stats?.messages || 0}</dd></div></dl><div class="admin-user-actions">${userLevelControl(user)}${adminUsage.buttonHtml(user.id)}</div><span class="admin-membership-status" role="status" aria-live="polite"></span></div>
            ${adminUsage.summaryHtml(user.id)}
          </div>`).join("") : ui.html`<p class="muted admin-empty">暂无用户。</p>`}</div>
        </article>
        ${adminInvitesHtml(overview, true)}
      </section>
      <section class="card"><h2>密码重置申请</h2>${(overview?.resetRequests || []).length ? overview.resetRequests.map((req) => ui.html`<div class="mini-row"><b>${esc(req.email)}</b><small>${esc(req.status)}</small><button data-action="reset-password" data-id="${esc(req.id)}">生成临时密码</button></div>`).join("") : ui.html`<p class="muted">还没有密码重置申请。</p>`}</section>
    `;
  }

  function confirmInviteDeletion(code) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "admin-delete-dialog";
      dialog.setAttribute("aria-labelledby", "deleteInviteTitle");
      dialog.setAttribute("aria-describedby", "deleteInviteDescription");
      dialog.innerHTML = ui.html`<header class="dialog-heading"><h2 id="deleteInviteTitle">删除邀请码？</h2><button type="button" data-dialog-cancel aria-label="关闭">×</button></header><div class="dialog-body"><p class="admin-invite-code">${esc(code)}</p><p id="deleteInviteDescription">删除后，该邀请码将无法再用于注册。已注册的用户不受影响。</p></div><form method="dialog" class="dialog-footer"><button value="cancel" autofocus>取消</button><button class="admin-confirm-delete" value="delete">删除邀请码</button></form>`;
      dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => dialog.close("cancel"));
      dialog.addEventListener("close", () => {
        const confirmed = dialog.returnValue === "delete";
        dialog.remove();
        resolve(confirmed);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  function adminStatusHtml() {
    const s = state.status;
    const cards = s ? [
      [ui.text("当前版本"), s.version?.app || VERSION, `Node ${s.version?.node || ""}`],
      [ui.text("最后部署时间"), formatDate(s.deploy?.lastCodeUpdateAt), ui.text("按服务器文件时间显示。")],
      [ui.text("数据库模式"), s.database?.mode || "local", s.database?.ready ? ui.text("数据库可读取。") : ui.text("需要检查数据库。")],
      [ui.text("普通任务模型"), s.ai?.simpleModel || ui.text("待检测"), ui.text("普通任务的模型配置。")],
      [ui.text("复杂任务模型"), s.ai?.complexModel || ui.text("待检测"), s.ai?.routing === "task-complexity" ? ui.text("复杂任务固定使用此模型。") : ui.message`复杂任务分流比例：${s.ai?.complexRoutePercent ?? 0}%。`],
      [ui.text("联网模型分流"), s.ai?.webSearchEnabled ? ui.text("沿用任务模型") : ui.text("联网已关闭"), ui.text("联网、兼容重试和回退均保留普通／复杂任务的模型选择。")],
      [ui.text("最近完成的 AI 请求"), s.ai?.lastRequest?.model || ui.text("暂无记录"), s.ai?.lastRequest ? `${s.ai.lastRequest.api} · ${formatDate(s.ai.lastRequest.completedAt)}` : ui.text("仅记录本次服务启动后的模型和接口，不记录问题内容。")],
      [ui.text("AI 连通检测"), s.ai?.configured === false ? ui.text("未配置") : s.ai?.ok == null ? ui.text("待检测") : s.ai.ok ? ui.text("正常") : ui.text("异常"), ui.message`仅检测普通任务模型。${s.ai?.detail || ui.text("等待检测。")}`],
      [ui.text("Google 登录"), s.google?.enabled ? ui.text("已配置") : ui.text("未配置"), ui.text("普通邮箱注册仍可用。")],
      [ui.text("邮箱验证码"), s.email?.verificationRequired ? ui.text("已启用") : ui.text("非必需"), s.email?.sendingConfigured ? ui.text("可发送邮件。") : ui.text("当前不强制邮箱发信。")],
      [ui.text("服务器自动同步"), s.autoSync?.configured ? ui.text("已检测到") : ui.text("未确认"), ui.text("用于从 GitHub 自动拉取更新。")],
      [ui.text("管理接口"), ui.text("正常"), ui.text("可以读取用户、邀请码和重置申请。")]
    ] : [[ui.text("系统可访问"), ui.text("待检测"), ui.text("点击检测读取真实状态。")]];
    return ui.html`
      <section class="card status-panel">
        <div class="section-title"><div><h2>系统状态</h2><small>${s ? ui.message`检测完成：${esc(formatDate(new Date()))}` : ui.text("还没有检测")}</small></div><button data-action="admin-refresh">检测</button></div>
        <div class="status-grid">${cards.map(([title, value, desc]) => `<div><span class="${value === ui.text("异常") ? "red" : value === ui.text("待检测") || value === ui.text("未配置") ? "orange" : "green"}"></span><b>${esc(title)}</b><strong>${esc(value || ui.text("暂未检测到"))}</strong><p>${esc(desc || "")}</p></div>`).join("")}</div>
      </section>
    `;
  }

  function nextDue() {
    return upcomingScheduleItems()[0] || null;
  }

  function upcomingScheduleItems() {
    const now = Date.now();
    return (state.scheduleItems || [])
      .filter((item) => !item.untimed && !scheduleImport.completion(item, now).completedAt && item.startsAt && new Date(item.startsAt).getTime() >= now)
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  }

  function parseScheduleDoc(doc, course) {
    if (!doc || !(String(doc.title || "").startsWith(SCHEDULE_PREFIX) || String(doc.type || "").toLowerCase() === "schedule")) return null;
    let data = {};
    try { data = JSON.parse(doc.text || "{}"); } catch { data = {}; }
    return {
      docId: doc.id,
      courseId: course.id,
      title: data.title || String(doc.title || "").replace(SCHEDULE_PREFIX, "").trim() || "Schedule item",
      kind: data.kind || "DDL",
      course: data.course || (course.name === SCHEDULE_COURSE ? "" : course.name),
      startsAt: scheduleImport.wallTime(data.startsAt || doc.createdAt, data.timeZone),
      endsAt: scheduleImport.wallTime(data.endsAt, data.timeZone),
      timeZone: data.timeZone || "",
      recurrence: data.recurrence,
      location: data.location || "",
      notes: data.notes || "",
      completedAt: data.completedAt || ""
    };
  }

  const studyHistoryCache = new Map();
  const emptyCourseChatLoads = new Map();
  async function deleteStudyMaterial(documentId) {
    const { activeCourseId: courseId, user } = state;
    if (!user || state.page !== "study" || isGeneralChat()) return;
    const materials = courseMaterials();
    const index = materials.findIndex(doc => doc.id === documentId);
    if (index < 0) return;
    const deleted = await studyCourseDialog({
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
      updateStudyMaterials();
      void root.querySelector(".chat-file-library")?.refreshFiles?.();
    }
    const dialog = $("courseMaterials");
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!deleted?.ok) return;
    const buttons = dialog.querySelectorAll('[data-action="delete-study-material"]');
    (buttons[Math.min(index, buttons.length - 1)] || dialog.querySelector('[data-action="close-course-materials"]'))?.focus({ preventScroll: true });
  }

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
    if (!open) { courseFolderLoads.delete(courseId); updateCourseFolder(courseId); return; }
    const request = {}, userId = state.user?.id, generation = pageLoadGeneration;
    courseFolderLoads.set(courseId, request);
    updateCourseFolder(courseId);
    const current = () => state.user?.id === userId && generation === pageLoadGeneration
      && state.page === 'study' && state.expandedCourses[courseId]
      && courseFolderLoads.get(courseId) === request && state.courses.some(course => course.id === courseId);
    try {
      await refreshCourseConversations(courseId, current);
    } catch {
      if (current()) state.courseConversationErrors[courseId] = true;
    } finally {
      const refresh = current();
      if (courseFolderLoads.get(courseId) === request) courseFolderLoads.delete(courseId);
      if (refresh) updateCourseFolder(courseId);
    }
  }

  async function addStudyCourse({ fromNotes = false } = {}) {
    const userId = state.user?.id;
    const generation = pageLoadGeneration;
    const data = await studyCourseDialog({
      title: ui.text("新增课程"), description: ui.text("创建课程后，就可以添加资料并开始对话。"),
      submitLabel: ui.text("创建课程"), askName: true,
      submit: (name) => api("/api/courses", { method: "POST", body: { name, term: "Current term" } })
    });
    if (!data || state.user?.id !== userId) return;
    if (fromNotes) {
      state.courses = [data.course, ...state.courses.filter(course => course.id !== data.course.id)];
      // Creation shares Study's course store without navigating or replacing the current workspace.
      if (pageLoadGeneration === generation && state.page === "tools" && state.tool === "notes") return data.course;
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
    conversationId ||= "default";
    // Selecting the visible chat is navigation within the same workspace, not a reload.
    // Keep its history, draft and any in-flight load/reply intact.
    if (state.page === "study" && state.activeCourseId === courseId && state.activeConversationId === conversationId
      && !state.studyHistoryError && (state.studyHistoryKey === studyReplyKey() || state.messages.length || state.busy)) {
      if (courseId !== chatSpaces.general.id && !state.expandedCourses[courseId]) {
        state.expandedCourses[courseId] = true;
        updateCourseFolder(courseId);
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

  async function loadStudyMaterials(courseId, isCurrent) {
    const docsAtStart = state.docs;
    state.studyDocsLoading = true; state.studyDocsError = false;
    updateStudyMaterials();
    try {
      const data = await api(`/api/courses/${encodeURIComponent(courseId)}/documents?summary=1`);
      if (!isCurrent() || state.activeCourseId !== courseId) return;
      if (!Array.isArray(data.documents)) throw new Error("Invalid course materials");
      if (state.docs !== docsAtStart) return;
      state.docs = data.documents;
      rememberStudyHistory();
    } catch {
      if (isCurrent() && state.activeCourseId === courseId) state.studyDocsError = true;
    } finally {
      if (isCurrent() && state.activeCourseId === courseId) {
        state.studyDocsLoading = false;
        updateStudyMaterials();
      }
    }
  }

  function studyRead(path) {
    return apiWithTimeout(path, { cache: "no-store" }, 8000);
  }

  function studySendBlocked() {
    return Boolean(state.busy || state.studyHistoryLoading || state.studyHistoryError || state.studyStatus || studyTasks?.retrying?.());
  }

  // A retry only reads the current job list. It never replays a prompt or an AI action.
  async function confirmStudyStatus(prefetched, atRead) {
    const generation = pageLoadGeneration, key = studyReplyKey();
    const current = () => generation === pageLoadGeneration && state.page === "study"
      && state.mode === "student" && state.user && studyReplyKey() === key;
    const context = { userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId };
    const retry = !prefetched;
    state.studyStatus = retry ? "checking" : "pending";
    if (retry) render();
    const notice = retry ? null : window.setTimeout(() => {
      if (!current() || state.studyStatus !== "pending") return;
      state.studyStatus = "checking";
      render();
    }, 1200);
    try {
      const confirmed = await studyTasks.load(context, prefetched, current, atRead);
      if (!current()) return;
      if (confirmed) state.messages = studyTasks.mergeMessages(state.messages);
      state.studyStatus = confirmed ? "" : "retry";
    } catch {
      if (current()) state.studyStatus = "retry";
    } finally {
      if (notice !== null) window.clearTimeout(notice);
      if (retry && current()) render();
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
      taskRevision: studyTasks?.revision?.(),
      history: read(`/api/courses/${courseId}/messages${suffix}`),
      tasks: studyTasks ? studyRead(`/api/courses/${courseId}/study-jobs${suffix}`).catch(error => ({ error })) : null
    };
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
      // Never carry the missing chat's attachment selection into its replacement.
      if (!chats.some((chat) => chat.id === state.activeConversationId)) restoreStudyChat(courseId, chats[0].id);
      if (state.expandedCourses[courseId] === undefined) state.expandedCourses[courseId] = true;
      updateCourseFolder(courseId);
    }
    // Persist the resolved chat, including fallback from a deleted/stale saved ID.
    try {
      localStorage.setItem(`studybridge.conversation.${state.user.id}.${state.activeCourseId}`, state.activeConversationId);
    } catch { /* Storage may be disabled. */ }
    if (state.studyHistoryKey !== studyReplyKey()) restoreStudyHistory();
    loadStudyMode();
    if (state.activeCourseId) {
      const courseId = state.activeCourseId;
      const conversationId = state.activeConversationId;
      const replyAtLoad = activeStudyReply();
      // Materials and calendar must never gate chat history or replace the composer.
      if (!isGeneralChat()) void loadStudyMaterials(courseId, isCurrent);
      void loadScheduleItems(false, false, isCurrent, preview).then(() => {
        if (isCurrent()) updateStudySchedule();
      }).catch(() => {});
      if (prefetched.courseId !== courseId || prefetched.conversationId !== conversationId) prefetched = prefetchStudyChat(courseId, conversationId);
      const historyResult = await prefetched.history;
      if (!isCurrent() || courseId !== state.activeCourseId || conversationId !== state.activeConversationId) return;
      if (historyResult.error) throw historyResult.error;
      const messagesData = historyResult.data;
      if (!Array.isArray(messagesData.messages)) throw new Error(ui.text("聊天记录暂时无法刷新，已显示的记录会保留。"));
      state.messages = mergeStudyReply(messagesData.messages, activeStudyReply() || replyAtLoad);
      state.studyHistoryKey = studyReplyKey();
      state.studyHistoryLoading = false;
      rememberStudyHistory();
      render();
      if (studyTasks) await confirmStudyStatus(prefetched.tasks, prefetched.taskRevision);
      else state.studyStatus = "unavailable";
    } else {
      state.docs = [];
      state.messages = [];
    }
  }

  async function loadScheduleItems(refreshCourses = true, strict = false, isCurrent = () => true, preview = null) {
    const userId = state.user?.id, revision = state.dailyWriteRevision;
    const usable = preview && preview.userId === userId && preview.revision === state.dailyWriteRevision
      && Date.now() - preview.at < 10000;
    if (!usable) state.menuSchedule = null;
    const data = await (usable ? preview.read : api("/api/schedule/items"));
    if (state.user?.id !== userId || revision !== state.dailyWriteRevision || !isCurrent()) return;
    if (refreshCourses) state.courses = data.courses || [];
    state.scheduleItems = (data.items || []).map(scheduleImport.floating);
    state.scheduleLoadedAt = Date.now();
    state.scheduleCourses = data.courses || [];
  }

  async function ensureScheduleCourse() {
    if (!state.courses.length) {
      const coursesData = await api("/api/courses");
      state.courses = coursesData.courses || [];
    }
    let course = state.courses.find((item) => item.name === SCHEDULE_COURSE);
    if (!course) {
      const data = await api("/api/courses", { method: "POST", body: { name: SCHEDULE_COURSE, term: "StudyBridge planner" } });
      course = data.course;
      state.courses.unshift(course);
    }
    return course;
  }

  async function loadPage(page, { scheduleView = "calendar", reuseStudyCourses = false, officeShare, officeDocumentId, entryMenu = false } = {}) {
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
    const pageGeneration = ++pageLoadGeneration;
    const generation = ++classmatesGeneration;
    if (page === "schedule") state.dailyView = scheduleView;
    const previousPage = state.page;
    // Only the very next page may use this optional preview. A manual refresh always reads again.
    const preview = previousPage === "menu" ? state.menuSchedule : null;
    state.menuSchedule = null;
    setPage(page, entryMenu);
    page = state.page;
    if (page === "study" && (previousPage !== "study" || !state.activeCourseId)) {
      state.studyMainMenu = false;
      if (!reuseStudyCourses && !isGeneralChat()) switchStudyChat(chatSpaces.general.id, "default");
    }
    const userId = state.user?.id;
    // Every page shares the same request lifetime. Old successes, failures and
    // finally blocks must leave the newer page's data, drafts and busy state alone.
    const isCurrent = () => pageGeneration === pageLoadGeneration && state.user?.id === userId && state.page === page
      && (page !== "classmates" || generation === classmatesGeneration);
    if (page === "menu" && entryMenu) {
      state.busy = false;
      const menu = state.menuSchedule = { userId, revision: state.dailyWriteRevision, at: Date.now(), read: api("/api/schedule/items") };
      void loadScheduleItems(false, false, isCurrent, menu).then(() => {
        if (isCurrent() && state.menuSchedule === menu) updateStudySchedule();
      }).catch(() => { if (state.menuSchedule === menu) state.menuSchedule = null; });
      render();
      return;
    }
    // Grades and direct Docs entry load their own content.
    if (page === "menu" || page === "grades" || officeDocumentId) { state.busy = false; render(); return; }
    state.busy = true;
    if (page === "study") { state.studyHistoryLoading = true; state.studyHistoryError = ""; state.studyStatus = ""; }
    if (page === "community") { state.community = null; state.communityError = ""; state.communityFocusedPost = null; state.communityMoreLoading = false; }
    render();
    try {
      if (page === "study") await loadStudy(isCurrent, reuseStudyCourses, preview);
      if (page === "community") {
        const query = communityQuery();
        const hasSelection = state.communityChannel === "all" || Boolean(communityValue().trim());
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
      if (page === "schedule") await loadScheduleItems(true, false, isCurrent, preview);
      if (page === "email") await mailboxView.load({ isCurrent });
      if (page === "tools" && state.tool !== "email") {
        const data = await api("/api/courses");
        if (!isCurrent()) return;
        state.courses = data.courses || [];
        if (state.tool !== "notes" && (!officeTools.supports(state.tool || "docs") || state.toolView === "generate")) await creativeTools.load(creativeContext());
      }
      if (page === "admin" && canManageInvites()) {
        if (!isAdmin()) {
          const invitations = await api("/api/admin/invites");
          if (!isCurrent()) return;
          if (invitations.actorId !== state.user.id) throw new Error(ui.text("登录账号已变更，请刷新后再试。"));
          state.admin = invitations;
          void refreshReleaseQueue();
        } else {
          const overview = await api("/api/admin/overview");
          if (!isCurrent()) return;
          void refreshReleaseQueue();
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
        classmatesSyncQueued = true;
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
        } else render();
        if (state.page === "classmates" && classmatesSyncQueued) void syncClassmatesLive();
      }
    }
  }

  function stopClassmatesLive() {
    clearInterval(classmatesPoll);
    classmatesPoll = null;
    classmatesSyncQueued = false;
    classmatesGeneration += 1;
  }

  function startClassmatesLive() {
    classmateNotifications.reconcileToast();
    classmateNotifications.sync();
    if (!state.user || state.mode === "admin" || state.page !== "classmates") {
      stopClassmatesLive();
      return;
    }
    if (classmatesPoll) return;
    // Reconcile missed events, including updates handled by another server instance.
    classmatesPoll = setInterval(() => void syncClassmatesLive(), 5000);
  }

  async function syncClassmatesLive() {
    if (!state.user || state.mode === "admin" || state.page !== "classmates" || document.hidden) return;
    if (classmatesSyncing || state.busy) {
      classmatesSyncQueued = true;
      return;
    }
    classmatesSyncing = true;
    classmatesSyncQueued = false;
    const generation = classmatesGeneration;
    const userId = state.user.id;
    const chatId = state.activeClassmateId;
    const chatOpen = state.classmateChatOpen;
    const isCurrent = () => state.user?.id === userId && generation === classmatesGeneration && state.page === "classmates"
      && !state.busy && chatId === state.activeClassmateId && chatOpen === state.classmateChatOpen;
    try {
      if (chatOpen && chatId) {
        const before = state.directMessages;
        const dm = await api(`/api/classmates/${chatId}/messages`);
        if (!isCurrent() || state.directMessages !== before || classmatePendingMessages.has(JSON.stringify([userId, chatId]))) return;
        state.directMessages = dm.messages || [];
        state.directMessageReadIds = dm.readMessageIds || [];
      } else {
        const classmates = await api("/api/classmates");
        if (!isCurrent()) return;
        state.classmates = classmates;
      }
      updateClassmatesLiveView();
      requestAnimationFrame(acknowledgeClassmateRead);
    } catch (error) {
      if (isCurrent() && error.status === 401) stopClassmatesLive();
      if (isCurrent() && chatOpen && error.status === 404) {
        state.classmateChatOpen = false;
        state.activeClassmateId = "";
        classmatesSyncQueued = true;
        render();
      }
    } finally {
      classmatesSyncing = false;
      if (classmatesSyncQueued) {
        classmatesSyncQueued = false;
        void syncClassmatesLive();
      }
    }
  }

  function updateClassmatesLiveView() {
    if (state.classmateChatOpen && state.classmateProfileOpen) {
      const current = root.querySelector(".peer-profile-body");
      if (!current) {
        render();
        return;
      }
      const template = document.createElement("template");
      template.innerHTML = classmatesPage();
      syncDailyEntries(template.content);
      for (const selector of [".dm-header", ".peer-profile-body"]) {
        const element = root.querySelector(selector);
        const next = template.content.querySelector(selector);
        if (element.innerHTML !== next.innerHTML) element.innerHTML = next.innerHTML;
      }
      return;
    }
    const panel = root.querySelector(".chat-panel");
    if (state.classmateChatOpen ? !panel || panel.dataset.chatId !== state.activeClassmateId : Boolean(panel || root.querySelector(".peer-profile-page"))) {
      render();
      return;
    }
    const template = document.createElement("template");
    template.innerHTML = classmatesPage();
    if (state.classmateChatOpen) syncDailyEntries(template.content);
    const selectors = state.classmateChatOpen ? [".dm-header", ".dm-file-queue"] : [".friend-list", ".request-box"];
    for (const selector of selectors) {
      const current = root.querySelector(selector);
      const next = template.content.querySelector(selector);
      if (current.innerHTML === next.innerHTML) continue;
      if (selector === ".request-box") next.open = current.open;
      current.replaceWith(next);
    }
    updateClassmateMutationButtons();
    if (!panel) return;
    const list = panel.querySelector(".dm-list");
    const nextList = template.content.querySelector(".dm-list");
    if (list.innerHTML === nextList.innerHTML) return;
    const nearBottom = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
    const scrollTop = list.scrollTop;
    list.innerHTML = nextList.innerHTML;
    list.scrollTop = nearBottom ? list.scrollHeight : scrollTop;
  }

  async function acknowledgeClassmateRead() {
    if (document.hidden || state.page !== "classmates" || !state.classmateChatOpen || state.classmateProfileOpen || state.busy) return;
    const mobile = mobileNavigation.snapshot();
    if (mobile.active && (mobile.view !== "page" || mobile.panel)) return;
    const chatId = state.activeClassmateId;
    const userId = state.user?.id;
    if (root.querySelector(".chat-panel")?.dataset.chatId !== chatId) return;
    const messageIds = state.directMessageReadIds.filter((id) => !classmateReadPending.has(id)).slice(0, 10000);
    if (!messageIds.length) return;
    messageIds.forEach((id) => classmateReadPending.add(id));
    try {
      const result = await api(`/api/classmates/${chatId}/read`, { method: "POST", body: { messageIds } });
      if (state.user?.id !== userId) return;
      const mate = state.classmates?.classmates.find((item) => item.id === chatId);
      if (mate) mate.unreadCount = result.unreadCount;
      if (state.activeClassmateId === chatId) {
        const read = new Set(messageIds);
        state.directMessageReadIds = state.directMessageReadIds.filter((id) => !read.has(id));
      }
      if (state.page === "classmates") updateClassmatesLiveView();
      void classmateNotifications.refresh();
    } catch {
      // Retry acknowledgement on the next automatic sync after a connection failure.
    } finally {
      messageIds.forEach((id) => classmateReadPending.delete(id));
    }
  }

  function classmateMutationKey(button) {
    const action = button.dataset.action;
    const target = action === "send-dm" ? state.activeClassmateId : button.dataset.id || "";
    return JSON.stringify([state.user?.id, action.startsWith("friend-") ? "friend-response" : action, target]);
  }

  function updateClassmateMutationButtons() {
    root.querySelectorAll('[data-action="add-classmate"], [data-action="friend-accept"], [data-action="friend-ignore"], [data-action="send-dm"]').forEach((button) => {
      button.disabled = classmateMutations.has(classmateMutationKey(button)) || (button.dataset.action === "send-dm" && (!state.activeClassmateId || state.busy));
      if (button.dataset.action === "send-dm") {
        const sending = classmateMutations.has(classmateMutationKey(button));
        button.classList.toggle("is-sending", sending);
        button.setAttribute("aria-busy", String(sending));
        button.setAttribute("aria-label", sending ? ui.text("正在发送") : ui.text("发送消息"));
        const status = root.querySelector(".dm-send-status");
        if (status) status.textContent = sending ? ui.text("正在发送… 请稍候") : ui.text("可粘贴截图或拖入文件 · 单个 12 MB，合计 20 MB");
        root.querySelectorAll('[data-action="remove-dm-file"]').forEach((remove) => { remove.disabled = sending; });
      }
    });
  }

  async function runClassmateMutation(button, work) {
    const key = classmateMutationKey(button);
    if (classmateMutations.has(key)) return;
    const userId = state.user?.id, generation = pageLoadGeneration;
    const isCurrent = () => state.user?.id === userId && state.page === "classmates" && pageLoadGeneration === generation;
    classmateMutations.add(key);
    updateClassmateMutationButtons();
    try {
      await work(isCurrent, userId);
    } catch (error) {
      if (isCurrent()) { setToast(error.message); render(); }
    } finally {
      classmateMutations.delete(key);
      updateClassmateMutationButtons();
    }
  }

  async function readFiles(files, maxBytes = MAX_UPLOAD_BYTES) {
    const list = Array.from(files || []);
    list.forEach((file) => validateUploadFile(file, maxBytes));
    return Promise.all(list.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ fileName: file.name, fileType: file.type, fileSize: file.size, fileData: reader.result });
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    })));
  }

  function validateUploadFile(file, maxBytes = MAX_UPLOAD_BYTES) {
    if (!file) throw new Error(ui.text("没有读取到文件。"));
    if (file.size > maxBytes) {
      throw new Error(ui.message`文件太大：${file.name}。单文件最大支持 ${maxBytes / 1024 / 1024} MB。`);
    }
  }

  function filesFromDataTransfer(dataTransfer) {
    const direct = Array.from(dataTransfer?.files || []).filter(Boolean);
    if (direct.length) return direct;
    return Array.from(dataTransfer?.items || [])
      .map((item) => (item.kind === "file" && typeof item.getAsFile === "function" ? item.getAsFile() : null))
      .filter(Boolean);
  }

  function hasDataTransferFiles(dataTransfer) {
    return Array.from(dataTransfer?.types || []).includes("Files") || Array.from(dataTransfer?.items || []).some((item) => item.kind === "file") || Boolean(dataTransfer?.files?.length);
  }

  function addChatFiles(files) {
    const incoming = Array.from(files || []).filter(Boolean);
    if (!incoming.length) return false;
    incoming.forEach((file) => validateUploadFile(file));
    const seen = new Set(state.uploadFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
    for (const file of incoming) {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (!seen.has(key)) {
        state.uploadFiles.push(file);
        seen.add(key);
      }
    }
    setToast(ui.message`已添加 ${incoming.length} 个文件，发送问题时会一起上传。`);
    return true;
  }

  function syncCourseUploadControls() {
    const dialog = $("courseMaterials");
    if (!dialog) return;
    const busy = Boolean(courseUpload?.pending);
    dialog.querySelectorAll('#docFile, [data-action="save-doc"]').forEach((control) => { control.disabled = busy; });
    const matches = courseUpload && dialog.dataset.course === courseUpload.courseId && dialog.dataset.owner === courseUpload.owner;
    $("courseUploadStatus").textContent = matches ? courseUpload.message : "";
  }

  async function uploadCourseFiles(files) {
    if (!files.length || !state.user) return;
    let blocked;
    if (courseUpload?.pending) blocked = ui.text("课程资料正在上传，请等待当前上传完成。");
    else if (isGeneralChat()) blocked = ui.text("请在对话输入区上传附件，或选择课程后上传课程资料。");
    else if (!state.activeCourseId) blocked = ui.text("请先选择或新增课程。");
    if (blocked) {
      setToast(blocked);
      render();
      return;
    }
    const courseId = state.activeCourseId;
    const owner = state.user.id;
    const viewingCourse = () => state.user?.id === owner && state.mode === "student" && state.page === "study" && state.activeCourseId === courseId;
    const upload = courseUpload = { courseId, owner, pending: true, message: "" };
    let uploaded = 0;
    let currentFile;
    try {
      try {
        files.forEach((file) => validateUploadFile(file, MAX_COURSE_UPLOAD_BYTES));
        for (const selected of files) {
          currentFile = selected;
          upload.message = ui.message`正在上传 ${uploaded + 1}/${files.length}：${selected.name}`;
          syncCourseUploadControls();
          const [file] = await readFiles([selected], MAX_COURSE_UPLOAD_BYTES);
          if (state.user?.id !== owner) return;
          await api(`/api/courses/${courseId}/documents`, { method: "POST", body: { title: file.fileName, ...file } });
          uploaded += 1;
        }
        upload.message = ui.message`已上传 ${uploaded} 个文件。`;
      } catch (error) {
        const message = error.message || ui.text("文件上传失败。");
        upload.message = currentFile
          ? ui.message`已成功上传 ${uploaded}/${files.length} 个文件；${currentFile.name} 上传失败：${message}。已成功上传的资料已保留。`
          : message;
      }
      if (state.user?.id !== owner) return;
      syncCourseUploadControls();
      if (!viewingCourse() || !$("courseMaterials")?.open) {
        setToast(upload.message);
        render();
      }
      if (uploaded && viewingCourse()) await loadPage("study");
      if (uploaded && viewingCourse()) { await learningLoop.refresh(); learningLoop.offer("upload"); }
    } finally {
      upload.pending = false;
      syncCourseUploadControls();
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
        if (!preview.open || !isStudyToolPreviewCurrent(preview)) return;
        preview.close();
      }
      if (action === "preview-course-notes") {
        openStudyToolPreview(button);
        return;
      }
      if (action === "open-feedback") { feedbackView.open(); return; }
      if (action === "plus-plans") { openPlusPlans(); return; }
      if (action === "open-storage") { storageView?.open(); return; }
      if (action === "refresh-admin-storage" || action === "grant-storage") {
        if (!isAdmin() || !state.admin) return;
        const actorId = state.user.id;
        button.disabled = true;
        try {
          if (action === "grant-storage") {
            await api("/api/admin/users/" + encodeURIComponent(button.dataset.userId) + "/storage/grant", {
              method: "POST", headers: { "x-csrf-token": state.admin.membershipCsrfToken },
              body: { actorId, requestId: button.dataset.requestId }
            });
          }
          const report = await api("/api/admin/storage");
          if (state.user?.id === actorId && state.page === "admin" && isAdmin()) {
            state.admin.storageReport = report;
            if (action === "grant-storage") setToast(ui.text("额外空间已开通。"));
            render();
          }
        } finally { button.disabled = false; }
        return;
      }
      if (action === "user-usage") { adminUsage.toggle(button.dataset.id); return; }
      if (action.startsWith("daily-")) { await handleDailyAction(button); return; }
      if (action === "learning-open") { learningLoop.open(); return; }
      if (action === "summarize-study-chat") { await summarizeStudyChat(); return; }
      if (action === "open-course-notes") {
        const userId = state.user?.id, courseId = button.dataset.id;
        state.tool = "notes";
        localStorage.setItem("studybridge.tool", state.tool);
        await loadPage("tools");
        if (state.user?.id === userId && state.page === "tools" && state.tool === "notes") await window.StudyBridgeCourseNotes.openCourse(courseId);
        return;
      }
      if (action === "directory-more") {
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
      }
      if (action === "show-main-menu") {
        const sidebar = button.closest(".sidebar");
        state.studyMainMenu = true;
        state.directoryScroll = sidebar.scrollTop;
        sidebar.dataset.studyDirectory = "false";
        sidebar.scrollTop = state.mainMenuScroll || 0;
        sidebar.querySelector('[data-page="study"]')?.focus({ preventScroll: true });
        return;
      }
      if (action === "close-course-materials") { $("courseMaterials")?.close(); return; }
      if (["show-course-materials", "pick-course-file", "onboard-material"].includes(action)) {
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
      }
      if (action === "learning-start") {
        const topicId = button.dataset.topic, courseId = button.dataset.course, taskId = button.dataset.doc;
        await selectConversation(courseId, "default");
        await learningLoop.startTask(topicId, taskId);
        return;
      }
      if (action === "view-chat-image") { showChatImage(button.dataset.imageUrl, button.dataset.imageName); return; }
      if (action.startsWith("creative-")) { await creativeTools.handle(button, creativeContext()); return; }
      if (action === "auth-tab") {
        switchAuthMode(button.dataset.tab);
        return;
      }
      if (action === "login") {
        const entryUrl = new URL(location.href);
        state.toast = "";
        const data = await api("/api/auth/login?view=workspace", { method: "POST", body: { identifier: $("authEmail")?.value || "", password: $("authPassword")?.value || "" } });
        const confirmedUser = await confirmWorkspaceSession(data.user?.id);
        if (entryUrl.searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
        state.user = confirmedUser;
        state.mode = entryMode(entryUrl, "student");
        await loadPage(entryUrl.searchParams.get("page") || "study", { officeShare: officeTools.takeSharedLink() });
        focusAdminUsersEntry(entryUrl);
        if (entryUrl.searchParams.has("scheduleItem") || entryUrl.searchParams.has("classmateChat")) await openPushLink(entryUrl);
        return;
      }
      if (action === "register") {
        if (!state.authConfig) throw new Error(ui.text("注册配置暂时无法读取，请刷新后重试。"));
        if (state.authConfig.emailVerificationRequired && !/^\d{6}$/.test($("authEmailCode")?.value.trim() || "")) {
          $("authEmailCode")?.focus();
          throw new Error(ui.text("请先向邮箱发送验证码，再填写收到的 6 位验证码。"));
        }
        const data = await api("/api/auth/register?view=workspace", {
          method: "POST",
          body: {
            name: $("authName")?.value || "",
            email: $("authEmail")?.value || "",
            password: $("authPassword")?.value || "",
            passwordConfirm: $("authPasswordConfirm")?.value || "",
            inviteCode: $("authInvite")?.value || "",
            emailCode: $("authEmailCode")?.value || ""
          }
        });
        const confirmedUser = await confirmWorkspaceSession(data.user?.id);
        if (new URL(location.href).searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
        state.user = confirmedUser;
        state.mode = "student";
        await loadPage("profile", { officeShare: officeTools.takeSharedLink() });
        return;
      }
      if (action === "send-email-code") {
        const input = $("authEmail");
        const email = authEmail();
        const key = emailCodeKey(email);
        const reset = state.authMode === "reset";
        if (!email || !input.checkValidity()) { input?.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
        if (!reset && state.authConfig?.inviteRequired && !$("authInvite")?.value.trim()) { $("authInvite")?.focus(); throw new Error(ui.text("请先填写邀请码。")); }
        if (sendingEmailCodes.has(key)) return;
        sendingEmailCodes.add(key);
        updateEmailCooldown();
        authMessage("");
        try {
          const data = await api(reset ? "/api/auth/request-password-reset" : "/api/auth/send-verification", {
            method: "POST", body: reset ? { email } : { email, inviteCode: $("authInvite")?.value || "" }
          });
          startEmailCooldown(key, data.resendAfter || 0);
          if (emailCodeKey(authEmail()) !== key || state.user) return;
          if (reset) {
            authMessage(ui.text("如果该邮箱已注册，请查收验证码。收不到时请检查垃圾邮件，或稍后重新发送。"));
          } else if (data.emailDelivery === "disabled") authMessage(data.message);
          else if (data.emailDelivery === "page") {
            $("authEmailCode").value = data.emailCode;
            authMessage(data.message);
          } else authMessage(ui.message`验证码已发送至 ${email}，${Math.ceil(data.expiresIn / 60)} 分钟内有效。请查看收件箱或垃圾邮件。`);
        } catch (error) {
          if (error.retryAfter) startEmailCooldown(key, error.retryAfter);
          if (emailCodeKey(authEmail()) === key && !state.user) throw error;
        } finally {
          sendingEmailCodes.delete(key);
          updateEmailCooldown();
        }
        return;
      }
      if (action === "wechat-login") {
        button.disabled = true;
        try {
          const result = await api("/api/auth/wechat/start", { method: "POST", body: {
            target: Object.fromEntries(new URLSearchParams(location.search)), share: officeTools.sharedLink, inviteCode: $("authInvite")?.value || ""
          } });
          location.assign(result.location);
        } catch (error) { button.disabled = false; throw error; }
        return;
      }
      if (action === "google-login") {
        const params = new URLSearchParams({ mode: button.dataset.authMode || "login" });
        if (button.dataset.authMode === "register") params.set("inviteCode", $("authInvite")?.value || "");
        const entry = new URL(location.href);
        if (entry.searchParams.get("continue") === "testing_server") params.set("continue", "testing_server");
        for (const key of ["page", "section", "scheduleItem", "classmateChat"]) {
          if (entry.searchParams.has(key)) params.set(key, entry.searchParams.get(key));
        }
        location.assign(`/api/auth/google/start?${params}`);
        return;
      }
      if (action === "forgot-password" || action === "back-to-login") {
        const value = $("authEmail")?.value.trim() || "";
        switchAuthMode(action === "forgot-password" ? "reset" : "login", { email: value.includes("@") ? value : "", focus: "authEmail" });
        return;
      }
      if (action === "confirm-password-reset") {
        if (passwordResetPending) return;
        const input = $("authEmail");
        const email = authEmail();
        if (!email || !input.checkValidity()) { input.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
        const code = $("authEmailCode");
        if (!/^\d{6}$/.test(code.value.trim())) {
          code.focus();
          throw new Error(ui.text("请先向邮箱发送验证码，再填写收到的 6 位验证码。"));
        }
        passwordResetPending = true;
        button.disabled = true;
        authMessage("");
        const isCurrent = () => !state.user && state.authMode === "reset" && authEmail() === email;
        try {
          await api("/api/auth/reset-password", { method: "POST", body: {
            email, emailCode: code.value, password: $("authPassword").value, passwordConfirm: $("authPasswordConfirm").value
          } });
          if (isCurrent()) switchAuthMode("login", { email, message: "密码已重置，请使用新密码登录。", focus: "authPassword" });
        } catch (error) {
          if (isCurrent()) throw error;
        } finally {
          passwordResetPending = false;
          const submit = root.querySelector('[data-action="confirm-password-reset"]');
          if (submit) submit.disabled = false;
        }
        return;
      }
      if (action === "settings") {
        cancelScheduleVoice();
        clearTimeout(learningStyleTimer);
        if ($("englishTerms")) void captureLearningStyle().saver.flush().catch(() => {});
        appearanceController.open();
        return;
      }
      if (action === "mailbox-settings") {
        appearanceController.open();
        document.querySelector('.settings-dialog [data-settings-section="mailbox"]')?.click();
        return;
      }
      if (action.startsWith("mailbox-")) {
        await mailboxView.action(button);
        if (action === "mailbox-view" && ["reply", "learning"].includes(button.dataset.view)) document.getElementById(`mailbox-${button.dataset.view}-button`)?.focus({ preventScroll: true });
        return;
      }
      if (action === "open-push-settings") {
        appearanceController.open(); document.querySelector('[data-settings-section="reminders"]')?.click(); return;
      }
      if (action === "logout") {
        const result = await apiWithTimeout("/api/auth/logout", { method: "POST" });
        studyDrafts.clear();
        learningLoop.reset();
        classmateNotifications.stop();
        dmAttachments.reset();
        classmatePendingMessages.clear();
        mailboxView.reset();
        for (const key of Object.keys(emailDraft)) delete emailDraft[key];
        scheduleQuickRequest?.abort();
        scheduleExtractionRequest?.abort();
        cancelScheduleVoice(); state.scheduleVoiceFile = null;
        appearanceController.reset();
        for (const url of uploadPreviewUrls.values()) URL.revokeObjectURL(url);
        uploadPreviewUrls.clear();
        clearTimeout(learningStyleTimer);
        learningStyleEditor?.saver.dispose();
        learningStyleEditor = null;
        for (const reply of studyReplies.values()) reply.controller.abort();
        deferredStudyReply = null; deferredStudyTasks = false;
        studyTasks?.clear();
        studyHistoryCache.clear();
        localStorage.removeItem("studybridge.page");
        location.replace(result?.betaSignedOut ? "/beta/signed-out" : "/login");
        return true;
      }
      if (action === "mode-student") {
        const destination = state.mode === "admin" ? "menu" : "study";
        state.mode = "student";
        localStorage.setItem("studybridge.mode", "student");
        await loadPage(destination);
        if (destination === "menu" && state.page === "menu") root.querySelector(".side-nav button")?.focus();
        return;
      }
      if (action === "mode-admin") {
        if (!canManageInvites()) return;
        state.mode = "admin";
        localStorage.setItem("studybridge.mode", "admin");
        await loadPage("admin");
        return;
      }
      if (action === "add-course") {
        await addStudyCourse();
        return;
      }
      if (action === "open-study-material") {
        const material = courseMaterials().find(doc => doc.id === button.dataset.id);
        if (!material || state.page !== "study" || isGeneralChat()) return;
        const course = `/api/courses/${encodeURIComponent(state.activeCourseId)}`, id = encodeURIComponent(material.id);
        window.StudyBridgeStudySource.open({
          href: `${course}/documents/${id}`, trigger: button, api,
          currentKey: () => state.user && state.page === "study" ? studyReplyKey() : null,
          material, pdfHref: `${course}/note-source/${id}`
        });
        return;
      }
      if (action === "delete-study-material") {
        await deleteStudyMaterial(button.dataset.id);
        return;
      }
      if (action === "retry-study-materials") {
        const userId = state.user.id, generation = pageLoadGeneration;
        await loadStudyMaterials(state.activeCourseId, () => state.user?.id === userId && pageLoadGeneration === generation && state.page === "study");
        return;
      }
      if (action === "retry-study") { await loadPage("study"); return; }
      if (action === "retry-study-status") { await retryStudyStatus(); return; }
      if (action === "select-course") {
        await selectCourse(button.dataset.id);
        return;
      }
      if (action === "toggle-course" || action === "retry-course") {
        await toggleCourseFolder(button.dataset.id, action === "retry-course"); return;
      }
      if (action === "new-conversation") {
        if (button.disabled) return;
        button.disabled = true;
        try {
          const data = await api(`/api/courses/${button.dataset.id}/conversations`, { method: "POST", body: { title: "新对话" } });
          await selectConversation(button.dataset.id, data.conversation.id);
          $("chatInput")?.focus();
        } finally { button.disabled = false; }
        return;
      }
      if (action === "select-conversation") {
        await selectConversation(button.dataset.id, button.dataset.conversation); return;
      }
      if (action === "rename-conversation") {
        state.renamingConversation = { courseId: button.dataset.id, id: button.dataset.conversation };
        render(); $("conversationRename")?.focus(); $("conversationRename")?.select(); return;
      }
      if (action === "cancel-conversation-name") { state.renamingConversation = null; render(); return; }
      if (action === "save-conversation-name") {
        const title = courseChats.title($("conversationRename")?.value);
        await api(`/api/courses/${button.dataset.id}/conversations/${button.dataset.conversation}`, { method: "PATCH", body: { title } });
        await refreshCourseConversations(button.dataset.id);
        state.renamingConversation = null; render();
        return;
      }
      if (action === "delete-conversation") {
        const courseId = button.dataset.id, conversationId = button.dataset.conversation;
        const title = state.courseConversations[courseId]?.find((chat) => chat.id === conversationId)?.title || ui.text("此对话");
        const key = studyReplyKey(state.user.id, courseId, conversationId);
        const deleted = await studyCourseDialog({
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
          const chats = await refreshCourseConversations(courseId);
          try { localStorage.removeItem(`studybridge.studyMode.${state.user.id}.${courseId}${conversationId === "default" ? "" : `.${conversationId}`}`); localStorage.removeItem(`studybridge.conversation.${state.user.id}.${courseId}`); } catch { /* Storage may be disabled. */ }
          if (state.activeCourseId === courseId && state.activeConversationId === conversationId) {
            await selectConversation(chats.length ? courseId : chatSpaces.general.id, chats[0]?.id || "default");
            studyDrafts.delete(key);
          } else render();
        } finally { button.disabled = false; }
        return;
      }
      if (action === "archive-course") {
        const courseId = button.dataset.id;
        const course = state.courses.find((item) => item.id === courseId);
        if (!course) return;
        const archived = await studyCourseDialog({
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
      }
      if (action === "delete-course") {
        const courseId = button.dataset.id;
        const name = state.courses.find((course) => course.id === courseId)?.name || ui.text("这门课程");
        const deleted = await studyCourseDialog({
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
        studyDrafts.clear(courseId);
        await loadPage("study");
        return;
      }
      if (action === "save-doc") {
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
      }
      if (action === "save-prefs") {
        clearTimeout(learningStyleTimer);
        await captureLearningStyle().saver.flush();
        setToast(ui.text("偏好已保存。"));
        render();
        return;
      }
      if (action === "pick-chat-file") {
        $("chatFile")?.click();
        return;
      }
      if (action === "remove-file-reference") {
        setDraftReferences(draftReferences().filter(file => file.number !== Number(button.dataset.number)));
        render();
        $("chatInput")?.focus();
        return;
      }
      if (action === "dismiss-draft-files") {
        const key = studyReplyKey();
        studyDrafts.set(key, { ...studyDrafts.get(key), reselect:false });
        render();
        return;
      }
      if (action === "remove-chat-file") {
        state.uploadFiles.splice(Number(button.dataset.index), 1);
        render();
        return;
      }
      if (action === "quick-prompt") {
        const input = $("chatInput");
        if (input) {
          input.value = button.dataset.prompt || ""; rememberComposer(true);
          studyComposer.resize();
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }
        return;
      }
      if (action === "study-voice") return dictation.toggle();
      if (action === "cancel-voice") return dictation.cancel();
      if (action === "retry-voice") return dictation.retry();
      if (action === "send-chat") {
        await sendStudyChat();
        return;
      }
      if (action === "practice-explain") {
        await sendStudyChat({ action: "explain", paperId: button.dataset.paper });
        return;
      }
      if (action === "stop-chat") {
        activeStudyReply()?.controller.abort();
        return;
      }
      if (action === "study-task-supplement") {
        const prompt = studyTasks?.supplement(button.dataset.job, state.messages), input = $("chatInput");
        if (prompt && input) {
          if (!input.value.includes(prompt)) input.value = [input.value.trim(), prompt].filter(Boolean).join("\n\n");
          rememberComposer(true);
          studyComposer.resize(); input.scrollIntoView({ block: "center" }); input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }
        return;
      }
      if (action === "stop-study-task" || action === "study-task-cancel" || action === "study-task-retry") {
        if (action === "study-task-retry" && studySendBlocked()) return;
        const id = button.dataset.job || activeStudyTask()?.id;
        if (id) await studyTasks.action(id, action === "study-task-retry" ? "retry" : "cancel");
        return;
      }
      if (action === "save-profile") {
        if (button.disabled) return;
        button.disabled = true;
        const label = button.textContent;
        button.textContent = ui.text("正在处理照片并保存…");
        const message = $("profileSaveStatus");
        if (message) message.textContent = ui.text("正在处理照片并保存…");
        const userId = state.user.id;
        const values = { name: $("profileName")?.value || "", school: $("profileSchool")?.value || "", campus: $("profileCampus")?.value || "", faculty: $("profileFaculty")?.value || "", major: $("profileMajor")?.value || "", sbId: $("profileSbId")?.value || "" };
        const avatar = $("profileAvatarFile")?.files?.[0], cover = $("profileCoverFile")?.files?.[0];
        let data;
        try {
          if (avatar) values.avatarUrl = await prepareProfileImage(avatar, "avatar");
          if (cover) values.backgroundUrl = await prepareProfileImage(cover, "cover");
          if (state.user?.id !== userId) return;
          data = await api("/api/me/profile?view=workspace", { method: "PUT", body: values });
        } catch (error) {
          if (message) message.textContent = error.message || ui.text("保存失败，请重试。");
          return;
        } finally {
          button.disabled = false;
          button.textContent = label;
        }
        if (state.user?.id !== userId) return;
        state.user = data.user;
        setToast(ui.text("资料已保存。"));
        await loadPage("profile");
        return;
      }
      if (action === "community-compose") {
        $("postTopic")?.focus();
        $("postTopic")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      if (action === "community-select" || action === "community-default") {
        const value = action === "community-default" ? profile()[state.communityChannel] : $("communityChannelValue")?.value.trim();
        if (!value) throw new Error(ui.text("请先选择或输入频道名称。"));
        state.communitySelections[state.communityChannel] = value;
        await loadPage("community");
        return;
      }
      if (action === "community-retry") {
        await loadPage("community");
        return;
      }
      if (action === "community-channel") {
        state.communityChannel = button.dataset.channel || "all";
        await loadPage("community");
        return;
      }
      if (action === "community-search" || action === "community-search-clear") {
        state.communitySearch = action === "community-search-clear" ? "" : state.communitySearchDraft.trim();
        state.communitySearchDraft = state.communitySearch;
        await loadPage("community"); return;
      }
      if (action === "community-more") {
        if (state.communityMoreLoading || !state.community?.nextBefore) return;
        const generation = pageLoadGeneration, query = communityQuery(), userId = state.user.id;
        const before = state.community.nextBefore;
        state.communityMoreLoading = true; render();
        try {
          const data = await api(`/api/community?${query}&before=${encodeURIComponent(before)}`);
          if (state.user?.id !== userId || generation !== pageLoadGeneration || state.page !== "community") return;
          state.community = { ...data, posts: [...new Map([...state.community.posts, ...data.posts].map((post) => [post.id, post])).values()] };
        } finally { if (generation === pageLoadGeneration) { state.communityMoreLoading = false; render(); } }
        return;
      }
      if (action === "community-edit") {
        const draft = communityEditor.snapshot();
        if (draft?.saving || (draft && !confirm(ui.text("放弃当前未保存的编辑，打开这条帖子？")))) return;
        const userId = state.user.id, pageGeneration = pageLoadGeneration, generation = ++communityEditOpenGeneration;
        button.disabled = true;
        try {
          const result = await api(`/api/community/posts/${encodeURIComponent(button.dataset.id)}`);
          if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== pageLoadGeneration || generation !== communityEditOpenGeneration) return;
          communityEditor.start(result.post);
          $("communityEditTitle")?.scrollIntoView({ behavior: "smooth", block: "center" });
          $("communityEditContent")?.focus({ preventScroll: true });
        } finally { button.disabled = false; }
        return;
      }
      if (action === "community-edit-save") { communityEditOpenGeneration++; await communityEditor.save(); return; }
      if (action === "community-edit-cancel") { communityEditOpenGeneration++; communityEditor.cancel(); return; }
      if (action === "community-post") {
        if (state.communityPosting || !state.communityDraft.channels.length) return;
        const userId = state.user.id, draft = JSON.stringify(state.communityDraft);
        const channels = state.communityDraft.channels.map((type) => ({ type, ...(type === "all" ? {} : { value: state.communitySelections[type] ?? profile()[type] ?? "" }) }));
        state.communityPosting = true; render();
        try {
          await api("/api/community/posts", { method: "POST", body: { channels, topic: state.communityDraft.topic || "问问题", content: state.communityDraft.content, anonymous: state.communityDraft.anonymous } });
          if (state.user?.id !== userId) return;
          if (JSON.stringify(state.communityDraft) === draft) state.communityDraft = { topic: "", content: "", anonymous: false, channels: state.communityDraft.channels.slice() };
          state.communityChoices = null;
          setToast(ui.text("讨论已发布到所选频道。"));
          if (state.page === "community") await loadPage("community");
        } finally { state.communityPosting = false; if (state.page === "community") render(); }
        return;
      }
      if (action === "community-replies-toggle") {
        const thread = communityReplies.thread(button.dataset.id);
        thread.open = !thread.open;
        updateCommunityThread(button.dataset.id);
        if (thread.open && !thread.loaded) await communityReplies.load(button.dataset.id);
        return;
      }
      if (action === "community-replies-refresh" || action === "community-replies-older") {
        await communityReplies.load(button.dataset.id, action === "community-replies-older"); return;
      }
      if (action === "community-reply-send") { await communityReplies.send(button.dataset.id); return; }
      if (action === "community-reply-delete") {
        if (confirm(ui.text("删除这条回复？"))) await communityReplies.remove(button.dataset.id, button.dataset.replyId);
        return;
      }
      if (action === "community-focus-close") { state.communityFocusedPost = null; render(); return; }
      if (["community-notifications-refresh", "community-notifications-more", "community-notification-open", "community-like", "community-delete"].includes(action)) {
        const userId = state.user.id, pageGeneration = pageLoadGeneration, mutation = `${userId}:${action}:${button.dataset.id || ""}`;
        if (communityMutations.has(mutation)) return;
        communityMutations.add(mutation); button.disabled = true;
        try {
          if (action === "community-like" || action === "community-delete") {
            const post = state.communityFocusedPost?.id === button.dataset.id ? state.communityFocusedPost : state.community?.posts.find((post) => post.id === button.dataset.id);
            if (!post) return;
            if (action === "community-delete") {
              if (!confirm(ui.text("删除这条帖子？它将从所有发布频道移除，回复也将无法访问。"))) return;
              await api(`/api/community/posts/${post.id}`, { method: "DELETE" });
              if (state.user?.id !== userId) return;
              if (state.community) state.community.posts = state.community.posts.filter((item) => item.id !== post.id);
              if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = null;
              if (state.communityNotices) state.communityNotices.notifications = state.communityNotices.notifications.filter((notice) => notice.postId !== post.id);
            } else {
              const channel = post.channels.find((entry) => entry.type === state.communityChannel && (entry.type === "all" || entry.label === communityValue())) || post.channels[0];
              const query = new URLSearchParams({ channel: channel.type });
              if (channel.type !== "all") query.set("value", channel.label);
              const result = await api(`/api/community/posts/${post.id}/like?${query}`, { method: "PATCH", body: { liked: !post.likedByMe } });
              if (state.user?.id !== userId) return;
              if (state.community) state.community.posts = state.community.posts.map((item) => item.id === post.id ? result.post : item);
              if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = result.post;
            }
          } else if (action === "community-notification-open") {
            const result = await api(`/api/community/posts/${button.dataset.postId}`);
            await api(`/api/community/notifications/${encodeURIComponent(button.dataset.id)}/read`, { method: "PATCH" });
            if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== pageLoadGeneration) return;
            const notice = state.communityNotices?.notifications.find((item) => item.id === button.dataset.id);
            if (notice) notice.read = true;
            state.communityFocusedPost = result.post;
            communityReplies.thread(result.post.id).open = true;
            render();
            await communityReplies.load(result.post.id);
            document.getElementById(`community-thread-${result.post.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          } else {
            const before = action === "community-notifications-more" ? state.communityNotices?.nextBefore : "";
            if (action === "community-notifications-more" && !before) return;
            const result = await api(`/api/community/notifications${before ? `?before=${encodeURIComponent(before)}` : ""}`);
            if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== pageLoadGeneration) return;
            state.communityNotices = { ...result, notifications: before ? [...new Map([...state.communityNotices.notifications, ...result.notifications].map((notice) => [notice.id, notice])).values()] : result.notifications };
            state.communityNoticeError = "";
          }
          if (state.page === "community") render();
        } finally { communityMutations.delete(mutation); button.disabled = false; }
        return;
      }
      if (action === "refresh-classmates") {
        await loadPage("classmates");
        return;
      }
      if (action === "add-classmate") {
        const sbId = $("classmateSbId")?.value || "";
        await runClassmateMutation(button, async (isCurrent, userId) => {
          const data = await api("/api/classmates", { method: "POST", body: { sbId } });
          if (state.user?.id !== userId) return;
          if ($("classmateSbId")?.value === sbId) $("classmateSbId").value = "";
          if (classmateListDraft === sbId) classmateListDraft = "";
          if (!isCurrent()) return;
          setToast(data.status === "connected" ? ui.text("已经成为同学，可以聊天了。") : ui.text("好友申请已发送，等待对方通过。"));
          await loadPage("classmates");
        });
        return;
      }
      if (action === "friend-accept" || action === "friend-ignore") {
        await runClassmateMutation(button, async (isCurrent) => {
          await api(`/api/classmate-requests/${button.dataset.id}`, { method: "PATCH", body: { action: action === "friend-accept" ? "accept" : "ignore" } });
          if (isCurrent()) await loadPage("classmates");
        });
        return;
      }
      if (action === "select-classmate") {
        const chatId = button.dataset.id;
        classmateListScroll = window.scrollY;
        classmateListDraft = $("classmateSbId")?.value || "";
        classmateRequestsOpen = root.querySelector(".request-box")?.open || false;
        state.activeClassmateId = chatId;
        state.classmateChatOpen = true;
        state.classmateProfileOpen = false;
        state.directMessages = [];
        state.directMessageReadIds = [];
        await loadPage("classmates");
        if (state.classmateChatOpen && state.activeClassmateId === chatId) window.scrollTo(0, 0);
        return;
      }
      if (action === "back-classmates") {
        classmatesGeneration += 1;
        state.busy = false;
        state.classmateChatOpen = false;
        state.classmateProfileOpen = false;
        render();
        window.scrollTo(0, classmateListScroll);
        root.querySelector(`.friend-row[data-id="${CSS.escape(state.activeClassmateId)}"]`)?.focus({ preventScroll: true });
        void syncClassmatesLive();
        return;
      }
      if (action === "view-classmate-profile") {
        const list = root.querySelector(".dm-list");
        if (!list || !state.classmateChatOpen) return;
        classmateProfileChatScroll = list.scrollTop;
        classmateProfileChatAtBottom = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
        state.classmateProfileOpen = true;
        render();
        root.querySelector("[data-action='back-classmate-chat']")?.focus({ preventScroll: true });
        return;
      }
      if (action === "back-classmate-chat") {
        state.classmateProfileOpen = false;
        render();
        const list = root.querySelector(".dm-list");
        if (list) list.scrollTop = classmateProfileChatAtBottom ? list.scrollHeight : classmateProfileChatScroll;
        root.querySelector(".dm-header .peer-avatar-button")?.focus({ preventScroll: true });
        void syncClassmatesLive();
        return;
      }
      if (action === "attach-dm") { $("dmFiles")?.click(); return; }
      if (action === "remove-dm-file") { dmAttachments.remove(Number(button.dataset.index)); render(); return; }
      if (action === "send-dm") {
        if (!state.activeClassmateId) throw new Error(ui.text("请先选择一位同学。"));
        const chatId = state.activeClassmateId;
        const input = $("dmInput");
        const draft = input?.value || "";
        const content = draft.trim();
        if ((!content && !dmAttachments.files().length) || button.disabled || state.busy) return;
        const sent = dmAttachments.snapshot(draft);
        await runClassmateMutation(button, async (isCurrent, userId) => {
          const key = JSON.stringify([userId, chatId]);
          const pending = { mine: true, pending: true, content,
            attachmentPreview: sent.files.length ? directAttachments.renderPending(sent.files, dmAttachments.preview) : "" };
          classmatePendingMessages.set(key, pending);
          let result;
          try {
            updateClassmatesLiveView();
            const list = root.querySelector(".dm-list");
            if (list) list.scrollTop = list.scrollHeight;
            const attachments = sent.files.length ? await readFiles(sent.files, directAttachments.fileBytes) : [];
            if (state.user?.id !== userId) return;
            result = await api(`/api/classmates/${chatId}/messages`, { method: "POST", body: { content, attachments, clientId: sent.clientId } });
          } finally {
            classmatePendingMessages.delete(key);
            if (!result && state.user?.id === userId && state.page === "classmates" && state.classmateChatOpen && state.activeClassmateId === chatId) updateClassmatesLiveView();
          }
          if (state.user?.id !== userId) return;
          dmAttachments.sent(sent);
          const currentInput = root.querySelector(".chat-panel")?.dataset.chatId === chatId ? $("dmInput") : null;
          if (currentInput?.value === draft) currentInput.value = "";
          if (state.directMessageDrafts[chatId] === draft) state.directMessageDrafts[chatId] = "";
          if (state.page !== "classmates" || !state.classmateChatOpen || state.activeClassmateId !== chatId) return;
          const message = result.message;
          if (!state.directMessages.some((item) => item.id === message.id)) state.directMessages = [...state.directMessages, message].slice(-80);
          updateClassmatesLiveView();
          const list = root.querySelector(".dm-list");
          if (list) list.scrollTop = list.scrollHeight;
          $("dmInput")?.focus({ preventScroll: true });
        });
        return;
      }
      if (action === "draft-email") {
        if (emailDraft.generating) return;
        if (!$("emailOriginal")?.value.trim()) { emailDraft.error = ui.text("请先粘贴收到的邮件内容。"); render(); $("emailOriginal")?.focus(); return; }
        const prompt = `请帮我处理这封邮件。\n邮件原文：${$("emailOriginal")?.value || ""}\n我想怎么回复：${$("emailGoal")?.value || ""}\n语气：${$("emailTone")?.value || ""}\n输出：${$("emailOutput")?.value || ""}`;
        const actor = state.user.id, request = {};
        emailDraft.request = request; emailDraft.generating = true; emailDraft.error = "";
        render();
        const current = () => state.user?.id === actor && emailDraft.request === request;
        try {
          const data = await api(`/api/courses/${chatSpaces.general.id}/chat`, { method: "POST", body: { conversationId: "default", message: prompt, mode: "email" } });
          if (current()) emailDraft.output = formatText((data.messages || []).at(-1)?.content || "");
        } catch (error) { if (current()) emailDraft.error = error.message; }
        finally { if (current()) { emailDraft.generating = false; delete emailDraft.request; if (state.page === "email") render(); } }
        return;
      }
      if (action === "schedule-day") {
        if (!scheduleImport.validDate(button.dataset.date)) return;
        state.scheduleSelectedDate = button.dataset.date;
        state.scheduleMonth = button.dataset.date.slice(0, 7);
        const model = scheduleMonthModel();
        root.querySelector(".planner-month-layout").outerHTML = scheduleCalendarView.renderMonth(model, dueText);
        if (!state.scheduleManualDraft.date) $("scheduleDate").value = model.selectedDate;
        if (button.classList.contains("planner-day")) {
          root.querySelector('.planner-day[aria-pressed="true"]')?.focus({ preventScroll: true });
        }
        return;
      }
      if (action === "schedule-month" || action === "schedule-today" || action === "schedule-agenda" || action === "schedule-type") {
        const model = scheduleMonthModel();
        if (action === "schedule-month") {
          state.scheduleMonth = scheduleCalendarView.shiftMonth(model.month, Number(button.dataset.offset));
          state.scheduleSelectedDate = state.scheduleMonth === model.today.slice(0, 7) ? model.today : `${state.scheduleMonth}-01`;
        }
        if (action === "schedule-today") { state.scheduleSelectedDate = model.today; state.scheduleMonth = model.today.slice(0, 7); }
        if (action === "schedule-agenda" && ["upcoming", "all", "completed"].includes(button.dataset.view)) state.scheduleAgendaView = button.dataset.view;
        if (action === "schedule-type") state.scheduleAgendaTypes = scheduleCalendarView.toggleType(state.scheduleAgendaTypes, button.dataset.type);
        render();
        if (action === "schedule-type") root.querySelector(`.planner-type-filters [data-type="${button.dataset.type}"]`)?.focus({ preventScroll: true });
        if (action === "schedule-agenda") root.querySelector(`.planner-tabs [data-view="${state.scheduleAgendaView}"]`)?.focus({ preventScroll: true });
        if (action === "schedule-month") root.querySelector(`.planner-month-nav [data-offset="${button.dataset.offset}"]`)?.focus({ preventScroll: true });
        if (action === "schedule-today") root.querySelector('[data-action="schedule-today"]')?.focus({ preventScroll: true });
        return;
      }
      if (action === "schedule-new") {
        if (!scheduleImport.validDate(button.dataset.date)) return;
        state.scheduleManualDraft.date = button.dataset.date;
        state.scheduleManualOpen = true;
        render();
        $("scheduleManual")?.scrollIntoView({ block: "center" });
        $("scheduleQuickText")?.focus({ preventScroll: true });
        return;
      }
      if (action === "add-schedule") {
        if (button.disabled || state.scheduleSaving) return;
        const day = $("scheduleDate")?.value || "";
        const startsAt = `${day}T${$("scheduleClock")?.value || ""}`;
        const endClock = $("scheduleEndClock")?.value || "";
        const title = $("scheduleTitle")?.value.trim() || "";
        // Capture the visible form before any validation or asynchronous save so
        // failures can restore it even when a field did not emit an input event.
        state.scheduleManualDraft = {
          title: $("scheduleTitle")?.value || "", kind: $("scheduleKind")?.value || "EVENT", date: day,
          time: $("scheduleClock")?.value || "", endTime: endClock,
          course: $("scheduleCourse")?.value || "", location: $("scheduleLocation")?.value || "", notes: $("scheduleNotes")?.value || ""
        };
        if (!title || !scheduleImport.validTime(startsAt)) throw new Error(ui.text("请填写标题和有效日期、时间。"));
        if (endClock && (!scheduleImport.validClock(endClock) || endClock <= startsAt.slice(11))) throw new Error(ui.text("结束时间应晚于开始时间；跨天安排请分天添加。"));
        cancelScheduleVoice();
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const payload = { title, kind: scheduleImport.kind($("scheduleKind")?.value) || "EVENT", course: $("scheduleCourse")?.value || "", startsAt,
          endsAt: endClock ? `${day}T${endClock}` : "", timeZone, location: $("scheduleLocation")?.value || "", notes: $("scheduleNotes")?.value || "", completedAt: "" };
        button.disabled = true;
        state.scheduleSaving = true;
        try {
        const course = await ensureScheduleCourse();
        await api(`/api/courses/${course.id}/documents`, { method: "POST", body: { title: `${SCHEDULE_PREFIX} ${payload.title}`, type: "Schedule", text: JSON.stringify(payload) } });
        state.scheduleManualDraft = {};
        state.scheduleManualOpen = false;
        state.scheduleSelectedDate = day;
        state.scheduleMonth = day.slice(0, 7);
        state.scheduleSaving = false;
        setToast(ui.text("安排已保存，已同步到月历和完整日程。"));
        if (state.page === "schedule") render();
        try {
          await loadScheduleItems();
        } catch {
          setToast(ui.text("安排已保存，日历刷新暂未完成，请稍后刷新页面；无需重复添加。"));
        }
        if (state.page === "schedule") render();
        } finally { state.scheduleSaving = false; button.disabled = false; }
        return;
      }
      if (action === "schedule-voice") {
        if (scheduleVoiceRecorder.phase !== "idle") { scheduleVoiceRecorder.stop(); return; }
        if (state.scheduleImportBusy || state.scheduleDrafts.length || state.scheduleVoicePending) return;
        await scheduleVoiceRecorder.start();
        return;
      }
      if (action === "schedule-voice-retry") { await transcribeScheduleVoice(state.scheduleVoiceFile); return; }
      if (action === "cancel-schedule-parse") { scheduleQuickRequest?.abort(); return; }
      if (action === "choose-schedule-time") {
        if (state.scheduleImportBusy) return;
        const section = button.closest("[data-draft]");
        const item = state.scheduleDrafts[Number(section?.dataset.draft)];
        if (!item?.timeAmbiguity?.options.includes(button.dataset.time)) return;
        Object.assign(item, scheduleImport.withDatePart(item, "time", button.dataset.time));
        state.scheduleReviewError = "";
        section.querySelector('[data-draft-field="time"]').value = button.dataset.time;
        refreshScheduleDraftSummary(section, item);
        return;
      }
      if (action === "parse-schedule-text") { await parseScheduleQuick(); return; }
      if (action === "match-schedule-calendar") { await matchScheduleCalendar(); return; }
      if (action === "remove-schedule-file") { removeScheduleFile(); return; }
      if (action === "extract-schedule") { await extractScheduleFile(); return; }
      if (action === "focus-schedule-issue") { focusScheduleDraftIssue(); return; }
      if (action === "collapse-schedule-review") { collapseScheduleReview(); return; }
      if (action === "confirm-schedule") { await confirmScheduleImport(); return; }
      if (action === "cancel-schedule") {
        if (state.scheduleImportBusy) return;
        if (state.scheduleDraftOrigin === "file") { removeScheduleFile(); return; }
        state.scheduleDrafts = [];
        setScheduleImportStatus(ui.text("已取消，未添加待确认项目。原文已保留，可修改后重新整理。"));
        render(); return;
      }
      if (["edit-schedule", "delete-schedule", "edit-schedule-course", "delete-schedule-course"].includes(action)) {
        const userId = state.user.id;
        const group = action.endsWith("-course") ? scheduleManagement.groups(state.scheduleItems).find((entry) => entry.key === button.dataset.key) : null;
        const item = group ? null : state.scheduleItems.find((entry) => entry.docId === button.dataset.doc && entry.courseId === button.dataset.course);
        if (!group && !item) throw new Error(ui.text("找不到这个安排，请刷新日程后重试。"));
        scheduleManagementUi.open({ items: state.scheduleItems, item, group, operation: action.startsWith("edit") ? "edit" : "delete", api,
          isCurrent: () => state.user?.id === userId,
          onBatch: ({ operation, batch, items }) => {
            state.dailyWriteRevision++;
            const selected = new Set(batch.map((entry) => `${entry.courseId}/${entry.docId}`));
            state.scheduleItems = state.scheduleItems.filter((entry) => !selected.has(`${entry.courseId}/${entry.docId}`));
            if (operation === "edit") state.scheduleItems.push(...items.map(scheduleImport.floating));
            syncDailyEntries();
            if (state.page === "schedule") render();
            else if (currentStudyDaily()) { updateStudySchedule(); showStudyDaily(); }
          },
          onDone: (message) => { setToast(message); if (state.page === "schedule" || currentStudyDaily()) render(); }
        });
        return;
      }
      if (action === "complete-schedule") {
        const item = state.scheduleItems.find((entry) => entry.docId === button.dataset.doc && entry.courseId === button.dataset.course);
        if (!item) throw new Error(ui.text("找不到这个提醒。"));
        if (scheduleImport.completion(item).classMeeting) return;
        await api("/api/schedule/manage", { method: "POST", body: { operation: "edit", items: [{ courseId: item.courseId, docId: item.docId }], patch: { completed: true } } });
        await loadPage("schedule");
        return;
      }
      if (action === "tool-mode") {
        if (!["notes", "docs", "sheets", "slides", "images", "cheatsheet"].includes(button.dataset.tool)) return;
        creativeTools.capture();
        officeTools.capture();
        if (state.officeEntry?.share) history.replaceState(history.state, "", location.pathname + location.search);
        state.tool = button.dataset.tool || "docs";
        state.toolView = "library";
        state.officeEntry = null;
        localStorage.setItem("studybridge.tool", state.tool);
        renderToolsWorkspace();
        if (state.tool !== "notes" && state.tool !== "email" && !officeTools.supports(state.tool)) { await creativeTools.load(creativeContext()); renderToolsWorkspace(); }
        return;
      }
      if (["office-view-library", "office-view-generate", "office-library-open", "office-library-new", "office-library-resume", "office-library-generated"].includes(action)) {
        if (!officeTools.supports(state.tool)) return;
        officeTools.capture();
        creativeTools.capture();
        const userId = state.user?.id, tool = state.tool, entry = state.officeEntry;
        if (action === "office-view-library") {
          await officeTools.flush();
          if (state.officeEntry !== entry) return;
        }
        if (state.user?.id !== userId || state.tool !== tool || state.page !== "tools") return;
        if (state.officeEntry?.share) history.replaceState(history.state, "", location.pathname + location.search);
        state.toolView = action === "office-view-library" ? "library" : ["office-view-generate", "office-library-generated"].includes(action) ? "generate" : "edit";
        state.officeEntry = state.toolView === "edit" ? { key: crypto.randomUUID(), ...(action === "office-library-new" ? { create: true } : action === "office-library-resume" ? { resume: true } : { id: button.dataset.id }) } : null;
        if (state.toolView === "library") window.StudyBridgeOfficeLibrary.invalidate(userId);
        if (state.toolView === "edit") officeTools.mark(tool, "selected");
        renderToolsWorkspace();
        if (state.toolView === "generate") {
          await creativeTools.load(creativeContext());
          if (state.user?.id !== userId || state.tool !== tool || state.toolView !== "generate" || state.page !== "tools") return;
          if (action === "office-library-generated") creativeTools.select(button.dataset.id);
          renderToolsWorkspace();
        }
        return;
      }
      if (action === "copy-output") {
        await window.StudyBridgeClipboard.copyText($("toolOutput")?.innerText || "");
        setToast(ui.text("已复制。"));
        render();
        return;
      }
      if (action === "refresh-release-queue") return refreshReleaseQueue();
      if (action === "toggle-hidden-releases") return toggleHiddenReleases();
      if (action === "set-release-visibility") {
        return saveReleaseMark(button.dataset.releaseVisibility, "hidden", !releaseQueueView.showHidden);
      }
      if (action === "admin-refresh") {
        state.status = await api("/api/admin/system-status?probe=1");
        await loadPage("admin");
        return;
      }
      if (action === "set-user-membership") {
        const userId = button.dataset.id, actorId = state.user.id;
        if (adminMembershipPending.has(userId)) return;
        const row = button.closest("[data-membership-user-row]"), status = row.querySelector(".admin-membership-status");
        const select = row.querySelector("[data-user-level]");
        const accessLevel = select.value, expectedLevel = select.dataset.current;
        adminMembershipPending.add(userId); select.disabled = true; button.disabled = true; status.classList.remove("is-error"); status.textContent = ui.text("正在更新…");
        try {
          const result = await api(`/api/admin/users/${encodeURIComponent(userId)}/membership`, { method: "PATCH",
            headers: { "x-csrf-token": state.admin.membershipCsrfToken }, body: { actorId, accessLevel, expectedLevel } });
          if (state.user?.id !== actorId) return;
          const target = state.admin?.users.find(user => user.id === userId);
          if (target) Object.assign(target, { membershipTier: result.user.membershipTier, role: result.user.role });
          if (userId === actorId) applyMembership(result.user.membershipTier);
          updateAdminMembershipLabels(); status.textContent = ui.text("身份已更新");
        } catch (error) {
          if (state.user?.id !== actorId) return;
          status.classList.add("is-error"); status.textContent = error.message || ui.text("更新失败，请重试。");
          if (error.status === 409) {
            try {
              const overview = await api("/api/admin/overview");
              if (state.user?.id === actorId && state.page === "admin") mergeAdminMembership(overview);
            } catch { /* Keep the explicit error and allow a manual refresh. */ }
          }
        } finally {
          adminMembershipPending.delete(userId); if (button.isConnected) button.disabled = false;
          if (state.user?.id === actorId) updateAdminMembershipLabels();
        }
        return;
      }
      if (action === "refresh-plus-grants") { await loadPage("admin"); return; }
      if (action === "coadmin-invite" || action === "coadmin-upgrade") {
        const overview = state.admin, actorId = state.user?.id;
        if (state.user?.role !== "co-admin" || overview?.actorId !== actorId || !overview.quota || overview.submitting) return;
        const upgrade = action === "coadmin-upgrade", input = $(upgrade ? "coAdminPlusEmail" : "inviteLabel");
        if (upgrade && (!input.value.trim() || !input.validity.valid)) {
          input.required = true; input.reportValidity(); return;
        }
        const value = input.value.trim(), intent = JSON.stringify([action, value, overview.quota.month]);
        if (overview.retry?.intent !== intent) overview.retry = { intent, requestId: crypto.randomUUID() };
        overview.submitting = true;
        button.disabled = true;
        try {
          const result = await api(upgrade ? "/api/admin/plus-grants" : "/api/admin/invites", {
            method: "POST", headers: { "x-csrf-token": overview.csrfToken },
            body: { actorId, month: overview.quota.month, requestId: overview.retry.requestId, ...(upgrade ? { email: value } : { label: value }) }
          });
          if (state.user?.id !== actorId || state.page !== "admin" || state.admin !== overview) return;
          overview.quota = result.quota;
          overview.retry = null;
          if (result.invite && !overview.invites.some(i => i.id === result.invite.id)) overview.invites.unshift(result.invite);
          setToast(ui.text(upgrade ? (result.changed ? "已升级为 Plus。" : "该用户已是 Plus，本次未占用名额。") : "Plus 邀请码已生成。"));
          render();
        } catch (error) {
          if (state.user?.id !== actorId || state.page !== "admin" || state.admin !== overview) return;
          if (error.status === 409) await loadPage("admin");
          if (state.user?.id === actorId && state.page === "admin") {
            setToast(error.message);
            // Keep the email or invitation label and the retry key after an uncertain response.
            root.querySelector(".toast")?.remove();
            root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(error.message)}</div>`);
          }
        } finally { overview.submitting = false; button.disabled = false; }
        return;
      }
      if (action === "generate-invite") {
        if (!isAdmin() || button.disabled) return;
        const actorId = state.user.id;
        button.disabled = true;
        try {
          await api("/api/admin/invites", { method: "POST", body: {
            label: $("inviteLabel")?.value || "", role: $("inviteRole")?.value || "student", actorId
          } });
          if (state.user?.id === actorId && state.mode === "admin") await loadPage("admin");
        } finally { button.disabled = false; }
        return;
      }
      if (action === "toggle-invite") {
        await api(`/api/admin/invites/${button.dataset.id}`, { method: "PATCH", body: { active: button.dataset.active === "true" } });
        await loadPage("admin");
        return;
      }
      if (action === "delete-invite") {
        if (!await confirmInviteDeletion(button.dataset.code)) return;
        button.disabled = true;
        try {
          await api(`/api/admin/invites/${button.dataset.id}`, { method: "DELETE" });
          setToast(ui.text("邀请码已删除。"));
          await loadPage("admin");
        } finally {
          button.disabled = false;
        }
        return;
      }
      if (action === "reset-password") {
        const data = await api(`/api/admin/password-resets/${button.dataset.id}`, { method: "POST" });
        alert(ui.message`临时密码：${data.temporaryPassword || data.password || ui.text("请查看返回结果")}`);
        await loadPage("admin");
        return;
      }
    } catch (error) {
      if (action === "logout") {
        return false;
      } else if (!state.user && root.querySelector(".auth-feedback")) {
        authMessage(action === "login" && error.status === 429 && error.retryAfter > 0
          ? ui.message`登录尝试过于频繁，请在 ${Math.ceil(error.retryAfter)} 秒后重试。`
          : ui.text(error.message));
      }
      else { setToast(error.message); render(); }
    } finally {
      if (authSubmission && button.isConnected) button.disabled = false;
    }
  }

  function keepLatestAfterFontLoad(list) {
    if (!document.fonts || document.fonts.status === "loaded"
      || list.scrollHeight - list.clientHeight - list.scrollTop > 2) return;
    // Intentional history reading takes priority over following a late font swap.
    let interrupted = false;
    const interrupt = () => { interrupted = true; };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const event of events) list.addEventListener(event, interrupt, { passive: true });
    document.fonts.ready.then(() => {
      for (const event of events) list.removeEventListener(event, interrupt);
      if (list.isConnected && !interrupted) {
        list.scrollTop = list.scrollHeight;
        if (list.classList.contains("dm-list")) acknowledgeClassmateRead();
      }
    });
  }

  const syncScheduleTimeZone = window.StudyBridgePush.createTimeZoneSync({ api, getUser: () => state.user });
  setInterval(() => { if (!document.hidden) void syncScheduleTimeZone(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void syncScheduleTimeZone(); });

  let draftStorage;
  try { draftStorage = localStorage; } catch { /* Continue with visible storage failure feedback. */ }
  const durableDrafts = window.StudyBridgeDrafts.create(draftStorage);
  const scheduleDraftFields = ["scheduleDrafts", "scheduleSource", "scheduleDraftOrigin", "scheduleQuickText", "scheduleCalendar", "scheduleCalendarDraft", "scheduleFromDate", "scheduleImportedCourses", "scheduleImportOpen", "scheduleManualOpen"];
  const scheduleDraftDefaults = Object.fromEntries(scheduleDraftFields.map(key => [key, structuredClone(state[key] ?? null)]));
  let draftOwner = "", draftSaveError = false;
  function saveScheduleDraft() {
    if (!draftOwner || state.user?.id !== draftOwner) return;
    draftSaveError = !durableDrafts.write(draftOwner, "schedule", Object.fromEntries(scheduleDraftFields.map(key => [key, state[key]])));
    root.querySelectorAll("[data-draft-storage]").forEach(el => { el.textContent = ui.text(draftSaveError ? "本机草稿保存失败，请保留页面。" : "草稿仅保存在本机，确认后才加入账号日程。"); });
  }
  function syncScheduleDraft() {
    const next = state.user?.id || "";
    if (next !== draftOwner) {
      draftOwner = next;
      const saved = durableDrafts.read(next, "schedule");
      for (const key of scheduleDraftFields) state[key] = structuredClone(scheduleDraftDefaults[key]);
      if (saved && Array.isArray(saved.scheduleDrafts) && saved.scheduleDrafts.length <= 1000) for (const key of scheduleDraftFields) if (key in saved) state[key] = saved[key];
    } else saveScheduleDraft();
  }
  window.addEventListener("pagehide", saveScheduleDraft);
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveScheduleDraft(); });
  root.addEventListener("input", event => {
    const field = event.target, paperId = field.form?.dataset.practicePaper;
    if (!paperId || !/^q[1-9]\d{0,2}$/.test(field.name)) return;
    savePracticeDraft(paperId, { ...practiceDraft(paperId), [field.name.slice(1)]: field.value });
    field.form.querySelector("[data-practice-status]").textContent = "";
  });
  root.addEventListener("submit", event => {
    const form = event.target, paperId = form.dataset.practicePaper;
    if (!paperId) return;
    event.preventDefault();
    if (form.querySelector('button[type="submit"]').disabled) return;
    const status = form.querySelector("[data-practice-status]");
    const answers = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name.slice(1), String(value).trim()]).filter(([, value]) => value));
    if (!Object.keys(answers).length) {
      status.textContent = ui.text("请至少完成一道题再提交。");
      return;
    }
    savePracticeDraft(paperId, answers);
    void sendStudyChat({ action: "submit", paperId, answers }).catch(error => {
      if (form.isConnected) status.textContent = error.message;
    });
  });
  root.addEventListener("input", () => queueMicrotask(saveScheduleDraft));
  root.addEventListener("change", () => queueMicrotask(saveScheduleDraft));

  function render() {
    if (!state.user || state.page !== "study" || state.mode !== "student") dictation.cancel();
    const studyDailyFocus = studyDaily?.panel.contains(document.activeElement) ? document.activeElement : null;
    const studyToolPreview = $("studyToolPreview");
    if (studyToolPreview?.open && !isStudyToolPreviewCurrent(studyToolPreview)) studyToolPreview.close();
    window.StudyBridgeStudySource?.sync(state.user && state.page === "study" ? studyReplyKey() : null);
    syncScheduleDraft();
    void syncScheduleTimeZone();
    scheduleManagementUi.closeIfStale();
    const renameInput = $("conversationRename");
    if (renameInput && state.renamingConversation?.courseId === renameInput.dataset.course && state.renamingConversation.id === renameInput.dataset.conversation) state.renamingConversation.title = renameInput.value;
    appearanceController.sync(state.user);
    void learningLoop.sync();
    officeTools.capture();
    creativeTools.capture();
    const oldMaterials = $("courseMaterials");
    const reopenMaterials = oldMaterials?.open;
    const preferencesOpen = root.querySelector(".study-preferences")?.open;
    const previousGrades = root.querySelector("#grade-module");
    const keepGrades = previousGrades && state.user?.id === previousGrades.dataset.userId && state.page === "grades";
    const gradeDialog = previousGrades?.shadowRoot?.getElementById("grade-dialog");
    const gradeDialogOpen = gradeDialog?.open;
    if (!keepGrades) previousGrades?.gradePlanner?.destroy();
    const previousAdminWorkspace = root.querySelector(".admin-workspace");
    const previousAdminScroll = previousAdminWorkspace?.scrollTop || 0;
    const previousMobilePageScroll = root.querySelector(".workspace")?.scrollTop || 0;
    const previousSidebar = root.querySelector(".sidebar");
    const previousSidebarScroll = previousSidebar?.scrollTop || 0;
    const practiceField = root.ownerDocument?.activeElement;
    const previousPractice = practiceField?.form?.dataset.practicePaper && {
      paper: practiceField.form.dataset.practicePaper, name: practiceField.name, value: practiceField.value,
      selection: typeof practiceField.selectionStart === "number" ? [practiceField.selectionStart, practiceField.selectionEnd] : null
    };
    const sidebarUsesPageScroll = previousSidebar
      && previousSidebar.scrollHeight <= previousSidebar.clientHeight;
    const previousPageScroll = { x: window.scrollX, y: window.scrollY };
    const previousSchedule = root.querySelector(".schedule-layout");
    for (const id of ["emailOriginal", "emailGoal", "emailTone", "emailOutput"]) {
      if ($(id)) emailDraft[id] = $(id).value;
    }
    const previousDm = root.querySelector(".dm-list");
    if ($("classmateSbId")) classmateListDraft = $("classmateSbId").value;
    if (root.querySelector(".request-box")) classmateRequestsOpen = root.querySelector(".request-box").open;
    const previousDmId = previousDm?.parentElement.dataset.chatId;
    const keepDm = previousDmId && state.page === "classmates" && state.classmateChatOpen
      && !state.classmateProfileOpen && previousDmId === state.activeClassmateId;
    const previousDmMessages = keepDm ? previousDm.innerHTML : null;
    const previousDmScroll = previousDm?.scrollTop || 0;
    const previousDmAtBottom = keepDm && previousDm.scrollHeight - previousDm.clientHeight - previousDmScroll < 64;
    const previousDmDraft = $("dmInput")?.value || "";
    if (state.user && previousDmId) state.directMessageDrafts[previousDmId] = previousDmDraft;
    const previousChat = root.querySelector(".study-workspace .chat-area");
    const previousChatKey = previousChat ? $("chatInput")?.dataset.draftKey || "" : "";
    const keepStudyChat = previousChat && state.page === "study" && previousChatKey === studyReplyKey();
    const previousLibrary = keepStudyChat && root.querySelector(".chat-file-library");
    const wasOnboardingOpen = keepStudyChat && previousChat.querySelector(".study-start")?.open;
    const previousMessages = keepStudyChat ? previousChat.querySelector(".messages")?.innerHTML : null;
    const source = window.StudyBridgeStudySource;
    const openStudySources = keepStudyChat && source?.openDisclosures(previousChat) || new Set();
    const previousScrollTop = previousChat?.scrollTop || 0;
    const previousChatInput = $("chatInput");
    const previousChatFocus = previousChatInput && document.activeElement === previousChatInput;
    const previousChatSelection = previousChatInput ? [previousChatInput.selectionStart, previousChatInput.selectionEnd, previousChatInput.selectionDirection] : null;
    const previousChatDraft = previousChatInput?.value || "";
    if (previousChatKey === studyReplyKey()) rememberComposer();
    else if (previousChatKey) studyDrafts.set(previousChatKey, { ...studyDrafts.get(previousChatKey), text: previousChatDraft });
    try {
      root.innerHTML = routeHtml();
    } catch (error) {
      const message = esc(error.message || ui.text("页面渲染时出现问题。"));
      root.innerHTML = state.user
        ? shellHtml(ui.html`
          <section class="page-header">
            <div>
              <span>StudyBridge</span>
              <h1>页面暂时打不开</h1>
              <p>${message}</p>
            </div>
          </section>
        `)
        : ui.html`<main class="auth-shell"><section class="auth-card"><h1>StudyBridge</h1><p class="notice">${message}</p><button onclick="location.reload()">刷新</button></section></main>`;
    }
    const materials = $("courseMaterials");
    if (materials && oldMaterials && materials.dataset.owner === oldMaterials.dataset.owner
      && materials.dataset.course === oldMaterials.dataset.course && materials.dataset.lang === oldMaterials.dataset.lang) {
      for (const id of ["docText", "docTitle", "docFile"]) $(id).replaceWith(oldMaterials.querySelector("#" + id));
      // The material action restores its panel after its confirmation closes.
      if (reopenMaterials && !document.querySelector(".study-course-dialog[open]")) materials.showModal();
    }
    syncCourseUploadControls();
    if (preferencesOpen && previousSidebar?.dataset.sidebarContext === root.querySelector(".sidebar")?.dataset.sidebarContext) {
      const prefs = root.querySelector(".study-preferences");
      if (prefs) prefs.open = true;
    }
    if (keepGrades && root.querySelector("#grade-module")) {
      root.querySelector("#grade-module").replaceWith(previousGrades);
      if (gradeDialogOpen) { gradeDialog.close(); gradeDialog.showModal(); }
    }
    if (state.page === "grades") void window.StudyBridgeGradePlanner.mount(root.querySelector("#grade-module"));
    adminUsage.sync();
    feedbackView.sync();
    if (state.page === "schedule") updateSchedulePreviewCount();
    if (state.page === "schedule" && previousSchedule && root.querySelector(".schedule-layout")) {
      window.scrollTo(previousPageScroll.x, previousPageScroll.y);
    }
    if (state.busy && state.page !== "study") root.insertAdjacentHTML("beforeend", `<div class="busy">Loading...</div>`);
    for (const id of ["emailOriginal", "emailGoal", "emailTone", "emailOutput"]) {
      if ($(id) && emailDraft[id] !== undefined) $(id).value = emailDraft[id];
    }
    usageView.sync();
    storageView?.sync();
    creativeTools.restoreFocus();
    void officeTools.mount(creativeContext());
    window.StudyBridgeOfficeLibrary.mount(creativeContext());
    void window.StudyBridgeCourseNotes.mount(creativeContext());
    if (state.toast && state.user) root.insertAdjacentHTML("beforeend", `<div class="toast">${esc(state.toast)}</div>`);
    mobileNavigation.sync(root, { userId: state.user?.id, mode: state.mode, page: state.page });
    window.StudyBridgeProductHelp.sync({ userId: state.user?.id, active: state.mode === "student" && state.page === "study", lang: ui.getLanguage() });
    const sidebar = root.querySelector(".sidebar");
    const sameSidebar = sidebar && sidebar.dataset.sidebarContext === previousSidebar?.dataset.sidebarContext;
    const samePage = sameSidebar && sidebar.dataset.sidebarPage === previousSidebar.dataset.sidebarPage;
    const mobile = mobileNavigation.snapshot().active;
    if (sameSidebar && (!mobile || samePage)) {
      const intoDirectory = !mobile && sidebar.dataset.studyDirectory === "true" && previousSidebar.dataset.studyDirectory !== "true";
      sidebar.scrollTop = intoDirectory ? state.directoryScroll || 0 : previousSidebarScroll;
    }
    if (samePage) {
      if (sidebarUsesPageScroll) window.scrollTo(previousPageScroll.x, previousPageScroll.y);
      if (mobile) root.querySelector(".workspace").scrollTop = previousMobilePageScroll;
    }
    const adminWorkspace = root.querySelector(".admin-workspace");
    if (samePage && adminWorkspace && previousAdminWorkspace) {
      adminWorkspace.scrollTop = previousAdminScroll;
    }
    dictation.sync();
    const chat = root.querySelector(".study-workspace .chat-area");
    if (chat) {
      const library = root.querySelector(".chat-file-library");
      if (library) {
        if (previousLibrary && previousLibrary.dataset.owner === library.dataset.owner && previousLibrary.dataset.language === library.dataset.language) library.replaceWith(previousLibrary);
        else bindChatFileLibrary(library);
      }
      const onboarding = chat.querySelector(".study-start");
      if (onboarding && previousChatKey === studyReplyKey()) onboarding.open = Boolean(wasOnboardingOpen);
      if (previousChatInput && previousChatKey === studyReplyKey()) {
        const nextInput = $("chatInput");
        for (const attribute of ["placeholder", "aria-label"]) previousChatInput.setAttribute(attribute, nextInput.getAttribute(attribute));
        nextInput.replaceWith(previousChatInput);
        if (previousChatFocus) {
          previousChatInput.focus({ preventScroll: true });
          previousChatInput.setSelectionRange(...previousChatSelection);
        }
      } else $("chatInput").value = studyDrafts.get(studyReplyKey())?.text || "";
      $("chatInput").dataset.draftKey = studyReplyKey();
      const sameChat = previousChatKey === studyReplyKey();
      const keepSourcePosition = sameChat && (openStudySources.size > 0 || source?.isOpen());
      if (sameChat) source?.restoreDisclosures(chat, openStudySources);
      const restoredPractice = sameChat && previousPractice && [...chat.querySelectorAll("form[data-practice-paper]")].find(form =>
        form.dataset.practicePaper === previousPractice.paper)?.querySelectorAll("input,textarea");
      const activeField = restoredPractice && [...restoredPractice].find(field => field.name === previousPractice.name &&
        (field.type !== "radio" || field.value === previousPractice.value) && !field.disabled && !field.readOnly);
      if (activeField) {
        activeField.focus({ preventScroll: true });
        if (previousPractice.selection) activeField.setSelectionRange(...previousPractice.selection);
      }
      const showLatest = !sameChat || !activeField && !keepSourcePosition && previousMessages !== chat.querySelector(".messages")?.innerHTML;
      if (!state.messages.length) chat.scrollTop = 0;
      else {
        chat.scrollTop = showLatest ? chat.scrollHeight : previousScrollTop;
        if (!keepSourcePosition) keepLatestAfterFontLoad(chat);
      }
      if (studyWorkspaceVisible()) studyComposer.resize();
    }
    const dm = root.querySelector(".dm-list");
    if (dm) {
      const sameChat = previousDmId === dm.parentElement.dataset.chatId;
      dm.scrollTop = !sameChat || previousDmMessages !== dm.innerHTML || previousDmAtBottom ? dm.scrollHeight : previousDmScroll;
      keepLatestAfterFontLoad(dm);
      if (sameChat) $("dmInput").value = previousDmDraft;
    }
    syncStudyDaily();
    if (!studyDaily) syncDailyEntries();
    if (state.page !== "study" && state.page !== "schedule") refreshDailyPreview();
    if (studyDailyFocus?.isConnected) studyDailyFocus.focus({ preventScroll: true });
    startClassmatesLive();
    updateClassmateUnreadDots();
    updateClassmateMutationButtons();
    requestAnimationFrame(acknowledgeClassmateRead);
  }

  async function openPushSchedule(url) {
    const userId = state.user?.id;
    const id = url.searchParams.get("scheduleItem");
    await loadScheduleItems(false);
    if (!userId || state.user?.id !== userId) return;
    const item = state.scheduleItems.find((row) => row.id === id);
    if (item) {
      const date = scheduleCalendarView.buildModel({ items: [item] }).rows[0]?.startDay;
      if (date) { state.scheduleMonth = date.slice(0, 7); state.scheduleSelectedDate = date; }
    }
    await loadPage("schedule");
  }
  async function openPushClassmate(url) {
    const userId = state.user?.id;
    const result = await api("/api/classmates");
    if (!userId || state.user?.id !== userId) return;
    const chatId = url.searchParams.get("classmateChat");
    const chat = result.classmates?.find((item) => item.id === chatId);
    state.classmates = result;
    state.activeClassmateId = chat?.id || "";
    state.classmateChatOpen = Boolean(chat); state.classmateProfileOpen = false;
    state.directMessages = []; state.directMessageReadIds = [];
    await loadPage("classmates");
  }
  function openPushLink(url) {
    return url.searchParams.get("page") === "classmates" ? openPushClassmate(url) : openPushSchedule(url);
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (event) => {
    if (!["studybridge-schedule-push", "studybridge-classmate-push"].includes(event.data?.type) || event.data.userId !== state.user?.id) return;
    const url = new URL(event.data.url, location.origin);
    if (url.origin === location.origin && url.pathname === "/app") void openPushLink(url).catch((error) => setToast(error.message));
  });

  async function apiWithTimeout(path, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await api(path, { ...options, signal: controller.signal });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function confirmWorkspaceSession(expectedId) {
    let session;
    try {
      session = await apiWithTimeout("/api/me?view=workspace", { cache: "no-store" });
    } catch (error) {
      if (error.status === 401) throw new Error(ui.text("浏览器未保留登录状态。请在 HTTPS 页面允许本站 Cookie 后重新登录。"));
      throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
    }
    if (!expectedId || session?.user?.id !== expectedId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
    return session.user;
  }

  function loadLoginConfig() {
    return Promise.all([
      apiWithTimeout("/api/auth/google/config").catch(() => ({ enabled: false })),
      apiWithTimeout("/api/auth/config").catch(() => null)
    ]);
  }

  function focusAdminUsersEntry(url) {
    if (isAdmin() && state.page === "admin" && url.searchParams.get("section") === "users") $("adminUsersTitle")?.focus();
  }

  function entryMode(url, preferredMode) {
    if (!canManageInvites()) return "student";
    if (isAdmin() && feedbackView.hasLink()) return "admin";
    const page = url.searchParams.get("page");
    if (page === "admin") return "admin";
    return !STUDENT_PAGES.includes(page) && preferredMode === "admin" ? "admin" : "student";
  }

  async function boot() {
    window.performance.mark("studybridge:boot-start");
    const entryUrl = new URL(location.href);
    const loginConfig = entryUrl.pathname === "/login" ? loadLoginConfig() : null;
    let unauthenticated = false;
    try {
      const data = await apiWithTimeout("/api/me?view=workspace").catch((error) => {
        if (error.status === 401) { unauthenticated = true; return null; }
        throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
      }).finally(() => window.performance.mark("studybridge:session-settled"));
      if (unauthenticated) {
        history.replaceState(null, "", `/login${location.search}${officeTools.sharedLink ? officeTools.shareFragment(officeTools.sharedLink) : ""}`);
        const [google, authConfig] = await (loginConfig || loadLoginConfig());
        state.authConfig = authConfig;
        state.googleEnabled = Boolean(google.enabled);
        const authError = new URL(location.href).searchParams.get("authError");
        if (authError) state.toast = authError;
        else if (!authConfig) state.toast = ui.text("注册配置暂时无法读取，请刷新后重试。");
        const requestedMode = entryUrl.searchParams.get("authMode");
        if (requestedMode === "register" || requestedMode === "reset") state.authMode = requestedMode;
        document.title = ui.text("登录 · StudyBridge");
        render();
        if (requestedMode === "reset") {
          try {
            const email = sessionStorage.getItem("studybridge.reset-email");
            sessionStorage.removeItem("studybridge.reset-email");
            if (email) $("authEmail").value = email;
          } catch { /* Private browsing may disable session storage. */ }
        }
        return;
      }
      if (!data?.user?.id) throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
      document.title = ui.text("学习空间 · StudyBridge");
      state.user = data.user;
      const savedTool = localStorage.getItem("studybridge.tool");
      state.tool = ["notes", "docs", "sheets", "slides", "images", "cheatsheet", "email"].includes(savedTool) ? savedTool : "notes";
      state.mode = entryMode(entryUrl, localStorage.getItem("studybridge.mode"));
      void reportUserActivity();
      const urlPage = entryUrl.searchParams.get("page");
      const billingResult = new URL(location.href).searchParams.get("billing");
      const mailboxResult = new URL(location.href).searchParams.get("mailbox");
      if (mailboxResult) mailboxView.setBanner(({ connected: ui.text("邮箱已绑定。可在设置中单独开启自动 AI 分析。"), denied: ui.text("此次邮箱授权未完成，你仍可以粘贴邮件生成回复。"), failed: ui.text("邮箱绑定未成功，请在设置中重试。") })[mailboxResult] || ui.text("请在设置中查看邮箱连接状态。"), { showInbox: mailboxResult === "connected" });
      const savedPage = localStorage.getItem("studybridge.page");
      const officeShare = officeTools.takeSharedLink();
      const savedView = history.state?.sbMobile;
      const plainMobile = entryUrl.pathname === "/app" && state.mode === "student"
        && window.matchMedia?.("(max-width: 900px)")?.matches && !urlPage && !officeShare
        && !["billing", "mailbox", "wechatSettings", "scheduleItem", "classmateChat"].some(key => entryUrl.searchParams.has(key));
      const resume = plainMobile && savedView?.userId === state.user.id && savedView.view === "page"
        && STUDENT_PAGES.includes(savedView.page) && savedView.page !== "menu" ? savedView.page : null;
      const entryMenu = Boolean(plainMobile && !resume);
      const destination = entryMenu ? "menu" : urlPage || resume || savedPage || "study";
      const initialPage = loadPage(destination, { officeShare, entryMenu });
      window.performance.mark("studybridge:workspace-mounted");
      await initialPage;
      focusAdminUsersEntry(entryUrl);
      window.performance.mark("studybridge:initial-page-settled");
      if (entryUrl.searchParams.has("scheduleItem") || entryUrl.searchParams.has("classmateChat")) await openPushLink(entryUrl);
      const wechatResult = entryUrl.searchParams.get("wechatSettings");
      if (["link", "bound", "verified", "error"].includes(wechatResult)) {
        appearanceController.open();
        document.querySelector('[data-settings-section="security"]')?.click();
        const result = document.querySelector(".settings-wechat-feedback");
        if (result && wechatResult !== "link") result.textContent = ui.text(wechatResult === "error" ? entryUrl.searchParams.get("authError") || "微信授权未完成，请重试。" :
          wechatResult === "bound" ? "微信已绑定。" : "微信验证成功。");
        const clean = new URL(location.href);
        clean.searchParams.delete("wechatSettings");
        clean.searchParams.delete("authError");
        history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
      }
      if (["return", "cancelled"].includes(billingResult)) {
        appearanceController.open();
        const settings = document.querySelector(".settings-dialog[open]");
        settings?.querySelector('[data-settings-section="billing"]')?.click();
        const details = settings?.querySelector(".billing-details");
        if (details) details.open = true;
        const clean = new URL(location.href); clean.searchParams.delete("billing"); history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
      }
    } catch (error) {
      root.innerHTML = ui.html`<main class="auth-shell"><section class="auth-card"><h1>StudyBridge</h1><p class="notice">${esc(error.message)}</p><button onclick="location.reload()">刷新</button></section></main>`;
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
        if (!isGeneralChat()) await selectConversation(chatSpaces.general.id, "default");
        root.querySelector(".study-directory-back")?.focus({ preventScroll: true });
        return;
      }
    }
    const entered = mobileNavigation.enter(page);
    if (entered === null) return;
    if (entered) {
      if (page === "study" && !isGeneralChat()) await selectConversation(chatSpaces.general.id, "default");
      if (page === "schedule" && state.dailyView === "today") {
        state.dailyView = "calendar";
        render();
      }
      return;
    }
    if (page === state.page && state.busy) return;
    await loadPage(page);
  }

  document.addEventListener("click", async (event) => {
    const upcoming = $("studyUpcoming");
    if (upcoming?.open && !upcoming.contains(event.target)) upcoming.open = false;

    const citation = event.target.closest("a[data-study-source]");
    if (citation) {
      event.preventDefault();
      const job = citation.closest(".study-workspace .message.ai[data-study-job]")?.dataset.studyJob;
      const href = citation.getAttribute("href");
      const expected = `/api/courses/${encodeURIComponent(state.activeCourseId)}/study-source/${job}?`;
      if (state.user && state.page === "study" && job && href?.startsWith(expected))
        window.StudyBridgeStudySource?.open({ href, trigger: citation, api,
          currentKey: () => state.user && state.page === "study" ? studyReplyKey() : null });
      return;
    }
    const pageTarget = event.target.closest("[data-page]");
    if (pageTarget) {
      event.preventDefault();
      await selectSidebarPage(pageTarget.dataset.page);
      return;
    }
    const copyTarget = event.target.closest("[data-copy]");
    if (copyTarget) {
      event.preventDefault();
      try {
        await window.StudyBridgeClipboard.copyText(copyTarget.dataset.copy || "");
        setToast(ui.text("邀请码已复制。"));
      } catch (error) {
        setToast(error.message || ui.text("复制失败，请直接选中邀请码手动复制。"));
      }
      root.querySelector(".toast")?.remove();
      root.insertAdjacentHTML("beforeend", `<div class="toast" role="status" aria-live="polite">${esc(state.toast)}</div>`);
      return;
    }
    const actionTarget = event.target.closest("[data-action]");
    if (actionTarget) {
      event.preventDefault();
      await handleAction(actionTarget);
    }
  });

  document.addEventListener("input", (event) => mailboxView.input(event));
  document.addEventListener("change", (event) => mailboxView.input(event));
  setInterval(() => {
    if (!state.user || state.page !== "email" || state.busy || emailDraft.generating || document.hidden || document.querySelector(".settings-dialog[open]") || document.activeElement?.closest(".mailbox-review, .mailbox-reply")) return;
    void mailboxView.poll().catch(() => {});
  }, 15000);

  document.addEventListener("input", (event) => {
    if (event.target.id === "authEmail") {
      state.toast = "";
      if ($("authEmailCode")) $("authEmailCode").value = "";
      authMessage("");
      updateEmailCooldown();
    }
  });

  document.addEventListener("toggle", (event) => {
    if (event.target.isConnected && event.target.classList?.contains("community-notifications")) state.communityNoticesOpen = event.target.open;
  }, true);

  document.addEventListener("change", (event) => {
    if (event.target.id === "studyUpcomingType") {
      const selected = event.target.value;
      try { localStorage.setItem(upcomingKey(), selected); } catch { /* Still filter this view. */ }
      $("studyUpcoming").outerHTML = upcomingBanner(selected);
      $("studyUpcomingType")?.focus({ preventScroll: true });
      return;
    }
    if (event.target === $("docFile")) {
      const files = Array.from(event.target.files);
      event.target.value = "";
      void uploadCourseFiles(files);
      return;
    }
    if (event.target.matches?.("[data-release-acceptance]")) {
      void saveReleaseAcceptance(event.target);
      return;
    }
    if (event.target.matches?.("[data-course-history]")) {
      const picker = event.target;
      const conversationId = picker.value;
      picker.value = "";
      if (conversationId && picker.dataset.courseHistory === state.activeCourseId) {
        void selectConversation(state.activeCourseId, conversationId);
      }
      return;
    }
    if (event.target.matches?.("[data-user-level]")) {
      event.target.closest("[data-membership-user-row]").querySelector('[data-action="set-user-membership"]').disabled =
        event.target.value === event.target.dataset.current;
      return;
    }
    if (event.target?.id === "profileSchool") {
      const options = $("campusOptions");
      if (options) options.innerHTML = /^(?:university of toronto|toronto university|uoft|u of t|多伦多大学)$/i.test(event.target.value.trim()) ? '<option value="St. George"></option><option value="Mississauga"></option><option value="Scarborough"></option>' : "";
      if (event.target.value.trim() !== (profile().school || "")) {
        if ($("profileCampus")) $("profileCampus").value = "";
        if ($("profileFaculty")) $("profileFaculty").value = "";
      }
    }
    if (event.target.dataset?.communityEditChannel) {
      const draft = communityEditor.snapshot(), type = event.target.dataset.communityEditChannel;
      if (draft && !draft.saving) { communityEditor.set("channels", event.target.checked ? [...new Set([...draft.channels, type])] : draft.channels.filter((entry) => entry !== type)); render(); }
      return;
    }
    if (event.target.hasAttribute?.("data-community-edit-anonymous")) { communityEditor.set("anonymous", event.target.checked); return; }
    if (event.target?.id === "dmFiles") {
      try { dmAttachments.add(event.target.files); } catch (error) { setToast(error.message); }
      event.target.value = "";
      render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (event.target?.id === "scheduleAudioFile") { void transcribeScheduleVoice(event.target.files?.[0]); event.target.value = ""; return; }
    if (event.target?.id === "scheduleMonthPicker") {
      if (scheduleImport.validDate(`${event.target.value}-01`)) { state.scheduleMonth = event.target.value; state.scheduleSelectedDate = `${event.target.value}-01`; render(); $("scheduleMonthPicker")?.focus({ preventScroll: true }); }
      return;
    }
    if (event.target.dataset?.calendarMatch) { state.scheduleCalendarMatch[event.target.dataset.calendarMatch] = event.target.value; return; }
    if (event.target.dataset?.calendarField) { state.scheduleCalendarDraft[event.target.dataset.calendarField] = event.target.value; applyScheduleCalendarDraft(); return; }
    if (event.target.dataset?.weekday) {
      const draft = state.scheduleDrafts[Number(event.target.closest("[data-draft]")?.dataset.draft)];
      if (draft?.weekly) { const day = Number(event.target.dataset.weekday); draft.weekly.weekdays = event.target.checked ? [...new Set([...draft.weekly.weekdays, day])] : draft.weekly.weekdays.filter((value) => value !== day); }
      refreshScheduleDuplicateReview(); updateSchedulePreviewCount();
      return;
    }
    if (event.target.dataset?.weeklyField || event.target.dataset?.draftField) {
      if (event.target.dataset?.draftField !== "selected") {
        refreshScheduleDuplicateReview();
      }
      updateSchedulePreviewCount(); return;
    }
    if (event.target.dataset?.communityDestination) { const type = event.target.dataset.communityDestination; state.communityDraft.channels = event.target.checked ? [...new Set([...state.communityDraft.channels, type])] : state.communityDraft.channels.filter((entry) => entry !== type); const postButton = root.querySelector('[data-action="community-post"]'); if (postButton) postButton.disabled = state.communityPosting || !state.communityDraft.channels.length; return; }
    if (event.target.dataset?.communityReplyAnon) { const postId = event.target.dataset.communityReplyAnon; communityReplies.thread(postId).anonymous = event.target.checked; updateCommunityThread(postId); return; }
    if (event.target?.id === "postAnon") { state.communityDraft.anonymous = event.target.checked; return; }
    if (["englishTerms", "englishAnswers", "chineseExplanations"].includes(event.target?.id)) { scheduleLearningStyleSave(); return; }
    if (event.target?.id === "scheduleFile") {
      const file = event.target.files?.[0];
      if (!file) return;
      state.scheduleUploadFile = file;
      state.scheduleImportStatus = "";
      $("scheduleFileName").textContent = file.name;
      root.querySelector('[data-action="remove-schedule-file"]').hidden = false;
      root.querySelector("#scheduleImportPanel .schedule-import-status")?.remove();
      return;
    }
    if (event.target?.id === "studyThinkingEffort" && state.user) {
      const effort = event.target.value;
      if (!Object.hasOwn(studyThinking.levels, effort) || (studyThinking.levels[effort].plusOnly && !canUseAdvancedThinking())) {
        event.target.value = studyThinkingEffort();
        return;
      }
      const key = studyThinkingStorageKey();
      studyThinkingByAccount.set(key, effort);
      try { localStorage.setItem(key, effort); } catch { /* Keep the selection for this session. */ }
      return;
    }
    if (event.target?.id === "studyMode") {
      const mode = event.target.value;
      if (!studyModes.getMode(mode)) return;
      state.studyMode = mode;
      try { localStorage.setItem(studyModeStorageKey(), mode); } catch { /* Keep the selection for this session. */ }
      root.querySelector(".quick-prompts").innerHTML = quickPromptsHtml();
      return;
    }
    if (event.target?.id === "chatFile") {
      try {
        if (addChatFiles(event.target.files)) render();
      } catch (error) {
        setToast(error.message || ui.text("文件读取失败。"));
        render();
      } finally {
        event.target.value = "";
      }
    }
  });

  document.addEventListener("input", (event) => {
    if (event.target.matches?.("[data-review-select-all]")) { selectScheduleDrafts(event.target.checked); return; }
    if (event.target.dataset?.communityEditField) { communityEditor.set(event.target.dataset.communityEditField, event.target.value); return; }
    if (event.target.dataset?.communityEditValue) {
      const draft = communityEditor.snapshot();
      if (draft) communityEditor.set("values", { ...draft.values, [event.target.dataset.communityEditValue]: event.target.value });
      return;
    }
    if (event.target?.id === "scheduleQuickText") { state.scheduleQuickText = event.target.value; return; }
    if (event.target.dataset?.calendarMatch) { state.scheduleCalendarMatch[event.target.dataset.calendarMatch] = event.target.value; return; }
    if (event.target.dataset?.calendarField) { state.scheduleCalendarDraft[event.target.dataset.calendarField] = event.target.value; return; }
    if (event.target.dataset?.weeklyField) { const section = event.target.closest("[data-draft]"); const draft = state.scheduleDrafts[Number(section?.dataset.draft)]; if (draft?.weekly) { draft.weekly[event.target.dataset.weeklyField] = event.target.value; refreshScheduleDraftSummary(section, draft); } return; }
    if (event.target.dataset?.communityReply) { communityReplies.thread(event.target.dataset.communityReply).draft = event.target.value; return; }
    if (event.target?.id === "communitySearchInput") { state.communitySearchDraft = event.target.value; return; }
    if (event.target?.id === "postTopic") { state.communityDraft.topic = event.target.value; return; }
    if (event.target?.id === "postContent") { state.communityDraft.content = event.target.value; return; }
    if (event.target?.id === "customInstruction") { scheduleLearningStyleSave(); return; }
    const manualField = event.target.dataset?.manualField;
    if (manualField) { state.scheduleManualDraft[manualField] = event.target.value; return; }
    const field = event.target.dataset?.draftField;
    if (!field) return;
    const item = state.scheduleDrafts[Number(event.target.closest("[data-draft]")?.dataset.draft)];
    if (item) { state.scheduleReviewError = ""; if (field === "selected") item.selectionTouched = true; if (["date", "time"].includes(field)) Object.assign(item, scheduleImport.withDatePart(item, field, event.target.value)); else item[field] = field === "selected" ? event.target.checked : event.target.value; refreshScheduleDraftSummary(event.target.closest("[data-draft]"), item); }
  });

  const composingChatInputs = new WeakSet();
  document.addEventListener("compositionstart", (event) => {
    if (event.target?.id === "chatInput") composingChatInputs.add(event.target);
  });
  document.addEventListener("compositionend", (event) => {
    composingChatInputs.delete(event.target);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      const daily = currentStudyDaily();
      if (daily?.panel.contains(event.target)) {
        event.preventDefault();
        handleStudyDaily(daily.timeline ? "daily-study-side" : "daily-study-close");
        return;
      }
      const upcoming = event.target.closest?.("#studyUpcoming[open]");
      if (upcoming) {
        event.preventDefault();
        upcoming.open = false;
        upcoming.querySelector("summary").focus({ preventScroll: true });
        return;
      }
    }
    if (!state.user && state.authMode === "reset" && event.key === "Enter" && !event.isComposing
      && event.target?.matches?.(".auth-card input")) {
      event.preventDefault();
      root.querySelector('[data-action="confirm-password-reset"]')?.click();
      return;
    }
    if (event.target?.id === "chatInput" && event.key === "Enter") {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingChatInputs.has(event.target)) return;
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat || !state.user || state.page !== "study" || studySendBlocked() || activeStudyReply() || activeStudyTask()) return;
      if (dictation.active || (!event.target.value.trim() && !state.uploadFiles.length && !draftReferences().length)) return;
      root.querySelector('[data-action="send-chat"]')?.click();
      return;
    }
    if (event.target?.id === "communitySearchInput" && event.key === "Enter") { event.preventDefault(); root.querySelector('[data-action="community-search"]')?.click(); return; }
    if (event.target?.id === "communityChannelValue" && event.key === "Enter") {
      event.preventDefault();
      root.querySelector('[data-action="community-select"]')?.click();
    }
  });

  document.addEventListener("toggle", (event) => {
    const daily = event.target.dataset?.dailyState;
    if (daily && event.target.isConnected) {
      const options = currentStudyDaily()?.options || scheduleDailyOptions;
      options[daily === "completed" ? "completedOpen" : "pastOpen"] = event.target.open;
    }
    if (event.target?.id === "scheduleCalendarDetails" && event.target.isConnected) state.scheduleCalendarOpen = event.target.open;
    if (event.target?.id === "scheduleCalendarEditor" && event.target.isConnected) state.scheduleCalendarEditing = event.target.open;
    if (event.target.matches?.("[data-review-editor]") && event.target.isConnected) {
      const draft = state.scheduleDrafts[Number(event.target.dataset.reviewEditor)];
      if (draft) scheduleDraftDisclosure.set(draft, event.target.open);
    }
    if (event.target?.id === "scheduleManual") { state.scheduleManualOpen = event.target.open; if (!event.target.open && event.target.isConnected) cancelScheduleVoice(); }
    if (event.target?.id === "scheduleImportPanel") state.scheduleImportOpen = event.target.open;
  }, true);

  function applyMembership(tier) {
    if (!state.user || !["standard", "plus", "pro"].includes(tier)) return;
    if (state.user.membershipTier !== tier) {
      state.user = { ...state.user, membershipTier: tier };
      membershipGeneration++;
      const select = $("studyThinkingEffort");
      if (select) {
        const advancedThinking = canUseAdvancedThinking();
        for (const option of select.options) option.disabled = Boolean(studyThinking.levels[option.value]?.plusOnly && !advancedThinking);
        select.value = studyThinkingEffort();
      }
    }
    root.querySelectorAll("[data-current-membership]").forEach((badge) => { badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier); });
    appearanceController.refreshMembership(tier);
  }

  function updateAdminMembershipLabels() {
    const users = state.admin?.users || [], byId = new Map(users.map(user => [user.id, user]));
    const count = root.querySelector("[data-membership-count]");
    if (count) count.textContent = adminMembershipCount(users);
    root.querySelectorAll("[data-membership-user-row]").forEach((row) => {
      const user = byId.get(row.dataset.membershipUserRow); if (!user) return;
      const tier = user.membershipTier, badge = row.querySelector(".membership-badge"), button = row.querySelector('[data-action="set-user-membership"]');
      badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier);
      row.querySelector("[data-account-role]").textContent = adminRoleLabel(user.role);
      if (!button) return;
      const select = row.querySelector("[data-user-level]"), current = managedLevel(user);
      if (select.dataset.current !== current) {
        select.dataset.current = current;
        select.value = current;
      }
      select.disabled = adminMembershipPending.has(user.id);
      button.disabled = select.disabled || select.value === current;
    });
  }

  function mergeAdminMembership(overview) {
    const fresh = new Map(overview.users.map(user => [user.id, user]));
    for (const user of state.admin?.users || []) {
      const value = fresh.get(user.id); if (!value) continue;
      user.lastSeenAt = value.lastSeenAt; user.membershipTier = value.membershipTier; user.role = value.role;
    }
    state.admin.membershipCsrfToken = overview.membershipCsrfToken;
    updateAdminActivityLabels(); updateAdminMembershipLabels();
  }

  async function reportUserActivity() {
    const userId = state.user?.id;
    if (!userId) return;
    if (activityReport.userId !== userId) activityReport = { userId, time: 0, pending: false };
    const report = activityReport;
    if (report.pending || !userActivity.shouldReport({ visible: !document.hidden, lastInteractionAt, lastReportedAt: report.time })) return;
    report.pending = true;
    report.time = Date.now();
    try {
      const generation = membershipGeneration;
      const result = await api("/api/me/activity", { method: "POST",
        headers: { "x-studybridge-context": state.mode === "admin" ? "admin" : "student" } });
      if (state.user?.id === userId && result.userId === userId && generation === membershipGeneration) {
        applyMembership(result.membershipTier);
        if (result.role && result.role !== state.user.role) {
          state.user = { ...state.user, role: result.role };
          if (state.mode === "admin" && !canManageInvites()) { state.mode = "student"; state.page = "study"; }
          render();
        }
      }
      report.time = Date.now();
    } catch { /* Presence failures must not interrupt studying. */ }
    finally { report.pending = false; }
  }

  function updateAdminActivityLabels() {
    const users = new Map((state.admin?.users || []).map((user) => [user.id, user]));
    root.querySelectorAll("[data-last-seen-user]").forEach((element) => {
      const value = users.get(element.dataset.lastSeenUser)?.lastSeenAt;
      element.textContent = userActivity.relativeTime(value);
      if (value) {
        element.dateTime = value;
        element.title = new Date(value).toLocaleString();
      }
    });
  }

  for (const event of ["pointerdown", "keydown", "scroll"]) {
    document.addEventListener(event, () => { lastInteractionAt = Date.now(); void reportUserActivity(); }, { passive: true, capture: true });
  }
  setInterval(() => void reportUserActivity(), 15000);
  document.addEventListener("visibilitychange", syncVisibleReleaseQueue);
  window.addEventListener("focus", syncVisibleReleaseQueue);
  setInterval(syncVisibleReleaseQueue, 30000);

  let adminActivityRefreshing = false;
  setInterval(async () => {
    if (document.hidden || !isAdmin() || state.page !== "admin" || adminActivityRefreshing) return;
    const userId = state.user.id;
    adminActivityRefreshing = true;
    try {
      const overview = await api("/api/admin/overview");
      if (state.user?.id === userId && state.page === "admin") {
        mergeAdminMembership(overview);
      }
    } catch { /* Retain the last successful status during connection failures. */ }
    finally { adminActivityRefreshing = false; }
  }, 60000);

  document.addEventListener("visibilitychange", async () => {
    const checklist = root.querySelector("#dailyChecklist");
    if (document.hidden || !state.user || state.busy) return;
    if (!checklist) { refreshDailyPreview(); return; }
    const generation = pageLoadGeneration, userId = state.user.id, study = currentStudyDaily();
    const isCurrent = () => generation === pageLoadGeneration && state.user?.id === userId && !dailyWrites.has(userId)
      && (study ? currentStudyDaily() === study : state.page === "schedule" && state.dailyView === "today");
    if (!isCurrent()) return;
    try {
      await loadScheduleItems(!study, false, isCurrent);
      if (isCurrent() && checklist === $("dailyChecklist") && !checklist.querySelector(".daily-add details[open], .daily-item-actions[open], input:focus, select:focus")) {
        if (study) updateStudySchedule(); else render();
      }
    } catch { /* Keep visible data; explicit refresh reports errors. */ }
  });
  setInterval(() => {
    const checklist = root.querySelector("#dailyChecklist");
    if (checklist && !state.busy && !checklist.querySelector("details[open], :focus-within")) {
      const { today } = dailyChecklist.model([]);
      if (checklist.dataset.day !== today) {
        if (currentStudyDaily()) showStudyDaily(); else render();
      }
    }
    updateAdminActivityLabels();
    if (state.page === "schedule" && $("scheduleCalendarView")) {
      const model = scheduleMonthModel();
      const signature = scheduleClockSignature(model);
      if (signature !== state.scheduleClockSignature) {
        state.scheduleClockSignature = signature;
        const parts = scheduleCalendarView.renderParts(model, { agendaView: state.scheduleAgendaView, agendaTypes: state.scheduleAgendaTypes, countdown: dueText });
        $("scheduleCalendarView").innerHTML = parts.calendar;
        if ($("scheduleAgendaView")) $("scheduleAgendaView").innerHTML = parts.agenda;
      }
    }
    const firstTimer = root.querySelector(".study-upcoming-summary [data-countdown]");
    if (firstTimer && new Date(firstTimer.dataset.countdown).getTime() <= Date.now()) {
      $("studyUpcoming").outerHTML = upcomingBanner();
    }
    root.querySelectorAll("[data-countdown]").forEach((element) => {
      element.textContent = dueText(element.dataset.countdown);
    });
  }, 15000);

  document.addEventListener("submit", async (event) => {
    if (!event.target.matches(".dm-compose")) return;
    event.preventDefault();
    await handleAction(event.target.querySelector("button[type='submit']"));
  });

  document.addEventListener("visibilitychange", () => {
    classmateNotifications.reconcileToast();
    if (!document.hidden) {
      void classmateNotifications.refresh();
      lastInteractionAt = Date.now();
      void reportUserActivity();
      void syncClassmatesLive();
    }
  });
  window.addEventListener("online", () => { void classmateNotifications.refresh(); void syncClassmatesLive(); });
  window.addEventListener("pagehide", () => { classmateNotifications.stop(); stopClassmatesLive(); cancelScheduleVoice(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancelScheduleVoice(); });
  window.addEventListener("pageshow", startClassmatesLive);

  document.addEventListener("paste", (event) => {
    if (state.user && state.page === "classmates" && event.target?.id === "dmInput") {
      const files = window.StudyBridgeChatAttachments.clipboardImages(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      try { dmAttachments.add(files); } catch (error) { setToast(error.message); }
      render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (!state.user || state.page !== "study" || event.target?.id !== "chatInput") return;
    const files = window.StudyBridgeChatAttachments.clipboardImages(event.clipboardData);
    if (!files.length) return; // Let the browser paste ordinary text normally.
    event.preventDefault();
    const input = event.target;
    let start = input.selectionStart, end = input.selectionEnd;
    try {
      addChatFiles(files);
      const text = event.clipboardData.getData("text/plain");
      if (text) input.setRangeText(text, start, end, "end");
      start = input.selectionStart;
      end = input.selectionEnd;
    } catch (error) {
      setToast(error.message || ui.text("截图读取失败，请重试或选择图片文件。"));
    }
    render();
    const restored = $("chatInput");
    restored?.focus();
    restored?.setSelectionRange(start, end);
  });

  function skipMaterialDrag(event) {
    const dialog = $("courseMaterials");
    if (!dialog?.open) return false;
    if (!hasDataTransferFiles(event.dataTransfer)) return true;
    // A native modal also receives events from its backdrop.
    if (event.target !== dialog && dialog.contains(event.target)) return false;
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && event.clientX >= bounds.left && event.clientX < bounds.right &&
        event.clientY >= bounds.top && event.clientY < bounds.bottom) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
    dialog.classList.remove("drop-ready");
    return true;
  }

  document.addEventListener("dragover", (event) => {
    if (state.user && state.page === "classmates" && state.classmateChatOpen && hasDataTransferFiles(event.dataTransfer)) {
      const zone = root.querySelector("[data-dm-dropzone]");
      if (zone) { event.preventDefault(); zone.classList.add("drop-ready"); }
      return;
    }
    if (!state.user || state.page !== "study" || skipMaterialDrag(event)) return;
    const zone = event.target.closest("[data-chat-dropzone], [data-doc-dropzone]") || $("chatInput")?.closest("[data-chat-dropzone]");
    if (!zone) return;
    event.preventDefault();
    zone.classList.add("drop-ready");
  });

  document.addEventListener("dragleave", (event) => {
    event.target.closest?.("[data-dm-dropzone]")?.classList.remove("drop-ready");
    event.target.closest?.("[data-chat-dropzone], [data-doc-dropzone]")?.classList.remove("drop-ready");
  });

  document.addEventListener("drop", async (event) => {
    if (state.user && state.page === "classmates" && state.classmateChatOpen && root.querySelector("[data-dm-dropzone]")) {
      if (!hasDataTransferFiles(event.dataTransfer)) return;
      event.preventDefault();
      root.querySelector("[data-dm-dropzone]").classList.remove("drop-ready");
      try { dmAttachments.add(filesFromDataTransfer(event.dataTransfer)); } catch (error) { setToast(error.message); }
      render();
      $("dmInput")?.focus({ preventScroll: true });
      return;
    }
    if (!state.user || state.page !== "study" || skipMaterialDrag(event)) return;
    const docZone = event.target.closest("[data-doc-dropzone]");
    const chatZone = event.target.closest("[data-chat-dropzone]") || $("chatInput")?.closest("[data-chat-dropzone]");
    const zone = docZone || chatZone;
    if (!zone) return;
    event.preventDefault();
    document.querySelectorAll("[data-chat-dropzone], [data-doc-dropzone]").forEach((item) => item.classList.remove("drop-ready"));
    const droppedFiles = filesFromDataTransfer(event.dataTransfer);
    if (!droppedFiles.length) {
      setToast(ui.text("没有读取到文件。请从桌面、文件夹或 Chrome 下载列表直接拖到这里。"));
      render();
      return;
    }
    if (docZone) {
      await uploadCourseFiles(droppedFiles);
      return;
    }
    try {
      if (addChatFiles(droppedFiles)) render();
    } catch (error) {
      setToast(error.message || ui.text("文件上传失败。"));
      render();
    }
  });

  ui.subscribe(() => {
    if (root.querySelector(".app-startup")) return;
    showClassmateMessageToast(classmateNotifications.currentToast());
    const fields = Array.from(root.querySelectorAll("input, textarea, select")).filter((field) => field.id && !field.matches("[data-interface-language]"))
      .map((field) => ({ id: field.id, value: field.value, checked: field.checked, files: field.files, start: field.selectionStart, end: field.selectionEnd }));
    const activeId = document.activeElement?.id;
    render();
    for (const field of fields) {
      const target = $(field.id);
      if (!target) continue;
      if (target.type === "file") { if (field.files?.length) target.files = field.files; continue; }
      target.value = field.value; target.checked = field.checked;
      if (field.id === activeId) {
        target.focus({ preventScroll: true });
        if (["textarea", "input"].includes(target.tagName.toLowerCase()) && typeof field.start === "number") target.setSelectionRange(field.start, field.end);
      }
    }
    document.title = ui.text(state.user ? "学习空间 · StudyBridge" : "登录 · StudyBridge");
    updateEmailCooldown();
  });
  document.addEventListener("load", (event) => {
    if (event.target.matches?.("[data-profile-avatar]")) event.target.setAttribute("data-profile-avatar-loaded", "");
  }, true);

  boot();
})();
