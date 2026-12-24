"use strict";

const crypto = require("crypto");
const path = require("path");
const coAdminPlus = require("../coadmin-plus");
const { createId, hashPassword, hashToken, normalizeEmail, publicUser } = require("../security");
const { validEmail } = require("../email-verification");
const { membershipTier } = require("../membership");
const { inviteRole } = require("../account-roles");
const { STEPS, reportWindow, summarize, overview: usageOverview } = require("../usage-analytics");
const NEXT = require("./next");

module.exports = function createAdminRoutes({
  adminEmails, aiCosts, aiHealthStatus, alipay, allowEmailCodeFallback, autoSyncStatusClean,
  createInviteCode, createTemporaryPassword, databaseStatusClean, db, emailDeliveryConfigured, feedback,
  feedbackJson, fileIsoTime, googleAuthEnabled, googleClientId, googleClientSecret, googleRedirectUri,
  hostedBeta, isResetRequest, lastAiCompletion, localBackupStatusClean, nodemailer, packageVersion,
  privateBeta, publicInvite, publicResetRequest, readJson, requireAdmin, requireAdminSession,
  requireEmailVerification, requireUser, sendError, sendJson, serverStartedAt, storageQuota, usage,
  withEffectiveRole, appRoot
}) {
  return async function routeAdmin(req, res, url, method) {
    if (url.pathname === "/api/feedback" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (!feedbackJson(req)) return sendError(res, 403, "请在当前网站提交问题反馈。");
      return sendJson(res, 201, await feedback.submit(user, await readJson(req, 8192), req.headers["user-agent"]));
    }

    const feedbackIssue = url.pathname.match(/^\/api\/admin\/feedback\/([^/]{1,100})$/);
    if ((url.pathname === "/api/admin/feedback" && method === "GET") || (feedbackIssue && ["GET", "PATCH"].includes(method))) {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      if (!feedbackIssue) return sendJson(res, 200, await feedback.list(url.searchParams.get("before") || ""));
      let id;
      try { id = decodeURIComponent(feedbackIssue[1]); } catch { return sendError(res, 400, "无效的反馈编号。"); }
      if (method === "GET") {
        const issue = await feedback.get(id);
        return issue ? sendJson(res, 200, { issue }) : sendError(res, 404, "问题反馈不存在。");
      }
      if (!feedbackJson(req)) return sendError(res, 403, "请在当前网站管理问题反馈。");
      const body = await readJson(req, 2048);
      if (body?.actorId !== auth.user.id) return sendError(res, 409, "登录账号已改变，请重新打开开发者端。");
      return sendJson(res, 200, { issue: await feedback.update(id, body.action, auth.user) });
    }

    if (method === "GET" && url.pathname === "/api/admin/ai-costs") {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      return sendJson(res, 200, await aiCosts.periodReport(url.searchParams.get("period") || "7"));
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
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      const period = url.searchParams.get("days") ?? "7";
      if (!["7", "30"].includes(period)) return sendError(res, 400, "Choose a 7-day or 30-day range.");
      const window = reportWindow(Number(period), await usage.started());
      if (!userUsage) {
        const [rows, users] = await Promise.all([db.listUsageDays(window.calendar), db.listUsers()]);
        return sendJson(res, 200, usageOverview(rows, users, window));
      }
      const id = userUsage[1], target = await db.getUser(id);
      if (!target) return sendError(res, 404, "Account not found.");
      const [rows, steps, activity, paidMembershipExpiresAt] = await Promise.all([
        db.listUsageDays(window.calendar, id), db.getUsageSteps(id), db.getUserActivity(id), alipay.entitlement(id)
      ]);
      const totals = summarize(rows);
      const lastSeenAt = [activity?.lastSeenAt, totals.lastActiveAt].filter(Boolean).sort().at(-1) || null;
      console.info(JSON.stringify({ event: "admin-user-usage-read", actorId: auth.user.id, userId: id, days: window.days }));
      return sendJson(res, 200, {
        ...window, ...totals, aiCosts: await aiCosts.report(window.from, window.through, id),
        user: { name: target.name, createdAt: target.createdAt, membershipTier: membershipTier({ ...withEffectiveRole(target), paidMembershipExpiresAt }), lastSeenAt },
        steps: STEPS.map((key) => ({ key, at: steps[key] || null })),
        errors: rows.flatMap((row) => row.errors).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12)
      });
    }

    if (url.pathname === "/api/admin/overview" && method === "GET") {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      const admin = auth.user;
      const [users, invites, activity] = await Promise.all([db.listUsers(), db.listInvites(), db.listUserActivity()]);
      const lastSeenByUser = new Map(activity.map((item) => [item.userId, item.lastSeenAt]));
      const usersWithStats = await Promise.all(
        users.map(user => withEffectiveRole(user)).map(async (user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          membershipTier: membershipTier(user),
          inviteCode: user.inviteCode || "",
          createdAt: user.createdAt,
          lastSeenAt: lastSeenByUser.get(user.id) || null,
          stats: await db.getUserStats(user.id)
        }))
      );
      const resetRequests = invites.filter(isResetRequest).map(publicResetRequest);
      return sendJson(res, 200, {
        users: usersWithStats,
        invites: invites.filter((invite) => !isResetRequest(invite)).map(publicInvite),
        resetRequests,
        creator: publicUser(admin),
        ...(privateBeta && process.env.BETA_ROLE_ORIGIN ? { accountManagementUrl: new URL("/app", process.env.BETA_ROLE_ORIGIN).href } : {}),
        membershipCsrfToken: hashToken(`admin-membership:${auth.tokenHash}`)
      }, { "cache-control": "private, no-store" });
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
        ai: { ...ai, lastRequest: lastAiCompletion() },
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

    const membershipMatch = url.pathname.match(/^\/api\/admin\/users\/([\w-]{1,100})\/membership$/);
    if (membershipMatch && method === "PATCH") {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      const expected = hashToken(`admin-membership:${auth.tokenHash}`), csrf = String(req.headers["x-csrf-token"] || "");
      if (!/^[a-f0-9]{64}$/.test(csrf) || !crypto.timingSafeEqual(Buffer.from(csrf), Buffer.from(expected))
        || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return sendError(res, 403, "请刷新开发者端后再试。");
      const body = await readJson(req);
      if (body.actorId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请刷新后再试。");
      if (hostedBeta) {
        return sendError(res, 403, "请在主站开发者端管理用户身份。");
      }
      const result = Object.hasOwn(body, "accessLevel")
        ? await db.setUserAccess(membershipMatch[1], body.accessLevel, auth.user.id, body.expectedLevel, adminEmails())
        : await db.setUserMembership(membershipMatch[1], body.membershipTier, auth.user.id, body.expectedTier, adminEmails());
      return sendJson(res, 200, { user: publicUser(withEffectiveRole(result.user)), changed: result.changed }, { "cache-control": "private, no-store" });
    }

    const directPlus = url.pathname === "/api/admin/plus-grants" && method === "POST";
    if (directPlus || url.pathname === "/api/admin/invites" && ["GET", "POST"].includes(method)) {
      const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
      if (!auth) return;
      const { user } = auth;
      const coAdmin = user.role === "co-admin";
      const csrfToken = hashToken(`admin-invites:${auth.tokenHash}`);
      const headers = { "cache-control": "private, no-store" };
      const mainGrantUrl = coAdmin && hostedBeta ? new URL("/app?page=admin", process.env.BETA_ROLE_ORIGIN).href : null;
      if (directPlus && !coAdmin) return sendError(res, 403, "仅 Co-admin 可以使用该名额。");
      if (method === "GET") {
        const records = await db.listInvites();
        const invites = records
          .filter((invite) => !isResetRequest(invite) && (!coAdmin || invite.createdBy === user.id && inviteRole(invite) === "student"))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .map(publicInvite);
        const limits = mainGrantUrl ? { mainGrantUrl } : coAdmin ? { quota: await coAdminPlus.quota(db, user.id, records) } : {};
        return sendJson(res, 200, { invites, csrfToken, actorId: user.id, ...limits }, headers);
      }
      if (coAdmin) {
        const supplied = String(req.headers["x-csrf-token"] || "");
        if (!feedbackJson(req) || !/^[a-f0-9]{64}$/.test(supplied) ||
            !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken))) {
          return sendError(res, 403, "请刷新邀请码页面后再试。");
        }
      }
      const body = await readJson(req, 16 * 1024);
      if (coAdmin && body.actorId !== user.id) return sendError(res, 409, "登录账号已变更，请刷新后再试。");
      if (String(body.role || "").trim().toLowerCase() === "pro") return sendError(res, 403, "Pro 身份仅可在开发者端手动分配。");
      const role = inviteRole({ role: body.role });
      if (coAdmin && role !== "student") return sendError(res, 403, "只能生成 Plus 用户邀请码。");
      if (mainGrantUrl) return sendError(res, 403, "请前往主站发放 Plus 名额。");
      const invitation = {
        id: createId("invite"),
        code: createInviteCode(role),
        label: String(body.label || "Friend invite").trim().slice(0, 80),
        role,
        maxUses: 1,
        createdBy: user.id
      };
      if (coAdmin) {
        const requestId = body.requestId ?? crypto.randomUUID();
        if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)) return sendError(res, 400, "操作编号无效。");
        const command = { actorId: user.id, requestId, expectedMonth: body.month, creators: adminEmails() };
        if (directPlus) {
          if (Object.keys(body).some(key => !["actorId", "requestId", "month", "email"].includes(key))) return sendError(res, 400, "此入口仅可升级为 Plus。");
          const email = normalizeEmail(body.email);
          if (!validEmail(email)) return sendError(res, 400, "请输入已注册账号的邮箱。");
          const target = await db.findUserByEmail(email, { consistent: true });
          if (!target) return sendError(res, 400, "该账号无法通过此入口升级。");
          const { changed, quota } = await coAdminPlus.grant(db, { ...command, targetId: target.id });
          return sendJson(res, 200, { changed, quota }, headers);
        }
        const { invite, quota } = await coAdminPlus.grant(db, { ...command, invite: invitation });
        return sendJson(res, 201, { invite: publicInvite(invite), quota }, headers);
      }
      const invite = await db.createInvite(invitation);
      return sendJson(res, 201, { invite: publicInvite(invite) }, headers);
    }

    const resetMatch = url.pathname.match(/^\/api\/admin\/password-resets\/([^/]+)$/);
    if (resetMatch && method === "POST") {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const request = (await db.listInvites()).find((item) => item.id === resetMatch[1] && isResetRequest(item));
      if (!request) return sendError(res, 404, "Password reset request not found.");
      if ((request.status || "pending") !== "pending") return sendError(res, 400, "This request has already been completed.");
      const user = request.userId ? await db.getUser(request.userId) : await db.findUserByEmail(request.email);
      if (!user) return sendError(res, 404, "Student account not found.");
      const temporaryPassword = createTemporaryPassword();
      await db.updatePassword(user.id, user.passwordHash, await hashPassword(temporaryPassword));
      const updated = await db.updateInvite(request.id, {
        active: false,
        status: "completed",
        completedAt: new Date().toISOString(),
        completedBy: admin.id
      });
      return sendJson(res, 200, { temporaryPassword, resetRequest: publicResetRequest(updated || request) });
    }

    const inviteMatch = url.pathname.match(/^\/api\/admin\/invites\/([^/]+)$/);
    if (inviteMatch && method === "DELETE") {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const invite = await db.deleteInvite(inviteMatch[1]);
      if (!invite) return sendError(res, 404, "Invitation code not found.");
      return sendJson(res, 200, { deleted: true, id: invite.id });
    }
    if (inviteMatch && method === "PATCH") {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const invite = await db.updateInvite(inviteMatch[1], { active: Boolean(body.active) });
      if (!invite) return sendError(res, 404, "Invitation code not found.");
      return sendJson(res, 200, { invite: publicInvite(invite) });
    }

    return NEXT;
  };
};
