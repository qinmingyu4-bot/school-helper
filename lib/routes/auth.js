"use strict";

const crypto = require("crypto");
const wechatLogin = require("../wechat-login");
const { SESSION_TTL_MS, clearSessionCookie, returningBrowserCookie, createId, createSessionToken, hashPassword,
  hashToken, normalizeEmail, sessionCookie, verifyPassword } = require("../security");
const { validEmail } = require("../email-verification");
const { clientAddress } = require("../login-attempts");
const { startGoogleOAuth } = require("../google-oauth");
const NEXT = require("./next");

module.exports = function createAuthRoutes({
  appBaseUrl, authRedirect, classmateStreams, currentUser, db, emailDeliveryConfigured, googleAuthEnabled,
  googleClientId, googleRedirectUri, hostedBeta, isResetRequest, issueEmailCode, loginAttempts,
  normalizeInviteCode, ownUserView, passwordResetBinding, readJson, requireEmailVerification,
  resetEmailRequests, routeWechat, schedulePush, sendError, sendJson, sendRedirect, signInWithGoogle,
  signupRole, validateInviteForRegistration, validatePassword, validatePasswordPair, verificationPolicy,
  verifyEmailCode, withEffectiveRole
}) {
  return async function routeAuth(req, res, url, method) {
    if (["/api/auth/wechat/start", "/api/auth/wechat/callback", "/api/me/wechat/email-code", "/api/me/wechat/email"].includes(url.pathname)) {
      return routeWechat(req, res, url);
    }

    if (url.pathname === "/api/auth/config" && method === "GET") {
      return sendJson(res, 200, { wechatEnabled: Boolean(wechatLogin.configuration(req)), emailVerificationRequired: requireEmailVerification, inviteRequired: false, inviteGrantsPlus: true, resendAfter: verificationPolicy.resendSeconds, expiresIn: verificationPolicy.ttlMs / 1000 });
    }

    if (url.pathname === "/api/auth/google/config" && method === "GET") {
      return sendJson(res, 200, { enabled: googleAuthEnabled() });
    }

    if (url.pathname === "/api/auth/google/start" && method === "GET") {
      if (!googleAuthEnabled()) {
        return sendRedirect(res, authRedirect(req, { authError: "Google login is not configured yet." }));
      }
      const mode = url.searchParams.get("mode") === "register" ? "register" : "login";
      const inviteCode = normalizeInviteCode(url.searchParams.get("inviteCode"));
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      const oauth = startGoogleOAuth({ mode, inviteCode, target: Object.fromEntries(url.searchParams) });
      authUrl.searchParams.set("client_id", googleClientId);
      authUrl.searchParams.set("redirect_uri", googleRedirectUri(req));
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("prompt", "select_account");
      authUrl.searchParams.set("state", oauth.state);
      authUrl.searchParams.set("code_challenge", oauth.codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      return sendRedirect(res, authUrl.toString(), { "set-cookie": oauth.cookie });
    }

    if (url.pathname === "/api/auth/google/callback" && method === "GET") {
      return signInWithGoogle(req, res, url);
    }

    if (url.pathname === "/api/auth/send-verification" && method === "POST") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      if (req.betaEmail && email !== req.betaEmail) return sendError(res, 403, "请使用通过内测验证的邮箱。");
      if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
      if (await db.findUserByEmail(email)) return sendError(res, 409, "This email is already registered.");
      try {
        await validateInviteForRegistration(body.inviteCode, email);
        const verification = requireEmailVerification ? await issueEmailCode(email, "register") : { sent: false };
        return sendJson(res, 200, {
          ok: true,
          message: verification.message || (verification.sent ? "验证码已发送，请查看邮箱（包括垃圾邮件）。" : "当前注册无需邮箱验证码。"),
          emailCode: verification.fallbackCode || "",
          resendAfter: verification.resendAfter || 0,
          expiresIn: verification.expiresIn || 0,
          emailDelivery: verification.sent ? "email" : verification.fallbackCode ? "page" : "disabled"
        });
      } catch (error) {
        if (error.retryAfter) res.setHeader("retry-after", String(error.retryAfter));
        return sendError(res, error.status || 400, error.message);
      }
    }

    if (url.pathname === "/api/auth/request-manual-reset" && method === "POST") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
      const user = await db.findUserByEmail(email);
      if (user) {
        const existingRequests = (await db.listInvites()).filter(
          (item) => isResetRequest(item) && item.email === email && (item.status || "pending") === "pending"
        );
        if (!existingRequests.length) {
          await db.createInvite({
            id: createId("reset"),
            code: `RESET-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
            kind: "passwordReset",
            label: `Password reset for ${user.name}`,
            email,
            userId: user.id,
            requestName: user.name,
            status: "pending",
            maxUses: 1,
            createdBy: "student-request"
          });
        }
      }
      return sendJson(res, 200, {
        ok: true,
        message: "如果这个邮箱已经注册，创作者会在开发者端看到重置申请。请联系创作者领取临时密码。"
      });
    }

    if (url.pathname === "/api/auth/request-password-reset" && method === "POST") {
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
        return sendError(res, 415, "Please submit JSON.");
      }
      const body = await readJson(req, 16 * 1024);
      const email = normalizeEmail(typeof body.email === "string" ? body.email : "");
      if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
      if (!emailDeliveryConfigured()) return sendError(res, 503, "验证码邮件暂时无法发送，请稍后重试或联系管理员。");
      const attempt = resetEmailRequests.begin("", clientAddress(req));
      if (!attempt.allowed) return sendJson(res, attempt.status, {
        error: "验证码发送请求过于频繁，请稍后再试。"
      }, { "retry-after": String(attempt.retryAfter) });

      // Respond independently of account lookup and SMTP to avoid disclosing registered addresses.
      void db.findUserByEmail(email, { consistent: true })
        .then((user) => user && issueEmailCode(email, "password-reset", passwordResetBinding(user)))
        .catch((error) => { if (error.status !== 429) console.warn("Password reset email delivery failed."); })
        .finally(() => attempt.finish("failure"));
      return sendJson(res, 200, {
        ok: true, resendAfter: verificationPolicy.resendSeconds, expiresIn: verificationPolicy.ttlMs / 1000
      }, { "cache-control": "no-store" });
    }

    if (url.pathname === "/api/auth/reset-password" && method === "POST") {
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
        return sendError(res, 415, "Please submit JSON.");
      }
      const body = await readJson(req, 16 * 1024);
      const email = normalizeEmail(typeof body.email === "string" ? body.email : "");
      if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
      if (!validatePassword(body.password) || body.password.length > 128) return sendError(res, 400, "新密码需要 8–128 个字符。");
      if (body.password !== body.passwordConfirm) return sendError(res, 400, "两次输入的新密码不一致。");

      const invalidCode = () => sendError(res, 400, "验证码无效或已过期，请检查或重新发送。");
      const user = await db.findUserByEmail(email, { consistent: true });
      if (!user) return invalidCode();
      try {
        await verifyEmailCode(email, "password-reset", typeof body.emailCode === "string" ? body.emailCode : "", {
          binding: passwordResetBinding(user),
          consume: async () => {
            if (await verifyPassword(body.password, user.passwordHash)) {
              throw Object.assign(new Error("新密码不能与当前密码相同。"), { statusCode: 400 });
            }
            // The same conditional write replaces the password, revokes sessions and invalidates this code.
            await db.updatePassword(user.id, user.passwordHash, await hashPassword(body.password));
          }
        });
      } catch (error) {
        if (error.status === 400) return invalidCode();
        if (error.statusCode === 409) return sendError(res, 409, "密码重置发生冲突，请重新发送验证码。");
        throw error;
      }
      return sendJson(res, 200, { ok: true }, { "cache-control": "no-store" });
    }

    if (url.pathname === "/api/auth/register" && method === "POST") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      if (req.betaEmail && email !== req.betaEmail) return sendError(res, 403, "请使用通过内测验证的邮箱。");
      const name = String(body.name || "").trim().slice(0, 80);
      try {
        validatePasswordPair(body.password, body.passwordConfirm);
      } catch (error) {
        return sendError(res, 400, error.message);
      }
      if (!name || !validEmail(email)) {
        return sendError(res, 400, "Please provide name and valid email.");
      }
      if (await db.findUserByEmail(email)) return sendError(res, 409, "This email is already registered.");

      let inviteGrant, passwordHash;
      try {
        inviteGrant = await validateInviteForRegistration(body.inviteCode, email);
        passwordHash = await hashPassword(body.password);
        if (requireEmailVerification) await verifyEmailCode(email, "register", body.emailCode);
      } catch (error) {
        return sendError(res, error.statusCode || 403, error.message);
      }

      const user = await db.createUser({
        id: createId("user"),
        name,
        email,
        passwordHash,
        role: hostedBeta ? req.betaAccess.role : await signupRole(email, inviteGrant.invite),
        inviteCode: inviteGrant.code || inviteGrant.invite?.code || "",
        inviteId: inviteGrant.invite?.id || "",
        profile: {
          avatarUrl: "",
          backgroundUrl: "",
          school: ""
        },
        preferences: {
          englishTerms: true,
          englishAnswers: false,
          chineseExplanations: false,
          customInstruction: ""
        }
      }, inviteGrant.invite, hostedBeta ? req.betaAccess : null);

      const token = createSessionToken();
      await db.createSession({ tokenHash: hashToken(token), userId: user.id, passwordVersion: Number(user.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
      return sendJson(res, 201, { user: ownUserView(url, withEffectiveRole(user, req.betaAccess)) }, { "set-cookie": [sessionCookie(token), returningBrowserCookie()] });
    }

    if (url.pathname === "/api/auth/login" && method === "POST") {
      const body = await readJson(req, 16 * 1024);
      const supplied = body.identifier ?? body.email;
      const identifier = typeof supplied === "string" ? supplied.trim() : "";
      const byEmail = identifier.includes("@");
      const email = byEmail ? normalizeEmail(identifier) : "";
      if (byEmail && req.betaEmail && email !== req.betaEmail) return sendError(res, 403, "请使用通过内测验证的邮箱。");
      const sbUser = !byEmail && identifier && identifier.length <= 64
        ? await db.findUserBySbId(identifier, { forLogin: true }) : null;
      // Both identifiers consume the same password-attempt budget for an account.
      const limitKey = byEmail ? email : sbUser?.email || sbUser?.id || `sb:${identifier.slice(0, 64)}`;
      const attempt = loginAttempts.begin(limitKey, clientAddress(req));
      if (!attempt.allowed) return sendJson(res, attempt.status, {
        error: attempt.status === 429 ? "登录尝试过于频繁，请稍后再试。" : "登录服务繁忙，请稍后重试。"
      }, { "retry-after": String(attempt.retryAfter) });
      try {
        const user = byEmail ? await db.findUserByEmail(email, { consistent: true }) : sbUser;
        if (!user || (req.betaEmail && normalizeEmail(user.email) !== req.betaEmail) || !await verifyPassword(body.password, user.passwordHash)) {
          attempt.finish("failure");
          return sendError(res, 401, "邮箱、SB ID 或密码不正确。");
        }
        const account = await db.ensureUserSbId(user);
        if (!account || Number(account.passwordVersion || 0) !== Number(user.passwordVersion || 0)) {
          return sendError(res, 401, "登录资料已更新，请重新登录。");
        }
        const token = createSessionToken();
        await db.createSession({ tokenHash: hashToken(token), userId: account.id, passwordVersion: Number(account.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
        attempt.finish("success");
        return sendJson(res, 200, { user: ownUserView(url, withEffectiveRole(account, req.betaAccess)) }, { "set-cookie": [sessionCookie(token), returningBrowserCookie()] });
      } finally {
        // Database/hash-service failures release capacity without counting as a bad password.
        attempt.finish();
      }
    }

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

    if (url.pathname === "/api/auth/logout" && method === "POST") {
      const auth = await currentUser(req);
      if (auth) {
        await db.deleteSession(auth.tokenHash);
        for (const client of classmateStreams.get(auth.user.id) || []) {
          if (client.tokenHash === auth.tokenHash) client.res.end();
        }
      }
      if (req.clearBetaAccessCookie) return sendJson(res, 200, { ok: true, betaSignedOut: true },
        { "set-cookie": [clearSessionCookie(), req.clearBetaAccessCookie] });
      return sendJson(res, 200, { ok: true }, { "set-cookie": clearSessionCookie() });
    }

    return NEXT;
  };
};
