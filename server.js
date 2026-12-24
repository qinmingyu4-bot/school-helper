const http = require("http");
const fsSync = require("fs");
const path = require("path");
const studyModes = require("./public/study-modes");
const learningStyle = require("./public/learning-style");
const { createProductionEntry } = require("./lib/production-entry");
const { createStaticAssets } = require("./lib/static-assets");
const { hashPassword } = require("./lib/security");
const { emailPolicy, createEmailVerification } = require("./lib/email-verification");
const { createLoginAttempts } = require("./lib/login-attempts");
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
const { createStudyIndex } = require("./lib/study-index");
const { createStudyJobs } = require("./lib/study-jobs");
const { createLearningLoop } = require("./lib/learning-loop");
const { SOL_MODEL, upgradeSolModel } = require("./lib/ai-models");
const { createCalendarService } = require("./lib/academic-calendar");
const { createCreativeService } = require("./lib/creative-service");
const { courseContext } = require("./lib/creative-context");
const { createOfficeService } = require("./lib/office-service");
const { createStudyChatSummary } = require("./lib/study-chat-summary");
const { createBetaSignInCodes } = require("./lib/beta-sign-in");
const NEXT = require("./lib/routes/next");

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
  const lines = fsSync.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (!key || process.env[key] !== undefined) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

const privateBeta = process.env.STUDYBRIDGE_PRIVATE_BETA === "true";
const hostedBeta = privateBeta && Boolean(process.env.BETA_ROLE_ORIGIN);
if (!privateBeta) {
  loadEnvFile();
}

const productionEntry = createProductionEntry({ environment: process.env.NODE_ENV, privateBeta, baseUrl: process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL });
const releaseInventory = require("./lib/release-queue");
const inspectReleaseQueue = releaseInventory.createReleaseQueue({
  beta: privateBeta,
  betaCatalogPath: process.env.BETA_RELEASE_CATALOG_FILE || undefined
});
const db = new StudyBridgeDatabase();
const aiCosts = createAiCosts({ db });
const loginAttempts = createLoginAttempts();
const resetEmailRequests = createLoginAttempts();
const publicDir = path.join(__dirname, "public");
const port = Number(process.env.PORT || 3000);
const serverStartedAt = new Date().toISOString();
const verificationPolicy = emailPolicy();
const requireEmailVerification = verificationPolicy.required;
const allowEmailCodeFallback = verificationPolicy.fallbackAllowed;
const passwordResetBinding = (user) => `${user.id}:${Number(user.passwordVersion || 0)}`;
const betaSignInCodes = createBetaSignInCodes();
const betaOrigin = process.env.NODE_ENV === "test" && process.env.BETA_PREVIEW_ORIGIN
  ? new URL(process.env.BETA_PREVIEW_ORIGIN).origin : "https://beta.studybridge.ink";
const maxJsonBytes = 32 * 1024 * 1024;
const maxPdfBytes = 8 * 1024 * 1024;
const maxOfficeBytes = 12 * 1024 * 1024;
const localBackupDisabled = process.env.LOCAL_DB_BACKUP_DISABLED === "true";
const backupHours = Number(process.env.LOCAL_DB_BACKUP_INTERVAL_HOURS || 6);
const localBackupIntervalHours = Number.isFinite(backupHours) && backupHours <= 596 ? Math.max(1, backupHours) : 6;
const retentionSetting = Number(process.env.LOCAL_DB_BACKUP_RETENTION || 72);
const localBackupRetention = Number.isSafeInteger(retentionSetting) ? Math.max(3, retentionSetting) : 72;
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
const webSearchEnabled = process.env.OPENAI_WEB_SEARCH !== "false";
const googleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || "").trim();
const classmateStreams = new Map();
const billing = createBillingService({ db });
const alipay = createAlipayService({ db });
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".b64": "text/plain; charset=utf-8"
};

const staticAssets = createStaticAssets(publicDir, mimeTypes);

const { sendError, sendRedirect, sendJson, readJson } = require("./lib/http/responses")({ maxJsonBytes });

const {
  withEffectiveRole, adminEmails, validateInviteForRegistration, signupRole, normalizeInviteCode,
  isResetRequest, validatePassword, validatePasswordPair, accountSecurity, cleanProfile, isValidSbId,
  publicResetRequest, publicInvite, createInviteCode, createTemporaryPassword, normalizeSbId
} = require("./lib/services/accounts")({ db, hostedBeta });

const {
  betaAccountAccess, lookupBetaAccess, canUseAdvancedStudyThinking, openMainBetaSession,
  openWechatBetaSession, syncBetaAccount, betaAiUser, studyJobThinkingEffort, refreshBetaAccounts
} = require("./lib/services/beta-access")({
  adminEmails, alipay, db, hostedBeta, privateBeta, withEffectiveRole
});

const {
  validReleaseMark, mainReleaseReview, writeReleaseMark, releaseReviewHeaders, releaseReviewReport,
  RELEASE_REVIEW_PATH
} = require("./lib/services/release-review")({ db, inspectReleaseQueue, sendError, sendJson });

const {
  communityChannelForUser, publicCommunityPost, communityPublishChannels, communitySchoolKey,
  publicClassmate
} = require("./lib/services/community")({ db });

const {
  normalizeUploadBody, decodeBase64Data, readStudyPdf, cleanAttachmentName, extractUploadedText,
  uploadedDocumentType, officeKind, hasUploadedFile, extractOfficeText, compactDocumentText,
  uploadedFilePlaceholder, normalizeChatAttachments
} = require("./lib/services/uploads")({
  AdmZip, maxJsonBytes, maxOfficeBytes, maxPdfBytes, pdfParse
});

const { buildUserPromptContent, chatAttachmentLabel, chatAttachmentMetadata, chatMessagesForDisplay } = require("./lib/services/attachments")({ db });

const { emailDeliveryConfigured, sendEmail, feedbackRecipient, feedbackOrigin } = require("./lib/services/email")({ adminEmails, nodemailer, privateBeta });

const { issue: issueEmailCode, verify: verifyEmailCode } = createEmailVerification({ db, sendEmail, policy: verificationPolicy });

const betaGate = privateBeta ? require("./lib/private-beta").createBetaGate({
  openMainSession: hostedBeta ? openMainBetaSession : null, openWechatSession: hostedBeta ? openWechatBetaSession : null, lookupAccess: lookupBetaAccess, syncAccount: hostedBeta ? syncBetaAccount : null, issueEmailCode, verifyEmailCode
}) : null;

const { formatScheduleContext, listUserScheduleItems, scheduleCourseName } = require("./lib/services/schedule")({ db });

const schedulePush = createPushService({ db, listSchedule: (userId) => listUserScheduleItems(userId, { includeCompleted: true }) });

const { getWeatherContextForQuestion } = require("./lib/integrations/weather");

const { chooseAiModel, buildStudyPrompt } = require("./lib/services/study-prompt")({ buildUserPromptContent, complexAiModel, formatScheduleContext, simpleAiModel });

const {
  appBaseUrl, googleAuthEnabled, authRedirect, googleRedirectUri, signInWithGoogle
} = require("./lib/services/sign-in")({
  db, googleClientId, googleClientSecret, hostedBeta, port, sendRedirect, signupRole,
  validateInviteForRegistration
});

const { localDatabaseFilePath, displayPath, localBackupStatusClean, scheduleLocalDatabaseBackups } = require("./lib/workers/backups")({
  db, localBackupDisabled, localBackupIntervalHours, localBackupRetention, appRoot: __dirname
});

const {
  aiHealthStatus, packageVersion, fileIsoTime, databaseStatusClean, autoSyncStatusClean
} = require("./lib/services/status")({
  aiCosts, complexAiModel, db, displayPath, localDatabaseFilePath, simpleAiModel, webSearchEnabled,
  appRoot: __dirname
});

const feedback = createFeedback({ db, sendEmail, version: packageVersion, recipient: feedbackRecipient, origin: feedbackOrigin });
const usage = createUsageAnalytics(db, { onFailure: feedback.observe });

const storageQuota = createStorageQuota({ db, withEffectiveRole, entitlement: id => alipay.entitlement(id) });
const aiUsage = createAiUsage({ db, getUser: hostedBeta ? betaAiUser : async id => withEffectiveRole(await db.getUser(id, { consistent: true })),
  entitlement: (userId) => hostedBeta ? null : alipay.entitlement(userId), onRequest: usage.recordAi,
  request: (url, options, estimate) => aiCosts.fetch(url, options, { ...estimate, operationId: aiUsage.context.getStore()?.operationId || usage.currentOperation(), userId: aiUsage.context.getStore()?.userId, payer: "user", ...usage.currentAttribution() }) });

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

const grades = createGradePlanner({ db, apiKey: process.env.OPENAI_API_KEY, model: complexAiModel, screenshotModel: simpleAiModel, syllabusModel: simpleAiModel, request: (...args) => aiUsage.fetch(...args) });

const creative = createCreativeService({
  db, request: (...args) => aiUsage.fetch(...args),
  observe: (userId, work, jobId) => aiUsage.runOperation(userId, jobId, () => usage.background(userId, "office", work)),
  refund: async (job) => {
    const result = await aiUsage.refundCreative(job);
    await aiCosts.failedOperation(job);
    return result;
  },
  reportOutcome: usage.outcome,
  documentModel: () => upgradeSolModel(process.env.OPENAI_DOCUMENT_MODEL?.trim() || complexAiModel),
  contextFor: (userId, courseId, message, cheatsheet) => courseContext(db, userId, courseId, message, cheatsheet)
});
const studyIndex = createStudyIndex({ db });

const {
  currentUser, requireUser, requireAdminSession, ownUserView, requireAdmin
} = require("./lib/http/auth")({
  aiUsage, alipay, db, hostedBeta, sendError, usage, withEffectiveRole
});

const routeWechat = require("./lib/wechat-routes").wechatRoutes({ db, currentUser, accountSecurity, readJson, sendJson, sendError, sendRedirect,
  issueEmailCode, verifyEmailCode, hashPassword, validateInvite: validateInviteForRegistration, signupRole });

const { serveStatic } = require("./lib/http/static")({
  betaAccountAccess, betaOrigin, betaSignInCodes, currentUser, privateBeta, publicDir, sendError,
  sendRedirect, staticAssets
});

const { openClassmateStream, notifyClassmates } = require("./lib/services/classmate-events")({ classmateStreams, currentUser, hostedBeta, lookupBetaAccess });

const { callAiWithChatCompletions, callAi, lastAiCompletion } = require("./lib/integrations/ai")({ aiCosts, aiUsage, simpleAiModel, webSearchEnabled });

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

const mailbox = createMailboxService({ db, analyze: (messages, userId, messageId) => usage.background(userId, "mailbox", () => aiUsage.runOperation(userId, `mailbox:${messageId}`, () => {
  if (!process.env.OPENAI_API_KEY) throw new Error("邮件识别尚未配置。");
  return callAiWithChatCompletions(messages, "gpt-6-luna", null, { signal: AbortSignal.timeout(60000), store: false });
})) });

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

const { getChatCourse, streamCourseChat, saveChatQuestion, studyAnswerContext } = require("./lib/services/study-chat")({
  alipay, buildStudyPrompt, callAi, callAiWithChatCompletions, chatAttachmentLabel, chatAttachmentMetadata,
  chooseAiModel, complexAiModel, db, getWeatherContextForQuestion, listUserScheduleItems, simpleAiModel,
  storageQuota, studyIndex, usage
});

const classNoteImports = require("./lib/class-note-imports").createClassNoteImports({
  db, quota: storageQuota,
  root: path.join(path.dirname(db.local.file), "class-note-imports"),
  socket: process.env.STUDYBRIDGE_NOTE_CONVERTER_SOCKET || (privateBeta ? "/run/studybridge-notes-beta.sock" : "/run/studybridge-notes-main.sock"),
  entitlement: id => hostedBeta ? null : alipay.entitlement(id),
  afterFiling(document) {
    setImmediate(() => void studyIndex.prepare(document.userId,document.courseId,{id:`doc:${document.id}`,name:document.title,text:document.text,sourcePages:document.sourcePages}).catch(()=>{}));
  }
});
const admitStudyUpload = ({ user, attachments }, work) => storageQuota.withUpload(user, attachments.length ? storedBytes(attachments) : 0, work);
async function studySources({ userId, courseId, conversationId }, sourceId) {
  const [documents, groups] = await Promise.all([
    !sourceId || sourceId.startsWith("doc:") ? db.listDocuments(userId, courseId) : [],
    !sourceId || sourceId.startsWith("attachment:") ? db.listChatAttachmentSources(userId, courseId, conversationId) : []
  ]);
  return [...documents.filter((doc) => doc.type !== "Schedule" && !doc.blankNote).map((doc) => ({ id: `doc:${doc.id}`, name: doc.title, text: doc.text || "", sourcePages: doc.sourcePages || [],
    kind: doc.hasSourcePdf ? "pdf" : "text", figureCount: doc.figureCount, omittedFigures: doc.omittedFigures,
    ...(doc.hasSourcePdf || doc.figureCount ? { materialId: `DOCFILE#${doc.id}#${doc.hasSourcePdf ? "PDF" : "FIGURES"}` } : {}) })),
    ...groups.flatMap((group) => group.attachments.map(({ dataUrl, ...item }, index) => ({ ...item, id: `attachment:${group.id}:${index}`, materialId: group.id, attachmentIndex: index })))];
}
async function studyVisual(job, source) {
  if (!source.materialId) return null;
  const value = await db.readMaterial(job.userId, job.courseId, source.materialId);
  return Array.isArray(value) ? value[source.attachmentIndex] : value;
}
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
    return request.finally(() => pendingStudyProviderRequests.delete(request));
  };
}
const studyJobs = createStudyJobs({ db, index: studyIndex, loadSources: studySources, loadVisual: studyVisual,
  plan: studyProvider(simpleAiModel), answer: studyProvider(complexAiModel), saveQuestion: saveChatQuestion, admitUpload: admitStudyUpload,
  resolveThinkingEffort: studyJobThinkingEffort,
  observe: (job, work) => aiUsage.runOperation(job.userId, job.id, () => usage.background(job.userId, "study", work)),
  reportOutcome: (status) => {
    usage.outcome(status);
    if (status === 200) usage.reached("firstStudy");
  },
  learningInstruction: (preferences) => learningStyle.buildInstruction(preferences),
  modeInstruction: (mode) => studyModes.buildInstruction(mode),
  finalize: (job, content, interrupted) => db.saveStudyMessage({ id: job.assistantId, userId: job.userId, courseId: job.courseId, conversationId: job.conversationId,
    role: "assistant", content, interrupted, studyJobId: job.id, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() })
});

// Product help stays on Luna independently of the study-chat model configuration.
const productHelp = require("./lib/product-help").createProductHelp({
  generate: process.env.OPENAI_API_KEY ? (messages) => callAiWithChatCompletions(messages, "gpt-6-luna", null,
    { signal: AbortSignal.timeout(20000), store: false, maxCompletionTokens: 512, platformFunded: true }) : null
});

const serviceHealth = require("./lib/service-health").createServiceHealth({
  db, workers: () => ({ push: schedulePush.health(), study: studyJobs.health(), mailbox: mailbox.health() })
});

const routeGrades = require("./lib/routes/grades")({
  aiUsage, appBaseUrl, currentUser, db, grades, readJson, sendError, sendJson, usage
});

const routeBilling = require("./lib/routes/billing")({
  aiUsage, alipay, billing, creative, currentUser, productHelp, readJson, requireUser, sendError, sendJson
});

const routeOffice = require("./lib/routes/office")({
  callAi, callAiWithChatCompletions, chooseAiModel, complexAiModel, office, readJson, requireUser,
  sendError, sendJson, simpleAiModel
});

const routeCreative = require("./lib/routes/creative")({
  creative, readJson, requireUser, sendError, sendJson
});

const routeReleases = require("./lib/routes/releases")({
  feedbackJson, hostedBeta, mainReleaseReview, privateBeta, readJson, releaseReviewHeaders,
  releaseReviewReport, requireAdminSession, schedulePush, sendError, sendJson, serviceHealth,
  validReleaseMark, writeReleaseMark
});

const routeAuth = require("./lib/routes/auth")({
  appBaseUrl, authRedirect, classmateStreams, currentUser, db, emailDeliveryConfigured, googleAuthEnabled,
  googleClientId, googleRedirectUri, hostedBeta, isResetRequest, issueEmailCode, loginAttempts,
  normalizeInviteCode, ownUserView, passwordResetBinding, readJson, requireEmailVerification,
  resetEmailRequests, routeWechat, schedulePush, sendError, sendJson, sendRedirect, signInWithGoogle,
  signupRole, validateInviteForRegistration, validatePassword, validatePasswordPair, verificationPolicy,
  verifyEmailCode, withEffectiveRole
});

const routeAccount = require("./lib/routes/account")({
  accountSecurity, cleanProfile, currentUser, db, feedbackJson, isValidSbId,
  ownUserView, readJson, requireUser, sendError, sendJson, storageQuota, usage,
  validateInviteForRegistration, withEffectiveRole
});

const routeMailbox = require("./lib/routes/mailbox")({
  currentUser, db, mailbox, readJson, sendError, sendJson, sendRedirect, usage
});

const routeCommunity = require("./lib/routes/community")({
  communityChannelForUser, communityPublishChannels, communitySchoolKey, db, publicCommunityPost, readJson,
  requireUser, sendError, sendJson
});

const routeAdmin = require("./lib/routes/admin")({
  adminEmails, aiCosts, aiHealthStatus, alipay, allowEmailCodeFallback, autoSyncStatusClean,
  createInviteCode, createTemporaryPassword, databaseStatusClean, db, emailDeliveryConfigured, feedback,
  feedbackJson, fileIsoTime, googleAuthEnabled, googleClientId, googleClientSecret, googleRedirectUri,
  hostedBeta, isResetRequest, lastAiCompletion, localBackupStatusClean, nodemailer, packageVersion,
  privateBeta, publicInvite, publicResetRequest, readJson, requireAdmin, requireAdminSession,
  requireEmailVerification, requireUser, sendError, sendJson, serverStartedAt, storageQuota, usage,
  withEffectiveRole, appRoot: __dirname
});

const routeBetaAuthority = require("./lib/routes/beta-authority")({
  RELEASE_REVIEW_PATH, betaAccountAccess, betaSignInCodes, privateBeta, readJson, releaseReviewHeaders,
  releaseReviewReport, sendError, sendJson, validReleaseMark, writeReleaseMark
});

const routeClassmates = require("./lib/routes/classmates")({
  currentUser, db, isValidSbId, normalizeSbId, notifyClassmates, openClassmateStream, publicClassmate,
  readJson, requireUser, sendError, sendJson
});

const routeSchedule = require("./lib/routes/schedule")({
  academicCalendars, aiUsage, callAiWithChatCompletions, cleanAttachmentName, complexAiModel, db,
  decodeBase64Data, extractUploadedText, listUserScheduleItems, normalizeUploadBody, readJson,
  readStudyPdf, requireUser, sendError, sendJson, simpleAiModel, usage, webSearchEnabled
});

const routeStudy = require("./lib/routes/study")({
  callAi, canUseAdvancedStudyThinking, chatMessagesForDisplay, db,
  normalizeChatAttachments, readJson, saveChatQuestion, sendError, sendJson, storageQuota,
  streamCourseChat, studyAnswerContext, studyIndex, studyJobs, studySources, studyVisual,
  summarizeStudyChat, usage
});

const routeCourses = require("./lib/routes/courses")({
  chatMessagesForDisplay, classNoteImports, cleanAttachmentName, compactDocumentText, db, decodeBase64Data,
  extractOfficeText, extractUploadedText, getChatCourse, hasUploadedFile, learningLoop,
  normalizeUploadBody, officeKind, privateBeta, readJson, readStudyPdf, requireUser, routeStudy,
  scheduleCourseName, sendError, sendJson, storageQuota, studyIndex, studyJobs, uploadedDocumentType,
  uploadedFilePlaceholder, usage
});

// Only the explicit sentinel allows another handler to run. A completed
// response (including undefined, redirects and streams) always stops dispatch.
const routes = [
  routeGrades, routeBilling, routeOffice, routeCreative, routeReleases, routeAuth, routeAccount,
  routeMailbox, routeCommunity, routeAdmin, routeBetaAuthority, routeClassmates, routeSchedule,
  routeCourses
];

async function routeApi(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const url = new URL(req.url, "http://localhost");
  const method = req.method || "GET";
  for (const route of routes) {
    const result = await route(req, res, url, method);
    if (result !== NEXT) return result;
  }
  return sendError(res, 404, "API route not found.");
}

function feedbackJson(req) {
  return /^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") &&
    (!req.headers.origin || req.headers.origin === new URL(appBaseUrl(req)).origin);
}

const server = http.createServer((req, res) => aiUsage.run(null, async () => {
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
}));

async function handleRequest(res, respond) {
  try { return await respond(); }
  catch (error) {
    const status = error.statusCode || 500;
    usage.failureKind(error);
    if (status === 500) console.error(error);
    if (res.headersSent) { usage.outcome(status); return res.end(); }
    if (error.code === "UPLOAD_STORAGE_LIMIT") return sendJson(res, status, { error: error.message, code: error.code, storage: error.storage });
    return sendError(res, status, error.message || "Server error.");
  }
}

staticAssets.prepare().then(() => server.listen(port, privateBeta ? "127.0.0.1" : undefined, () => {
  console.log(`StudyBridge cloud app running on http://localhost:${server.address().port}`);
  if (hostedBeta) void refreshBetaAccounts().catch(() => console.warn("Beta role refresh deferred until access."));
  void db.backfillMissingSbIds().catch(() => console.warn("Legacy SB ID backfill deferred; accounts can still receive an ID on access."));
  void classNoteImports.start().catch(() => console.warn("Classroom import recovery deferred."));
  scheduleLocalDatabaseBackups();
  void usage.started().catch(() => console.warn("Usage analytics initialization deferred."));
  mailbox.start();
  feedback.start();
  schedulePush.start();
  studyJobs.start();
  // Calendar lookup is demand-driven; saved schedule reminders remain automatic.
  void db.compactStudyMaterials().catch(() => console.warn("Private material compaction deferred; legacy data remains readable."));
})).catch((error) => { console.error("Static asset preparation failed:", error); process.exit(1); });

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  mailbox.stop();
  await feedback.stop();
  academicCalendars.stop();
  await schedulePush.stop();
  await studyJobs.stop();
  if (pendingStudyProviderRequests.size) {
    // Job cancellation can settle before the metered provider call releases
    // its reservations. Give those writes time to finish before restarting.
    await Promise.race([
      Promise.allSettled(pendingStudyProviderRequests),
      new Promise((resolve) => setTimeout(resolve, 5000).unref())
    ]);
  }
  server.close();
  server.closeAllConnections();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
