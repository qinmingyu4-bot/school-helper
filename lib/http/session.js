"use strict";
const { SESSION_COOKIE, hashToken, normalizeEmail, parseCookies } = require("../security");

function createSession({
  db, aiUsage, hostedBeta, alipay, withEffectiveRole, sendError, usage, appBaseUrl
}) {
  async function currentUser(req) {
    const token = parseCookies(req.headers.cookie || "")[SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = await db.getSession(tokenHash);
    const expiresAt = Number(session?.expiresAt);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      if (session) await db.deleteSession(tokenHash);
      return null;
    }
    const user = await db.getUser(session.userId, { consistent: true });
    if (!user || (req.betaEmail && normalizeEmail(user.email) !== req.betaEmail) || Number(session.passwordVersion || 0) !== Number(user.passwordVersion || 0)) return null;
    const account = await db.ensureUserSbId(user);
    if (!account || account.email !== user.email || Number(session.passwordVersion || 0) !== Number(account.passwordVersion || 0)) return null;
    if (aiUsage.context.getStore()) aiUsage.context.getStore().userId = account.id;
    const paidMembershipExpiresAt = hostedBeta ? null : await alipay.entitlement(account.id);
    return { user: withEffectiveRole({ ...account, paidMembershipExpiresAt }, req.betaAccess), tokenHash, session };
  }

  async function requireUser(req, res) {
    const auth = await currentUser(req);
    if (!auth) {
      sendError(res, 401, "Please log in first.");
      return null;
    }
    usage.identify(auth.user, res);
    return auth.user;
  }

  async function requireAdminSession(req, res, { allowCoAdmin = false } = {}) {
    const auth = await currentUser(req);
    if (!auth) { sendError(res, 401, "Please log in first."); return null; }
    if (auth.user.role !== "admin" && !(allowCoAdmin && auth.user.role === "co-admin")) {
      sendError(res, 403, "Only the StudyBridge creator can open this area.");
      return null;
    }
    return auth;
  }

  async function requireAdmin(req, res) {
    return (await requireAdminSession(req, res))?.user || null;
  }

  function feedbackJson(req) {
    return req.headers["sec-fetch-site"] !== "cross-site" &&
      /^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") &&
      (!req.headers.origin || req.headers.origin === new URL(appBaseUrl(req)).origin);
  }

  return {
    currentUser, requireUser, requireAdminSession, feedbackJson, requireAdmin
  };
}

module.exports = { createSession };
