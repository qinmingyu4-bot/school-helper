"use strict";
const crypto = require("node:crypto");
const { publicUser, createId, hashToken, normalizeEmail } = require("./security");
const { validEmail } = require("./email-verification");
const { inviteRole } = require("./account-roles");
const { membershipTier } = require("./membership");
const { isResetRequest, completeManualReset } = require("./manual-password-reset");

function createInviteCode(role) {
  const prefix = role === "co-admin" ? "SB-A" : "SB-U";
  return `${prefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function publicInvite(invite) {
  return {
    id: invite.id,
    code: invite.code,
    label: invite.label || "",
    maxUses: 1,
    uses: Math.max(Number(invite.uses || 0), invite.usedBy?.length || 0),
    active: invite.active !== false,
    role: inviteRole(invite),
    createdAt: invite.createdAt,
    updatedAt: invite.updatedAt
  };
}

function publicResetRequest(request) {
  return {
    id: request.id,
    email: request.email || "",
    name: request.requestName || request.label || "Student",
    userId: request.userId || "",
    status: request.status || (request.active === false ? "completed" : "pending"),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    completedAt: request.completedAt || ""
  };
}

async function accountStats(db, users) {
  if (db.dynamo) return Promise.all(users.map(user => db.getUserStats(user.id)));
  return db.local.read(state => {
    const stats = new Map(users.map(user => [user.id, { courses: 0, documents: 0, messages: 0 }]));
    for (const table of ["courses", "documents", "messages"]) {
      for (const row of Object.values(state[table] || {})) {
        const counts = stats.get(row?.userId);
        if (counts) counts[table]++;
      }
    }
    return users.map(user => stats.get(user.id));
  });
}

function createAdminAccountsApi({
  db, requireAdminSession, requireAdmin, withEffectiveRole, adminEmails, hostedBeta, privateBeta,
  readJson, sendJson, sendError, feedbackJson, appBaseUrl, teamWorkspace, coAdminPlus = require("./coadmin-plus")
}) {
  const readAudience = require("./admin-audience").createAudienceReader(db);

  // Legacy creator clients omit actorId. A supplied id must match the
  // authenticated session, including after a tab or account change.
  async function readAdminCommand(req, res, actor, requireActor = false) {
    if (req.headers["sec-fetch-site"] === "cross-site" ||
        (req.headers.origin && req.headers.origin !== new URL(appBaseUrl(req)).origin)) {
      sendError(res, 403, "请从本站提交操作。");
      return null;
    }
    const body = await readJson(req, 16 * 1024);
    if ((requireActor || Object.hasOwn(body, "actorId")) && body.actorId !== actor.id) {
      sendError(res, 409, "登录账号已变更，请刷新后再试。");
      return null;
    }
    return body;
  }

  return async function handleAdminAccounts(req, res, url, method) {
    if (url.pathname === "/api/admin/audience" && method === "GET") {
      if (!await requireAdminSession(req, res)) return;
      const { online, ...totals } = await readAudience();
      return sendJson(res, 200, url.searchParams.get("view") === "online" ? { now: totals.now, online } : totals,
        { "cache-control": "private, no-store" });
    }
    if (url.pathname === "/api/admin/overview" && method === "GET") {
      const auth = await requireAdminSession(req, res);
      if (!auth) return;
      const admin = auth.user;
      const [users, invites, activity] = await Promise.all([db.listUsers(), db.listInvites(), db.listUserActivity()]);
      const lastSeenByUser = new Map(activity.map((item) => [item.userId, item.lastSeenAt]));
      const stats = await accountStats(db, users);
      const usersWithStats = users.map(user => withEffectiveRole(user)).map((user, index) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        membershipTier: membershipTier(user),
        inviteCode: user.inviteCode || "",
        createdAt: user.createdAt,
        lastSeenAt: lastSeenByUser.get(user.id) || null,
        stats: stats[index]
      }));
      const resetRequests = invites.filter(isResetRequest).map(publicResetRequest);
      return sendJson(res, 200, {
        users: usersWithStats,
        invites: invites.filter((invite) => !isResetRequest(invite)).map(publicInvite),
        resetRequests,
        creator: publicUser(admin),
        ...(privateBeta && process.env.BETA_ROLE_ORIGIN ? { accountManagementUrl: new URL("/app?page=admin&section=users", process.env.BETA_ROLE_ORIGIN).href } : {}),
        membershipCsrfToken: hashToken(`admin-membership:${auth.tokenHash}`)
      }, { "cache-control": "private, no-store" });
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

    if (url.pathname === "/api/admin/membership-gifts" && ["GET", "POST"].includes(method)) {
      const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
      if (!auth) return;
      const { id: actorId, role } = auth.user;
      // Retain the existing permission key and the shared legacy grant ledger.
      if (role === "co-admin" && !await teamWorkspace.allowed(auth.user, "invites")) {
        return sendError(res, 403, "会员赠送权限已关闭。");
      }
      const headers = { "cache-control": "private, no-store" };
      if (hostedBeta) {
        if (method !== "GET") return sendError(res, 403, "请在主站赠送会员。");
        const mainGrantUrl = new URL("/app?page=admin&section=gifts", process.env.BETA_ROLE_ORIGIN).href;
        return sendJson(res, 200, { actorId, mainGrantUrl }, headers);
      }
      const csrfToken = hashToken(`membership-gifts:${auth.tokenHash}`);
      if (method === "GET") {
        const quota = role === "admin" ? null : await coAdminPlus.quota(db, actorId, await db.listInvites());
        const history = await coAdminPlus.history(db, actorId);
        return sendJson(res, 200, { actorId, csrfToken, quota, history }, headers);
      }
      if (!feedbackJson(req) || req.headers["x-csrf-token"] !== csrfToken) {
        return sendError(res, 403, "请刷新会员赠送页面后再试。");
      }
      const body = await readAdminCommand(req, res, auth.user, true);
      if (!body) return;
      if (Object.keys(body).some(k => !["actorId","requestId","month","identifier"].includes(k)) ||
          typeof body.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(body.requestId) ||
          typeof body.identifier !== "string" || body.identifier.length > 254 ||
          (role === "co-admin" && (typeof body.month !== "string" || !/^\d{4}-\d{2}$/.test(body.month)))) {
        return sendError(res, 400, "请核对赠送信息。");
      }
      const value = body.identifier.trim(), email = value.includes("@") && !value.startsWith("@");
      const identifier = email ? normalizeEmail(value) : value.replace(/^@/, "");
      if (email ? !validEmail(identifier) : !/^[a-zA-Z0-9]{1,8}$/.test(identifier)) {
        return sendError(res, 400, "请输入已注册账号的邮箱或 SB ID。");
      }
      const target = email ? await db.findUserByEmail(identifier, { consistent: true })
        : await db.findUserBySbId(identifier, { forLogin: true });
      if (!target) return sendError(res, 400, "该账号无法通过此入口升级。");
      const { changed, quota } = await coAdminPlus.grant(db, {
        actorId, creators: adminEmails(), requestId: body.requestId, expectedMonth: body.month,
        targetId: target.id, gift: { role, identifier }
      });
      return sendJson(res, 200, { changed, quota, history: await coAdminPlus.history(db, actorId) }, headers);
    }

    const directPlus = url.pathname === "/api/admin/plus-grants" && method === "POST";
    if (directPlus || url.pathname === "/api/admin/invites" && ["GET", "POST"].includes(method)) {
      const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
      if (!auth) return;
      const { user } = auth;
      const coAdmin = user.role === "co-admin";
      if (coAdmin && teamWorkspace && !await teamWorkspace.allowed(user, "invites")) {
        return sendError(res, 403, "Invitation access is disabled.");
      }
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
      const body = await readAdminCommand(req, res, user, coAdmin);
      if (!body) return;
      if (String(body.role || "").trim().toLowerCase() === "pro") return sendError(res, 403, "Pro 身份仅可在开发者端手动分配。");
      const role = inviteRole({ role: body.role });
      if (coAdmin && role !== "student") return sendError(res, 403, "只能生成 Plus 用户邀请码。");
      if (mainGrantUrl) return sendError(res, 403, "请前往主站发放 Plus 名额。");
      const invitation = () => ({
        id: createId("invite"),
        code: createInviteCode(role),
        label: String(body.label || "Friend invite").trim().slice(0, 80),
        role,
        maxUses: 1,
        createdBy: user.id
      });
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
        const { invite, quota } = await coAdminPlus.grant(db, { ...command, invite: invitation() });
        return sendJson(res, 201, { invite: publicInvite(invite), quota }, headers);
      }
      const invite = await db.createInvite(invitation());
      return sendJson(res, 201, { invite: publicInvite(invite) }, headers);
    }

    const resetMatch = url.pathname.match(/^\/api\/admin\/password-resets\/([^/]+)$/);
    if (resetMatch && method === "POST") {
      const admin = await requireAdmin(req, res);
      if (!admin || !await readAdminCommand(req, res, admin)) return;
      const { temporaryPassword, request } = await completeManualReset(db, resetMatch[1], admin.id);
      return sendJson(res, 200, { temporaryPassword, resetRequest: publicResetRequest(request) }, { "cache-control": "private, no-store" });
    }

    const inviteMatch = url.pathname.match(/^\/api\/admin\/invites\/([^/]+)$/);
    if (inviteMatch && (method === "DELETE" || method === "PATCH")) {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readAdminCommand(req, res, admin);
      if (!body) return;
      const id = inviteMatch[1];
      const invite = method === "DELETE" ? await db.deleteInvite(id) : await db.updateInvite(id, { active: Boolean(body.active) });
      if (!invite) return sendError(res, 404, "Invitation code not found.");
      return sendJson(res, 200, method === "DELETE" ? { deleted: true, id: invite.id } : { invite: publicInvite(invite) });
    }
    return sendError(res, 404, "API route not found.");
  };
}

module.exports = { createAdminAccountsApi };
