"use strict";
const { clientAddress, createLoginAttempts } = require("./login-attempts");
const { validEmail } = require("./email-verification");
const { SESSION_TTL_MS, createSessionToken, hashToken, sessionCookie, returningBrowserCookie, clearSessionCookie,
  SESSION_COOKIE, parseCookies, createId, hashPassword, verifyPassword, normalizeEmail } = require("./security");
const { requestManualReset } = require("./manual-password-reset");
const trace = require("./request-trace");

const passwordResetBinding = (user) => `${user.id}:${Number(user.passwordVersion || 0)}`;

// Leaving beta must work even when the hosted role service is unavailable.
// Revoke only the presented local session, before acknowledging sign-out.
function createEndSession({ db, classmateStreams }) {
  return async function endSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return;
    const tokenHash = hashToken(token);
    const session = await db.getSession(tokenHash);
    if (!session) return;
    await db.deleteSession(tokenHash);
    for (const client of classmateStreams.get(session.userId) || []) {
      if (client.tokenHash === tokenHash) client.res.end();
    }
  };
}

function createAuthApi({
  db, endSession, ownUserView, withEffectiveRole, hostedBeta, drain,
  emailDeliveryConfigured, verificationPolicy, issueEmailCode, verifyEmailCode, requireEmailVerification,
  validateInviteForRegistration, signupRole, newPasswordError, readJson, sendJson, sendError
}) {
  const loginAttempts = createLoginAttempts();
  const resetEmailRequests = createLoginAttempts();

  async function startSession(req, res, url, user, status, attempt) {
    const token = createSessionToken();
    await db.createSession({ tokenHash: hashToken(token), userId: user.id,
      passwordVersion: Number(user.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
    attempt?.finish("success");
    return sendJson(res, status, { user: ownUserView(url, withEffectiveRole(user, req.betaAccess)) },
      { "set-cookie": [sessionCookie(token), returningBrowserCookie()] });
  }

  async function sendVerification(req, res) {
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

  async function manualReset(req, res) {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
    await requestManualReset(db, email);
    return sendJson(res, 200, {
      ok: true,
      message: "如果这个邮箱已经注册，创作者会在开发者端看到重置申请。请联系创作者领取临时密码。"
    });
  }

  async function sendResetEmail(req, res) {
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
    void drain.track(db.findUserByEmail(email, { consistent: true })
      .then((user) => user && issueEmailCode(email, "password-reset", passwordResetBinding(user)))
      .catch((error) => { if (error.status !== 429) console.warn("Password reset email delivery failed."); })
      .finally(() => attempt.finish("failure")));
    return sendJson(res, 200, {
      ok: true, resendAfter: verificationPolicy.resendSeconds, expiresIn: verificationPolicy.ttlMs / 1000
    }, { "cache-control": "no-store" });
  }

  async function resetPassword(req, res) {
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
      return sendError(res, 415, "Please submit JSON.");
    }
    const body = await readJson(req, 16 * 1024);
    const email = normalizeEmail(typeof body.email === "string" ? body.email : "");
    if (!validEmail(email)) return sendError(res, 400, "Please enter a valid email address first.");
    const passwordError = newPasswordError(body);
    if (passwordError) return sendError(res, 400, passwordError);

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

  async function register(req, res, url) {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    if (req.betaEmail && email !== req.betaEmail) return sendError(res, 403, "请使用通过内测验证的邮箱。");
    const name = String(body.name || "").trim().slice(0, 80);
    const passwordError = newPasswordError(body, true);
    if (passwordError) return sendError(res, 400, passwordError);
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

    return startSession(req, res, url, user, 201);
  }

  async function login(req, res, url) {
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
      const passwordChecked = trace.timer("auth");
      if (!user || (req.betaEmail && normalizeEmail(user.email) !== req.betaEmail) || !await verifyPassword(body.password, user.passwordHash)) {
        attempt.finish("failure");
        return sendError(res, 401, "邮箱、SB ID 或密码不正确。");
      }
      passwordChecked?.();
      const account = await db.ensureUserSbId(user);
      if (!account || Number(account.passwordVersion || 0) !== Number(user.passwordVersion || 0)) {
        return sendError(res, 401, "登录资料已更新，请重新登录。");
      }
      return await startSession(req, res, url, account, 200, attempt);
    } finally {
      // Database/hash-service failures release capacity without counting as a bad password.
      attempt.finish();
    }
  }

  async function logout(req, res) {
    await endSession(req);
    if (hostedBeta && req.clearBetaAccessCookie) {
      return sendJson(res, 200, { ok: true, betaSignedOut: true }, { "set-cookie": [clearSessionCookie(), req.clearBetaAccessCookie] });
    }
    return sendJson(res, 200, { ok: true }, { "set-cookie": clearSessionCookie() });
  }

  return function handleAuth(req, res, url) {
    switch (url.pathname) {
      case "/api/auth/send-verification": return sendVerification(req, res);
      case "/api/auth/request-manual-reset": return manualReset(req, res);
      case "/api/auth/request-password-reset": return sendResetEmail(req, res);
      case "/api/auth/reset-password": return resetPassword(req, res);
      case "/api/auth/register": return register(req, res, url);
      case "/api/auth/login": return login(req, res, url);
      case "/api/auth/logout": return logout(req, res);
      default: return sendError(res, 404, "API route not found.");
    }
  };
}

module.exports = { createAuthApi, createEndSession };
