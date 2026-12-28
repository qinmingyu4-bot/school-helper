const http = require("http");
const trace = require("./lib/request-trace");
const fsSync = require("fs");
const path = require("path");
const { createProductionEntry } = require("./lib/production-entry");
const { hashToken, normalizeEmail, parseCookies } = require("./lib/security");
const { embeddedImage } = require("./lib/profile-media");
const { emailPolicy, createEmailVerification } = require("./lib/email-verification");
const { StudyBridgeDatabase } = require("./lib/database");
const { createPushService } = require("./lib/push-service");
const { createMailboxService } = require("./lib/mailbox-service");
const { createStorageQuota, bytes: storedBytes } = require("./lib/storage-quota");
const { createAiUsage } = require("./lib/ai-usage");
const { createFeedback } = require("./lib/feedback");
const { createAiCosts } = require("./lib/ai-costs");
const { createUsageAnalytics } = require("./lib/usage-analytics");
const { createGradePlanner } = require("./lib/grade-planner-service");
const { createBillingService } = require("./lib/billing-service");
const { createAlipayService } = require("./lib/alipay-service");
const studyModes = require("./shared/study").studyModes;
const learningStyle = require("./shared/study").learningStyle;
const chatSpaces = require("./shared/study").chatSpaces;
const { createStudyIndex } = require("./lib/study-index");
const { createStudyJobs } = require("./lib/study-jobs");
const { createLearningLoop } = require("./lib/learning-loop");
const { SOL_MODEL, upgradeSolModel } = require("./lib/ai-models");
const { createCalendarService } = require("./lib/academic-calendar");
const { createCreativeService } = require("./lib/creative-service");
const { courseContext } = require("./lib/creative-context");
const { createOfficeService } = require("./lib/office-service");
const { createStudyChatSummary } = require("./lib/study-chat-summary");

async function getChatCourse(userId, courseId) {
  // A virtual, account-scoped space reuses durable chat storage without creating a course.
  return courseId === chatSpaces.general.id ? { ...chatSpaces.general, userId } : db.getCourse(userId, courseId);
}
let nodemailer = null;
try {
  nodemailer = require("nodemailer");
} catch {
  nodemailer = null;
}

let pdfParse = null;
try {
  pdfParse = require("pdf-parse");
} catch {
  pdfParse = null;
}

let AdmZip = null;
try {
  AdmZip = require("adm-zip");
} catch {
  AdmZip = null;
}

function loadEnvFile(filePath = path.join(__dirname, ".env")) {
  if (!fsSync.existsSync(filePath)) return;
  const { fileEnvironment } = require("./lib/file-environment");
  const settings = fileEnvironment(fsSync.readFileSync(filePath, "utf8"), process.env);
  for (const [key, value] of Object.entries(settings)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const privateBeta = process.env.STUDYBRIDGE_PRIVATE_BETA === "true";
const hostedBeta = privateBeta && Boolean(process.env.BETA_ROLE_ORIGIN);
if (!privateBeta) {
  loadEnvFile();
}

const productionEntry = createProductionEntry({
  environment: process.env.NODE_ENV,
  privateBeta,
  baseUrl: process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL
});
const releaseInventory = require("./lib/release-queue");
const inspectReleaseQueue = releaseInventory.createReleaseQueue({
  beta: privateBeta,
  betaCatalogPath: process.env.BETA_RELEASE_CATALOG_FILE || undefined
});
const db = new StudyBridgeDatabase();
const drain = require("./lib/service-drain").createServiceDrain();
const publicDir = path.join(__dirname, "public");
const port = Number(process.env.PORT || 3000);
const serverStartedAt = new Date().toISOString();
const verificationPolicy = emailPolicy();
const requireEmailVerification = verificationPolicy.required;
const allowEmailCodeFallback = verificationPolicy.fallbackAllowed;
const { createBetaSignInCodes, tokenPattern } = require("./lib/beta-sign-in");
const betaSignInCodes = createBetaSignInCodes();
const betaOrigin = process.env.NODE_ENV === "test" && process.env.BETA_PREVIEW_ORIGIN
  ? new URL(process.env.BETA_PREVIEW_ORIGIN).origin : "https://beta.studybridge.ink";
const classmateStreams = new Map();
const { createAuthApi, createEndSession } = require("./lib/auth-api");
const endSession = createEndSession({ db, classmateStreams });
const maxJsonBytes = 32 * 1024 * 1024;
const maxPdfBytes = 8 * 1024 * 1024;
const maxOfficeBytes = 12 * 1024 * 1024;
const legacyOpenAiModel = String(process.env.OPENAI_MODEL || "").trim();
const simpleAiModel = upgradeSolModel(
  String(process.env.OPENAI_SIMPLE_MODEL || process.env.STUDYBRIDGE_SIMPLE_MODEL || "").trim() ||
  legacyOpenAiModel ||
  "gpt-6-luna"
);
const complexAiModel = upgradeSolModel(
  String(process.env.OPENAI_COMPLEX_MODEL || process.env.STUDYBRIDGE_COMPLEX_MODEL || "").trim() ||
  SOL_MODEL
);
const grades = createGradePlanner({ db, apiKey: process.env.OPENAI_API_KEY, model: complexAiModel, screenshotModel: simpleAiModel, syllabusModel: simpleAiModel, request: (...args) => aiUsage.fetch(...args) });
const webSearchEnabled = process.env.OPENAI_WEB_SEARCH !== "false";
const googleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || "").trim();
const billing = createBillingService({ db });
const alipay = createAlipayService({ db });
const listUserScheduleItems = db.listScheduleContext.bind(db);
function packageVersion() {
  try {
    const raw = fsSync.readFileSync(path.join(__dirname, "package.json"), "utf8").replace(/^\uFEFF/, "");
    const pkg = JSON.parse(raw);
    return String(pkg.version || "unknown");
  } catch {
    return "unknown";
  }
}

function fileIsoTime(filePath) {
  try {
    return fsSync.statSync(filePath).mtime.toISOString();
  } catch {
    return "";
  }
}
const {
  sendError, sendRedirect, sendJson, readJson
} = require("./lib/http/responses").createResponses({
  maxJsonBytes
});
const {
  sendEmail
} = require("./lib/integrations/email").createEmail({
  privateBeta, nodemailer
});
const {
  withEffectiveRole, appBaseUrl, adminEmails, canUseAdvancedStudyThinking, googleAuthEnabled,
  googleRedirectUri, validateInviteForRegistration, signupRole, normalizeInviteCode, ownUserView,
  accountSecurity, newPasswordError, accountPasswordAttempts, cleanProfile, isValidSbId,
  emailDeliveryConfigured, feedbackRecipient, feedbackOrigin, normalizeSbId
} = require("./lib/services/account").createAccount({
  hostedBeta, db, port, googleClientId, googleClientSecret, nodemailer
});
const {
  betaAccountAccess, lookupBetaAccess, betaAiUser, openMainBetaSession, syncBetaAccount,
  studyJobThinkingEffort, refreshBetaAccounts
} = require("./lib/services/beta-access").createBetaAccess({
  privateBeta, db, adminEmails, alipay, withEffectiveRole, hostedBeta, canUseAdvancedStudyThinking
});
const { issue: issueEmailCode, verify: verifyEmailCode } = createEmailVerification({ db, sendEmail, policy: verificationPolicy });
const betaGate = privateBeta ? require("./lib/private-beta").createBetaGate({
  endSession,
  openMainSession: hostedBeta ? openMainBetaSession : null, lookupAccess: lookupBetaAccess, syncAccount: hostedBeta ? syncBetaAccount : null, issueEmailCode, verifyEmailCode
}) : null;
const aiCosts = createAiCosts({ db });
const academicCalendars = createCalendarService({
  archive: { get: (key) => db.getAcademicCalendar(key), put: (key, calendar) => db.putAcademicCalendar(key, calendar),
    changeState: (key, mutate) => db.changeCalendarRefresh(key, mutate) },
  sources: require("./lib/calendar-sources").createCalendarSources({ parsePdf: pdfParse }),
  simpleModel: () => simpleAiModel,
  onError: (message) => console.warn(message),
  request: async (body) => {
    const response = await aiCosts.fetch("https://api.openai.com/v1/responses", {
      method: "POST", signal: AbortSignal.timeout(60000), headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify(body)
    }, { payer: "platform", source: "academic-calendar", action: "calendar-match", userId: aiUsage.context.getStore()?.userId || null, operationId: usage.currentOperation() });
    if (!response.ok) throw Object.assign(new Error("大学校历检索失败。"), { statusCode: response.status });
    return response.json();
  }
});
const feedback = createFeedback({ db, sendEmail, version: packageVersion, recipient: feedbackRecipient, origin: feedbackOrigin });
const usage = createUsageAnalytics(db, { onFailure: feedback.observe });
const aiUsage = createAiUsage({ db, getUser: hostedBeta ? betaAiUser : async id => withEffectiveRole(await db.getUser(id, { consistent: true })),
  entitlement: (userId) => hostedBeta ? null : alipay.entitlement(userId), onRequest: usage.recordAi,
  request: (url, options, estimate) => aiCosts.fetch(url, options, { ...estimate, operationId: aiUsage.context.getStore()?.operationId || usage.currentOperation(), userId: aiUsage.context.getStore()?.userId, payer: "user", ...usage.currentAttribution() }) });
const {
  currentUser, requireUser, requireAdminSession, feedbackJson, requireAdmin
} = require("./lib/http/session").createSession({
  db, aiUsage, hostedBeta, alipay, withEffectiveRole, sendError, usage, appBaseUrl
});
const getCourseDirectory = require("./lib/course-directory").createCourseDirectoryHandler({
  requireUser, sendJson,
  listCourses: userId => db.listCourses(userId),
  ensureSamples: privateBeta ? userId => require("./lib/sample-courses").ensureSampleCourses(db, userId, { legacyLocalMarker: true }) : null
});
const {
  serveStatic, staticAssets
} = require("./lib/http/static").createStatic({
  publicDir, privateBeta, betaOrigin, tokenPattern, sendError, currentUser, sendRedirect,
  betaAccountAccess, betaSignInCodes
});
const {
  notifyClassmates, openClassmateStream
} = require("./lib/services/classmate-events").createClassmateEvents({
  classmateStreams, drain, hostedBeta, lookupBetaAccess, currentUser
});
const {
  validReleaseMark, mainReleaseReview, writeReleaseMark, releaseReviewHeaders, releaseReviewReport,
  RELEASE_REVIEW_PATH
} = require("./lib/services/release-review").createReleaseReview({
  inspectReleaseQueue, db, sendError, sendJson
});
const {
  decodeBase64Data, compactDocumentText, officeKind, extractTextFromPlainFile, extractOfficeText,
  cleanAttachmentName, isPlainTextFile, normalizeUploadBody, uploadedDocumentType, hasUploadedFile,
  extractUploadedText, uploadedFilePlaceholder
} = require("./lib/services/uploads").createUploads({
  maxOfficeBytes, AdmZip, pdfParse, maxPdfBytes
});
const {
  buildUserPromptContent, chatAttachmentLabel, chatAttachmentMetadata, chatMessagesForDisplay,
  readStudyPdf, zipReaders, normalizeChatAttachments, displayAttachments
} = require("./lib/services/attachments").createAttachments({
  decodeBase64Data, maxPdfBytes, pdfParse, compactDocumentText, officeKind, extractTextFromPlainFile,
  extractOfficeText, cleanAttachmentName, maxJsonBytes, maxOfficeBytes, isPlainTextFile, db
});
const {
  getWeatherContextForQuestion
} = require("./lib/integrations/weather").createWeather();
const {
  callAiWithChatCompletions, callAi, aiHealthStatus, getLastAiRequest
} = require("./lib/integrations/model").createModel({
  aiUsage, aiCosts, simpleAiModel, webSearchEnabled, complexAiModel
});
const office = createOfficeService(db);
const summarizeStudyChat = createStudyChatSummary({
  db, office,
  generate: (messages) => {
    if (!process.env.OPENAI_API_KEY) throw Object.assign(new Error("AI 服务暂不可用，请稍后重试。"), { statusCode: 503 });
    return callAiWithChatCompletions(messages, simpleAiModel, null, {
      signal: AbortSignal.timeout(55000), store: false, maxCompletionTokens: 5000
    }).catch((error) => {
      if (error.statusCode) throw error;
      throw Object.assign(new Error("聊天总结暂未完成，请重试。"), { statusCode: 502 });
    });
  }
});
const schedulePush = createPushService({ db, listSchedule: (userId) => listUserScheduleItems(userId, { includeCompleted: true }) });
const mailbox = createMailboxService({ db, track: drain.track, analyze: (messages, userId, messageId) => usage.background(userId, "mailbox", () => aiUsage.runOperation(userId, `mailbox:${messageId}`, () => {
  if (!process.env.OPENAI_API_KEY) throw new Error("邮件识别尚未配置。");
  return callAiWithChatCompletions(messages, "gpt-6-luna", null, { signal: AbortSignal.timeout(60000), store: false });
})) });
const creative = createCreativeService({
  db, request: (...args) => aiUsage.fetch(...args),
  observe: (userId, work, jobId) => drain.track(aiUsage.runOperation(userId, jobId, () => usage.background(userId, "office", work, jobId))),
  refund: async (job) => {
    const result = await aiUsage.refundCreative(job);
    await aiCosts.failedOperation(job);
    return result;
  },
  reportOutcome: usage.outcome,
  documentModel: () => upgradeSolModel(process.env.OPENAI_DOCUMENT_MODEL?.trim() || complexAiModel),
  contextFor: (userId, courseId, message, cheatsheet) => courseContext(db, userId, courseId, message, cheatsheet, true)
});
const studyIndex = createStudyIndex({ db });
const learningLoop = createLearningLoop({ db,
  generate: (messages, { task, retry } = {}) => {
    if (!process.env.OPENAI_API_KEY) throw Object.assign(new Error("AI 服务尚未配置，请先手动添加学习主题。"), { statusCode: 503 });
    const model = task === "topics" && !retry ? simpleAiModel : complexAiModel;
    return callAiWithChatCompletions(messages, model, null, { signal: AbortSignal.timeout(60000), store: false });
  },
  retryTopicDraft: simpleAiModel !== complexAiModel,
  learningInstruction: (preferences) => learningStyle.buildInstruction(preferences),
  listSchedule: (userId) => listUserScheduleItems(userId, { includeCompleted: true })
});
const storageQuota = createStorageQuota({ db, withEffectiveRole, entitlement: id => alipay.entitlement(id) });
const classNoteImports = require("./lib/class-note-imports").createClassNoteImports({
  db, quota: storageQuota, track: drain.track,
  root: path.join(path.dirname(db.local.file), "class-note-imports"),
  socket: process.env.STUDYBRIDGE_NOTE_CONVERTER_SOCKET || (privateBeta ? "/run/studybridge-notes-beta.sock" : "/run/studybridge-notes-main.sock"),
  entitlement: id => hostedBeta ? null : alipay.entitlement(id),
  afterFiling(document) {
    void drain.later(() => studyIndex.prepare(document.userId,document.courseId,{id:`doc:${document.id}`,name:document.title,text:document.text,sourcePages:document.sourcePages}).catch(()=>{}));
  }
});
const admitStudyUpload = ({ user, attachments }, work) => storageQuota.withUpload(user, attachments.length ? storedBytes(attachments) : 0, work);
const { studySources, studyVisual, studyHistory } = require("./lib/study-sources").createStudySources(db);
const {
  chooseAiModel, studyAnswerContext
} = require("./lib/services/study-prompt").createStudyPrompt({
  buildUserPromptContent, simpleAiModel, complexAiModel, db, studyHistory, listUserScheduleItems,
  getWeatherContextForQuestion, studyIndex, callAiWithChatCompletions
});
const pendingStudyProviderRequests = new Set();
function studyProvider(model) {
  return (messages, visuals, signal, userId, thinkingEffort) => {
    signal.throwIfAborted();
    const request = aiUsage.runOperation(userId, aiUsage.context.getStore()?.operationId, () => {
      const parts = visuals.flatMap((file) => file.kind === "pdf" && file.dataUrl ? [{ type: "file", file: { filename: file.name, file_data: file.dataUrl } }]
        : file.kind === "image" && file.dataUrl ? [{ type: "text", text: `Image source: ${file.name}` }, { type: "image_url", image_url: { url: file.dataUrl, detail: "high" } }] : []);
      return callAiWithChatCompletions(messages.map((item) => item.role === "user" && parts.length ? { ...item, content: [{ type: "text", text: item.content }, ...parts] } : item), model, null, { signal, store: false, thinkingEffort });
    });
    pendingStudyProviderRequests.add(request);
    return drain.track(request).finally(() => pendingStudyProviderRequests.delete(request));
  };
}
const { saveChatQuestion, streamCourseChat, saveReply } = require("./lib/chat-delivery").createChatDelivery({
  db, storageQuota, alipay, usage, getChatCourse, chatAttachmentLabel, chatAttachmentMetadata,
  complexAiModel, studyAnswerContext, callAi, callAiWithChatCompletions
});

const studyTransition = require("./lib/study-transition");
const studyJobs = createStudyJobs({ db, admission: studyTransition.admission(__dirname), index: studyIndex, loadSources: studySources, loadVisual: studyVisual,
  plan: studyProvider(simpleAiModel), answer: studyProvider(complexAiModel), saveQuestion: saveChatQuestion, admitUpload: admitStudyUpload,
  resolveThinkingEffort: studyJobThinkingEffort,
  observe: (job, work) => drain.track(aiUsage.runOperation(job.userId, job.id, () => usage.background(job.userId, "study", work, job.id))),
  reportOutcome: (status) => {
    usage.outcome(status);
    if (status === 200) usage.reached("firstStudy");
  },
  learningInstruction: (preferences) => learningStyle.buildInstruction(preferences),
  modeInstruction: (mode) => studyModes.buildInstruction(mode),
  finalize: (job, content, interrupted) => db.saveStudyMessage({ id: job.assistantId, userId: job.userId, courseId: job.courseId, conversationId: job.conversationId,
    role: "assistant", content, interrupted, studyJobId: job.id, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() }, { jobGuard: job })
});
const {
  localDatabaseFilePath, displayPath, localBackupStatusClean, scheduleLocalDatabaseBackups
} = require("./lib/workers/backups").createBackups({
  db, drain, appRoot: __dirname
});
const {
  databaseStatusClean, autoSyncStatusClean
} = require("./lib/services/status").createStatus({
  fileIsoTime, db, localDatabaseFilePath, displayPath
});
const {
  authRedirect, signInWithGoogle
} = require("./lib/services/google").createGoogle({
  appBaseUrl, db, sendRedirect, googleAuthEnabled, googleClientId, googleClientSecret, googleRedirectUri,
  validateInviteForRegistration, hostedBeta, signupRole
});
const productHelp = require("./lib/product-help").createProductHelp({
  generate: process.env.OPENAI_API_KEY ? (messages) => callAiWithChatCompletions(messages, "gpt-6-luna", null,
    { signal: AbortSignal.timeout(20000), store: false, maxCompletionTokens: 512, platformFunded: true }) : null
});

const serviceHealth = require("./lib/service-health").createServiceHealth({
  db, workers: () => ({ push: schedulePush.health(), study: studyJobs.health(), mailbox: mailbox.health() })
});
const courseHistory = require("./lib/course-history").createCourseHistory({
  db, sendError, sendJson, decodeBase64Data, chatMessagesForDisplay
});
const courseWrites = require("./lib/course-writes").createCourseWrites({
  db, usage, defer: drain.later, studyIndex, studyJobs, storageQuota, requireUser, readJson, sendJson, sendError,
  normalizeUploadBody, uploadedDocumentType, readStudyPdf, decodeBase64Data,
  cleanAttachmentName, officeKind, hasUploadedFile, extractOfficeText, compactDocumentText,
  extractUploadedText, uploadedFilePlaceholder, zipReaders
});

const chatWrites = require("./lib/study-chat-writes").createStudyChatWrites({
  db, studyJobs, studyIndex, usage, readJson, sendJson, sendError, summarizeStudyChat,
  canUseAdvancedStudyThinking, streamCourseChat, normalizeChatAttachments, studySources,
  storageQuota, saveChatQuestion, studyAnswerContext, callAi, saveReply
});

const handleSchedule = require("./lib/schedule-api").createScheduleApi({
  db, usage, aiUsage, requireUser, readJson, sendJson, sendError, normalizeUploadBody, decodeBase64Data,
  readStudyPdf, cleanAttachmentName, extractUploadedText, simpleAiModel, complexAiModel,
  callAiWithChatCompletions, academicCalendars, webSearchEnabled, listUserScheduleItems
});

const lectureCaption = require("./lib/lecture-captions").createLectureCaptions({
  requireUser, readJson, sendJson, sendError, aiUsage, simpleAiModel, callAiWithChatCompletions
});
const courseNotes = require("./lib/course-notes");
const notes = courseNotes.create(db);
const noteWrites = require("./lib/note-writes").createNoteWrites({
  db, notes, classNoteImports, requireUser, cleanAttachmentName, readJson, sendJson, sendError
});

const handleMailbox = require("./lib/mailbox-api").createMailboxApi({
  db, mailbox, usage, currentUser, hashToken, parseCookies, readJson, sendJson, sendError, sendRedirect
});

const handleCourse = require("./lib/course-api").createCourseApi({
  db, requireUser, getChatCourse, courseWrites, courseHistory, chatWrites, noteWrites,
  notes, learningLoop, studyJobs, studyVisual, chatMessagesForDisplay, displayAttachments,
  readJson, sendJson, sendError, decodeBase64Data
});

const handleClassmates = require("./lib/classmates-api").createClassmatesApi({
  db, requireUser, currentUser, readJson, sendJson, sendError, normalizeSbId, isValidSbId, normalizeEmail,
  notifyClassmates, openClassmateStream, embeddedImage
});

const handleGrade = require("./lib/grade-planner-api").createGradeApi({
  grades, db, aiUsage, readJson, sendJson, sendError, appBaseUrl, hashToken
});

const handleAuth = createAuthApi({
  db, endSession, ownUserView, withEffectiveRole, hostedBeta, drain,
  emailDeliveryConfigured, verificationPolicy, issueEmailCode, verifyEmailCode, requireEmailVerification,
  validateInviteForRegistration, signupRole, newPasswordError, readJson, sendJson, sendError
});

const adminReports = require("./lib/admin-reports-api").createAdminReportsApi({
  db, usage, feedback, aiCosts, alipay, withEffectiveRole, requireUser, requireAdminSession, readJson, sendJson, sendError, feedbackJson
});

const serverMonitor = require("./lib/server-monitor").createMonitor(
  db.mode === "local" ? path.dirname(localDatabaseFilePath()) : __dirname
);

const teamWorkspace = require("./lib/team-workspace").createTeamWorkspace({
  db, usage, feedback, serviceHealth, withEffectiveRole, hostedBeta,
  requireAdminSession, feedbackJson, hashToken, readJson, sendError, sendJson
});

const handleAdminAccounts = require("./lib/admin-accounts-api").createAdminAccountsApi({
  db, requireAdminSession, requireAdmin, withEffectiveRole, adminEmails, hostedBeta, privateBeta,
  readJson, sendJson, sendError, feedbackJson, appBaseUrl, teamWorkspace
});

const handleCommunity = require("./lib/community-api").createCommunityApi({
  db, requireUser, readJson, sendJson, sendError
});

const handleCreative = require("./lib/creative-api").createCreativeApi({
  creative, requireUser, readJson, sendJson, sendError
});

const { dispatch, NEXT } = require("./lib/routes/dispatch");
const billingRoute = require("./lib/routes/billing").createBillingRoute({
  sendError, alipay, billing, sendJson, currentUser, readJson
});
const officeRoute = require("./lib/routes/office").createOfficeRoute({
  requireUser, sendJson, office, sendError, readJson, chooseAiModel, simpleAiModel, callAi,
  complexAiModel, callAiWithChatCompletions
});
const releasesRoute = require("./lib/routes/releases").createReleasesRoute({
  privateBeta, sendJson, releaseInventory, teamWorkspace, requireAdminSession, sendError, feedbackJson,
  readJson, validReleaseMark, hostedBeta, mainReleaseReview, writeReleaseMark, releaseReviewHeaders,
  releaseReviewReport
});
const authRoute = require("./lib/routes/auth").createAuthRoute({
  sendJson, requireEmailVerification, verificationPolicy, googleAuthEnabled, sendRedirect, authRedirect,
  normalizeInviteCode, googleClientId, googleRedirectUri, signInWithGoogle, handleAuth
});
const accountRoute = require("./lib/routes/account").createAccountRoute({
  currentUser, sendError, sendJson, schedulePush, appBaseUrl, readJson, requireUser, db, usage,
  ownUserView, storageQuota, feedbackJson, validateInviteForRegistration, withEffectiveRole,
  accountSecurity, newPasswordError, accountPasswordAttempts, cleanProfile, isValidSbId
});
const betaAuthorityRoute = require("./lib/routes/beta-authority").createBetaAuthorityRoute({
  privateBeta, RELEASE_REVIEW_PATH, sendError, readJson, betaAccountAccess, validReleaseMark,
  writeReleaseMark, sendJson, releaseReviewReport, releaseReviewHeaders, betaSignInCodes
});
const adminRoute = require("./lib/routes/admin").createAdminRoute({
  adminReports, requireAdminSession, sendJson, storageQuota, feedbackJson, sendError, readJson, db,
  serverMonitor, requireAdmin, aiHealthStatus, packageVersion, serverStartedAt, fileIsoTime,
  databaseStatusClean, localBackupStatusClean, getLastAiRequest, googleAuthEnabled, googleClientId,
  googleClientSecret, googleRedirectUri, requireEmailVerification, allowEmailCodeFallback,
  emailDeliveryConfigured, nodemailer, autoSyncStatusClean, handleAdminAccounts, appRoot: __dirname
});
const coursesRoute = require("./lib/routes/courses").createCoursesRoute({
  getCourseDirectory, courseWrites, requireUser, sendJson, classNoteImports, noteWrites,
  normalizeUploadBody, readJson, cleanAttachmentName, privateBeta, decodeBase64Data, handleCourse
});

const dispatchApi = dispatch([
  billingRoute, officeRoute, releasesRoute, authRoute, accountRoute, adminRoute, betaAuthorityRoute,
  coursesRoute
]);

async function routeApi(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/grade-planner" || url.pathname.startsWith("/api/grade-planner/")) {
    const auth = await currentUser(req);
    if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
    usage.identify(auth.user, res);
    return handleGrade(req, res, url.pathname, auth);
  }
  if (req.url.split("?")[0] === "/api/me/ai-usage" && req.method === "GET") {
    const user = await requireUser(req, res);
    if (!user) return;
    await creative.reconcile(user.id);
    const usage = await aiUsage.status(user.id);
    const payment = usage.unlimited ? null : await alipay.status(user.id).catch(() => null);
    return sendJson(res, 200, { usage: { ...usage, canUpgrade: usage.tier === "standard" && Boolean(payment?.canCheckout && payment.realCharges),
      upgradePrice: { currency: "CAD", amount: payment?.passes?.plans?.find((plan) => plan.id === "month")?.amount || 1999, days: 30 } } }, { "cache-control": "private, no-store" });
  }

  const method = req.method || "GET";

  if (url.pathname === "/api/product-help" && method === "POST") {
    const user = await requireUser(req, res);
    if (!user) return;
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || req.headers["sec-fetch-site"] === "cross-site") return sendError(res, 403, "Please use StudyBridge / 请在本站使用帮助。");
    const body = await readJson(req, 32768);
    try {
      return sendJson(res, 200, await productHelp(user.id, body), { "cache-control": "private, no-store" });
    } catch (error) { return sendError(res, error.status || 503, error.message); }
  }
  const result = await dispatchApi(req, res, url, method);
  if (result !== NEXT) return result;

  if (url.pathname === "/api/creative" || url.pathname.startsWith("/api/creative/")) {
    return handleCreative(req, res, url, method);
  }
  if (url.pathname === "/api/health") {
    const health = await serviceHealth();
    return sendJson(res, health.ok ? 200 : 503, { ...health, schedulePush: schedulePush.health() });
  }
  if (url.pathname.startsWith("/api/mailbox")) return handleMailbox(req, res, url, method);
  if (url.pathname === "/api/community" || url.pathname.startsWith("/api/community/")) {
    return handleCommunity(req, res, url, method);
  }
  if (/^\/api\/(?:classmates|classmate-requests)(?:\/|$)/.test(url.pathname)) {
    return handleClassmates(req, res, url, method);
  }

  if (method === "POST" && url.pathname === "/api/study/lecture-caption") return lectureCaption(req, res);

  if (url.pathname.startsWith("/api/schedule/") || url.pathname === "/api/study/transcribe") {
    return handleSchedule(req, res, url, method);
  }
  return sendError(res, 404, "API route not found.");
}

const server = http.createServer((req, res) => trace.request(req, res, () => drain.request(res, () => aiUsage.run(null, async () => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  if (productionEntry(req, res)) return;
  if (betaGate) {
    const allowed = await handleRequest(res, () => betaGate(req, res));
    if (allowed !== true) return;
  }
  if (req.url.startsWith("/api/")) return usage.request(req, res, () => handleRequest(res, () => routeApi(req, res)));
  return handleRequest(res, () => serveStatic(req, res));
}))));

async function handleRequest(res, respond) {
  try { return await respond(); }
  catch (error) {
    const { status, message } = trace.errorResponse(error);
    usage.failureKind(error);
    const detail = trace.failure(error, status);
    if (res.headersSent) { usage.outcome(status); return res.end(); }
    if (error.code === "UPLOAD_STORAGE_LIMIT") return sendJson(res, status, { error: error.message, code: error.code, storage: error.storage });
    if (detail.reason !== "unknown" || status === 429) {
      return sendJson(res, status, { error: trace.failureMessage(detail.reason, message), ...detail });
    }
    return sendError(res, status, message);
  }
}

let stopBackups, stopWatching, stopMonitor;
staticAssets.prepare().then(() => !drain.stopping && server.listen(port, privateBeta ? "127.0.0.1" : undefined, () => {
  console.log(`StudyBridge cloud app running on http://localhost:${server.address().port}`);
  if (hostedBeta) void drain.track(refreshBetaAccounts()).catch(() => console.warn("Beta role refresh deferred until access."));
  void drain.track(db.backfillMissingSbIds()).catch(() => console.warn("Legacy SB ID backfill deferred; accounts can still receive an ID on access."));
  void drain.track(classNoteImports.start()).catch(() => console.warn("Classroom import recovery deferred."));
  void drain.track(db.resumeFileCleanup()).catch(() => console.warn("Private file cleanup deferred."));
  stopMonitor = serverMonitor.start();
  stopBackups = scheduleLocalDatabaseBackups();
  void drain.track(usage.started()).catch(() => console.warn("Usage analytics initialization deferred."));
  mailbox.start();
  feedback.start();
  schedulePush.start();
  studyJobs.start();
  stopWatching = studyTransition.watch(__dirname, async () =>
    await studyJobs.drained(pendingStudyProviderRequests) && studyTransition.canConfirmSaves(db));
  // Calendar lookup is demand-driven; saved schedule reminders remain automatic.
  void drain.track(db.compactStudyMaterials()).catch(() => console.warn("Private material compaction deferred; legacy data remains readable."));
})).catch((error) => { console.error("Static asset preparation failed."); process.exit(1); });

function shutdown() {
  if (drain.stopping) return;
  stopMonitor?.();
  stopWatching?.();
  stopBackups?.();
  drain.stop({
    server, store: db.dynamo ? null : db.local,
    closeStreams() {
      // Long-lived notifications never finish by themselves. Active chat
      // streams instead stay with their request until its final write.
      for (const clients of classmateStreams.values()) {
        for (const { res } of clients) if (!res.destroyed && !res.writableEnded) res.end();
      }
    },
    workers: [mailbox, feedback, academicCalendars, schedulePush, studyJobs, classNoteImports]
      .map(worker => () => worker.stop())
  }).then(() => studyTransition.acknowledgeStop(__dirname, db)).then(() => process.exit(0), () => {
    console.error("StudyBridge shutdown did not complete cleanly.");
    process.exit(1);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
