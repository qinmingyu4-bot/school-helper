"use strict";
const path = require("path");
const { hashToken } = require("../security");
const { NEXT } = require("./dispatch");

function createAdminRoute({
  adminReports, requireAdminSession, sendJson, storageQuota, feedbackJson, sendError, readJson, db,
  serverMonitor, requireAdmin, aiHealthStatus, packageVersion, serverStartedAt, fileIsoTime,
  databaseStatusClean, localBackupStatusClean, getLastAiRequest, googleAuthEnabled, googleClientId,
  googleClientSecret, googleRedirectUri, requireEmailVerification, allowEmailCodeFallback,
  emailDeliveryConfigured, nodemailer, autoSyncStatusClean, handleAdminAccounts, appRoot
}) {
  return async function route(req, res, url, method) {
    if (url.pathname === "/api/feedback" && method === "POST") {
      return adminReports.submit(req, res);
    }

    const feedbackIssue = url.pathname.match(/^\/api\/admin\/feedback\/([^/]{1,100})$/);
    if ((url.pathname === "/api/admin/feedback" && method === "GET") || (feedbackIssue && ["GET", "PATCH"].includes(method))) {
      return adminReports.inbox(req, res, url, feedbackIssue?.[1]);
    }

    if (method === "GET" && url.pathname === "/api/admin/ai-costs") {
      return adminReports.costs(req, res, url);
    }

    if (method === "GET" && url.pathname === "/api/admin/storage") {
      if (!await requireAdminSession(req, res)) return;
      return sendJson(res, 200, await storageQuota.overview(), { "cache-control": "private, no-store" });
    }

    const storageGrant = url.pathname.match(/^\/api\/admin\/users\/([\w-]{1,100})\/storage\/grant$/);
    if (storageGrant && method === "POST") {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      if (!feedbackJson(req) || req.headers["x-csrf-token"] !== hashToken("admin-membership:" + auth.tokenHash)) {
        return sendError(res, 403, "请在当前网站管理上传空间。");
      }
      const body = await readJson(req, 1024);
      if (body.actorId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请刷新后再试。");
      const target = await db.getUser(storageGrant[1], { consistent: true });
      if (!target) return sendError(res, 404, "Account not found.");
      await storageQuota.grantExtra(target, body.requestId);
      return sendJson(res, 200, { ok: true });
    }

    const userUsage = url.pathname.match(/^\/api\/admin\/users\/([\w-]{1,100})\/usage$/);
    if (method === "GET" && (url.pathname === "/api/admin/usage" || userUsage)) {
      return adminReports.report(req, res, url, userUsage?.[1]);
    }

    if (url.pathname === "/api/admin/server-monitor" && method === "GET") {
      if (!await requireAdminSession(req, res)) return;
      const report = serverMonitor.report(Number(url.searchParams.get("minutes")));
      return sendJson(res, report ? 200 : 503, report || { error: "No recent samples" }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/admin/system-status" && method === "GET") {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const ai = await aiHealthStatus(url.searchParams.get("probe") === "1");
      return sendJson(res, 200, {
        version: {
          app: packageVersion(),
          node: process.version,
          environment: process.env.NODE_ENV || "development"
        },
        deploy: {
          serverStartedAt,
          lastCodeUpdateAt: fileIsoTime(path.join(appRoot, "server.js"))
        },
        database: await databaseStatusClean(),
        backup: await localBackupStatusClean(),
        ai: { ...ai, lastRequest: getLastAiRequest() },
        google: {
          enabled: googleAuthEnabled(),
          clientIdConfigured: Boolean(googleClientId),
          clientSecretConfigured: Boolean(googleClientSecret),
          redirectUri: googleRedirectUri(req)
        },
        email: {
          verificationRequired: requireEmailVerification,
          fallbackAllowed: allowEmailCodeFallback,
          sendingConfigured: emailDeliveryConfigured(),
          senderInstalled: Boolean(nodemailer)
        },
        autoSync: autoSyncStatusClean()
      });
    }

    if (url.pathname.startsWith("/api/admin/")) return handleAdminAccounts(req, res, url, method);
    return NEXT;
  };
}

module.exports = { createAdminRoute };
