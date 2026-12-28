"use strict";
const crypto = require("crypto");
const { SESSION_TTL_MS, returningBrowserCookie, createSessionToken, hashPassword, hashToken, sessionCookie, verifyPassword } = require("../security");
const { embeddedImage } = require("../profile-media");
const { membershipTier } = require("../membership");
const learningStyle = require("../../shared/study").learningStyle;
const appearance = require("../../shared/presentation").appearance;
const { NEXT } = require("./dispatch");

function createAccountRoute({
  currentUser, sendError, sendJson, schedulePush, appBaseUrl, readJson, requireUser, db, usage,
  ownUserView, storageQuota, feedbackJson, validateInviteForRegistration, withEffectiveRole,
  accountSecurity, newPasswordError, accountPasswordAttempts, cleanProfile, isValidSbId
}) {
  return async function route(req, res, url, method) {
    if (url.pathname === "/api/push" || url.pathname === "/api/push/test" || url.pathname === "/api/push/time-zone") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "请先登录。");
      const csrfToken = hashToken(`schedule-push:${auth.tokenHash}`);
      const respond = (value) => sendJson(res, 200, { ...value, csrfToken }, { "cache-control": "private, no-store" });
      if (url.pathname === "/api/push" && method === "GET") return respond(await schedulePush.status(auth, url.searchParams.get("endpoint")));
      if (!["POST", "DELETE"].includes(method) || url.pathname !== "/api/push" && method !== "POST") return sendError(res, 405, "Method not allowed.");
      const supplied = String(req.headers["x-csrf-token"] || "");
      const origin = req.headers.origin;
      const allowedOrigin = new URL(appBaseUrl(req)).origin;
      if (!/^[a-f0-9]{64}$/.test(supplied) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken)) || origin && origin !== allowedOrigin) return sendError(res, 403, "请重新打开提醒设置。");
      const body = await readJson(req);
      if (body.userId !== auth.user.id) return sendError(res, 409, "登录状态已变更，请重新打开设置。");
      if (url.pathname === "/api/push/time-zone") return respond(await schedulePush.updateTimeZone(auth, body));
      if (url.pathname === "/api/push/test") return respond(await schedulePush.test(auth, body.endpoint));
      return respond(await (method === "DELETE" ? schedulePush.unsubscribe(auth, body.endpoint) : schedulePush.subscribe(auth, body)));
    }

    if (url.pathname === "/api/me/activity" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      await db.recordUserActivity(user.id);
      if (req.headers["x-studybridge-context"] === "student") usage.foreground();
      return sendJson(res, 200, { ok: true, userId: user.id, role: user.role, membershipTier: membershipTier(user) }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, { user: ownUserView(url, user) });
    }

    if (url.pathname === "/api/me/storage" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, { storage: (await storageQuota.current(user)).quota }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me/storage/request" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (!feedbackJson(req)) return sendError(res, 403, "请在当前网站申请加购空间。");
      const body = await readJson(req, 1024);
      if (body.actorId !== user.id) return sendError(res, 409, "登录账号已变更，请刷新后再试。");
      return sendJson(res, 200, { storage: await storageQuota.requestExtra(user) });
    }

    const imageMatch = url.pathname.match(/^\/api\/(?:me|classmates\/([^/]+))\/profile-images\/(avatar|cover)\/([a-f0-9]{24})$/);
    if (imageMatch && (method === "GET" || method === "HEAD")) {
      const user = await requireUser(req, res);
      if (!user) return;
      let owner = user;
      if (imageMatch[1]) {
        const chat = await db.getClassmate(user.id, imageMatch[1]);
        const peerId = chat?.userIds.find((id) => id !== user.id);
        owner = peerId ? await db.getUser(peerId) : null;
      }
      const image = owner && embeddedImage(owner, imageMatch[2]);
      if (!image || image.version !== imageMatch[3]) return sendError(res, 404, "Image not found.");
      const etag = '"' + image.version + '"';
      const headers = {
        "cache-control": "private, no-cache",
        etag,
        "content-type": image.type,
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'"
      };
      const tags = String(req.headers["if-none-match"] || "").split(",").map(tag => tag.trim().replace(/^W\//, ""));
      if (tags.includes(etag) || tags.includes("*")) { res.writeHead(304, headers); return res.end(); }
      const bytes = Buffer.from(image.base64, "base64");
      res.writeHead(200, { ...headers, "content-length": bytes.length });
      return res.end(method === "HEAD" ? undefined : bytes);
    }

    if (url.pathname === "/api/me/membership" && method === "GET") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      return sendJson(res, 200, { membership: { userId: auth.user.id, tier: membershipTier(auth.user), csrfToken: hashToken(`account-membership:${auth.tokenHash}`) } }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me/membership/redeem" && method === "POST") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      const expected = hashToken(`account-membership:${auth.tokenHash}`), csrf = String(req.headers["x-csrf-token"] || "");
      if (!/^[a-f0-9]{64}$/.test(csrf) || !crypto.timingSafeEqual(Buffer.from(csrf), Buffer.from(expected))
        || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return sendError(res, 403, "请重新打开账号设置后再试。");
      const body = await readJson(req);
      if (body.userId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请重新打开设置。");
      if (membershipTier(auth.user) !== "standard") return sendJson(res, 200, { user: ownUserView(url, auth.user), redeemed: false }, { "cache-control": "private, no-store" });
      if (typeof body.inviteCode !== "string" || !body.inviteCode.trim() || body.inviteCode.trim().length > 128) return sendError(res, 400, "请填写有效的邀请码（最多 128 个字符）。");
      let grant;
      try { grant = await validateInviteForRegistration(body.inviteCode, auth.user.email); }
      catch (error) {
        const fresh = await db.getUser(auth.user.id, { consistent: true });
        if (fresh && membershipTier(fresh) !== "standard") return sendJson(res, 200, { user: ownUserView(url, withEffectiveRole(fresh)), redeemed: false }, { "cache-control": "private, no-store" });
        return sendError(res, 400, "邀请码无效、已使用或已停用，请核对后重试。");
      }
      let result;
      try { result = await db.redeemMembershipInvite(auth.user.id, grant.invite); }
      catch (error) {
        if (error.statusCode === 403) return sendError(res, 403, "邀请码已使用或已停用，请核对后重试。");
        throw error;
      }
      return sendJson(res, 200, { user: ownUserView(url, withEffectiveRole(result.user)), redeemed: result.redeemed }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me/security" && method === "GET") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      return sendJson(res, 200, { security: accountSecurity(auth) }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me/password" && method === "POST") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      const security = accountSecurity(auth);
      const csrf = String(req.headers["x-csrf-token"] || "");
      if (!/^[a-f0-9]{64}$/.test(csrf) || !crypto.timingSafeEqual(Buffer.from(csrf), Buffer.from(security.csrfToken))
        || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
        return sendError(res, 403, "请重新打开账号安全后再试。");
      }
      const body = await readJson(req);
      if (body.userId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请重新打开设置。");
      const passwordError = newPasswordError(body);
      if (passwordError) return sendError(res, 400, passwordError);
      const time = Date.now();
      for (const [id, record] of accountPasswordAttempts) if (record.expires <= time) accountPasswordAttempts.delete(id);
      const attempts = accountPasswordAttempts.get(auth.user.id) || { count: 0, expires: time + 15 * 60 * 1000 };
      if (attempts.count + (attempts.pending || 0) >= 5) return sendError(res, 429, "当前密码验证次数过多，请 15 分钟后重试。");
      if (security.hasPassword) {
        // Reserve the attempt before yielding to asynchronous password work so
        // simultaneous requests cannot bypass the existing five-attempt guard.
        attempts.pending = (attempts.pending || 0) + 1;
        accountPasswordAttempts.set(auth.user.id, attempts);
        try {
          if (!await verifyPassword(body.currentPassword, auth.user.passwordHash)) {
            attempts.count++;
            return sendError(res, 400, "当前密码不正确。");
          }
        } finally {
          attempts.pending--;
        }
        if (await verifyPassword(body.password, auth.user.passwordHash)) return sendError(res, 400, "新密码不能与当前密码相同。");
      } else if (security.needsGoogleReauth) {
        return sendJson(res, 409, { error: "请先重新使用 Google 登录，再设置网站密码。", code: "GOOGLE_REAUTH_REQUIRED" });
      }
      const updated = await db.updatePassword(auth.user.id, auth.user.passwordHash, await hashPassword(body.password));
      const token = createSessionToken();
      await db.createSession({ tokenHash: hashToken(token), userId: updated.id,
        passwordVersion: updated.passwordVersion, expiresAt: Date.now() + SESSION_TTL_MS });
      await db.deleteSession(auth.tokenHash);
      accountPasswordAttempts.delete(updated.id);
      const nextAuth = { user: updated, tokenHash: hashToken(token), session: {} };
      return sendJson(res, 200, { security: accountSecurity(nextAuth) }, { "set-cookie": [sessionCookie(token), returningBrowserCookie()], "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/me/profile" && method === "PUT") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const name = String(body.name || "").trim().slice(0, 80);
      if (!name) return sendError(res, 400, "Name is required.");
      let profile;
      try { profile = cleanProfile({ ...body,
        campus: body.campus ?? (body.school === user.profile?.school ? user.profile?.campus : ""),
        faculty: body.faculty ?? (body.school === user.profile?.school ? user.profile?.faculty : "") }); } catch (error) { return sendError(res, 400, error.message); }
      if (profile.sbId != null && !isValidSbId(profile.sbId)) {
        return sendError(res, 400, "SB ID must be 1-8 letters or numbers (case-sensitive).");
      }
      try {
        const updated = await db.updateUser(user.id, { name, profile }, { mergeProfile: true });
        return sendJson(res, 200, { user: ownUserView(url, withEffectiveRole(updated)) });
      } catch (error) {
        return sendError(res, 409, error.message);
      }
    }

    if (url.pathname === "/api/me/appearance" && ["GET", "PUT"].includes(method)) {
      const user = await requireUser(req, res);
      if (!user) return;
      if (method === "GET") return sendJson(res, 200, { appearance: appearance.normalize(await db.getUserAppearance(user.id)) });
      const body = await readJson(req);
      if (!appearance.isValid(body)) return sendError(res, 400, "Please choose an available logo, interface theme and display mode.");
      await db.setUserAppearance(user.id, appearance.normalize(body));
      return sendJson(res, 200, { appearance: appearance.normalize(body) });
    }

    if (url.pathname === "/api/me/preferences" && method === "PUT") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const preferences = learningStyle.normalize(body);
      const updated = await db.updateUser(user.id, { preferences });
      return sendJson(res, 200, { user: ownUserView(url, withEffectiveRole(updated)) });
    }
    return NEXT;
  };
}

module.exports = { createAccountRoute };
