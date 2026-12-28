"use strict";
const { SESSION_TTL_MS, createId, createSessionToken, hashToken, sessionCookie } = require("../security");
const { validEmail } = require("../email-verification");
const { MEMBERSHIP_TIERS, membershipTier, isAdminRole } = require("../membership");
const { effectiveRole } = require("../account-roles");
const studyThinking = require("../../shared/study").studyThinking;

function createBetaAccess({
  privateBeta, db, adminEmails, alipay, withEffectiveRole, hostedBeta, canUseAdvancedStudyThinking
}) {
  const lookupBetaAccess = privateBeta ? betaRoleLookup() : null;

  async function betaAccountAccess(email) {
    const user = await db.findUserByEmail(email, { consistent: true });
    if (!user) return { grant: null, role: "student", membershipTier: "standard" };
    const role = effectiveRole(user, adminEmails());
    const grant = isAdminRole(role)
      ? hashToken(JSON.stringify(["beta-role", user.id, role, user.betaRoleVersion || "initial"])) : null;
    return { grant, role, membershipTier: grant ? "standard" : membershipTier({ ...user, role, paidMembershipExpiresAt: await alipay.entitlement(user.id) }) };
  }

  async function syncBetaAccount(email, access) {
    const { role } = access;
    const tier = membershipTier(access);
    const user = await db.findUserByEmail(email);
    if (user && (user.role !== role || user.membershipTier !== tier)) {
      await db.updateUser(user.id, { role, membershipTier: tier });
    }
  }

  function validBetaAccess(access) {
    if (!access) return false;
    const { grant, role, membershipTier } = access;
    const validGrant = role === "student" ? grant === null :
      isAdminRole(role) && typeof grant === "string" && /^[a-f0-9]{64}$/.test(grant);
    return validGrant && (MEMBERSHIP_TIERS.includes(membershipTier) || (isAdminRole(role) && role === membershipTier));
  }

  function betaRoleLookup() {
    const authority = process.env.BETA_ROLE_ORIGIN;
    if (!authority) {
      if (process.env.NODE_ENV !== "development" || new URL(process.env.APP_BASE_URL).hostname !== "127.0.0.1") {
        throw new Error("Hosted beta requires the main-site role authority.");
      }
      // Standalone loopback preview only. The hosted launcher requires a main-site authority.
      return async email => email === process.env.BETA_OWNER_EMAIL
        ? { grant: hashToken("beta-preview-owner:" + email), role: "admin", membershipTier: "standard" }
        : betaAccountAccess(email);
    }
    return async email => {
      try {
        const response = await fetch(new URL("/api/internal/beta-role", authority), {
          method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + process.env.BETA_ROLE_KEY },
          body: JSON.stringify({ email }), redirect: "error", signal: AbortSignal.timeout(4000)
        });
        if (!response.ok) throw new Error("Role lookup failed");
        const access = await response.json();
        if (!validBetaAccess(access)) throw new Error("Invalid role response");
        return access;
      } catch {
        throw Object.assign(new Error("主站身份校验暂不可用。"), { statusCode: 503 });
      }
    };
  }

  async function openMainBetaSession(code, verifier) {
    const response = await fetch(new URL("/api/internal/beta-sign-in", process.env.BETA_ROLE_ORIGIN), {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + process.env.BETA_ROLE_KEY },
      body: JSON.stringify({ code, verifier }), redirect: "error", signal: AbortSignal.timeout(4000)
    });
    if (response.status === 403) return null;
    if (!response.ok) throw Object.assign(new Error("主站登录服务暂不可用。"), { statusCode: 503 });
    const { email, name, access } = await response.json() || {};
    // Validate the same grant and tier contract as role refresh before any local account or session write.
    if (!validEmail(email) || !validBetaAccess(access) || !isAdminRole(access.role)) return null;
    let user = await db.findUserByEmail(email);
    if (!user) {
      try {
        user = await db.createUser({ id: createId("user"), email, name, passwordHash: "", authProvider: "main-site", role: access.role }, null, access);
      } catch (error) {
        if (error.statusCode !== 409) throw error;
        user = await db.findUserByEmail(email);
        if (!user) throw error;
      }
    }
    await syncBetaAccount(email, access);
    const token = createSessionToken();
    await db.createSession({ tokenHash: hashToken(token), userId: user.id, authMethod: "main-site",
      passwordVersion: Number(user.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
    return { email, grant: access.grant, session: sessionCookie(token) };
  }

  async function betaAiUser(id) {
    const user = await db.getUser(id, { consistent: true });
    if (!user) return null;
    const access = await lookupBetaAccess(user.email);
    if (!access.grant) throw Object.assign(new Error("该账号目前没有内测权限。"), { statusCode: 403 });
    return withEffectiveRole(user, access);
  }

  async function refreshBetaAccounts() {
    for (const { email, role } of await db.listUsers()) {
      const access = await lookupBetaAccess(email);
      // Normalize old tier fields at the next verified visit, without rewriting accounts during boot.
      if (isAdminRole(role) && access.role === role) continue;
      await syncBetaAccount(email, access);
    }
  }

  async function studyJobThinkingEffort(userId, effort) {
    if (!studyThinking.levels[effort]?.plusOnly) return effort;
    const user = hostedBeta ? await betaAiUser(userId) : withEffectiveRole(await db.getUser(userId, { consistent: true }));
    if (!user) throw Object.assign(new Error("Please log in first."), { statusCode: 401 });
    if (!hostedBeta) user.paidMembershipExpiresAt = await alipay.entitlement(userId);
    return canUseAdvancedStudyThinking(user) ? effort : studyThinking.highestFreeLevel;
  }

  return {
    betaAccountAccess, lookupBetaAccess, betaAiUser, openMainBetaSession, syncBetaAccount,
    studyJobThinkingEffort, refreshBetaAccounts
  };
}

module.exports = { createBetaAccess };
