"use strict";

const studyThinking = require("../../public/study-thinking");
const { SESSION_TTL_MS, createId, createSessionToken, hashToken, sessionCookie } = require("../security");
const { validEmail } = require("../email-verification");
const { MEMBERSHIP_TIERS, isAdminRole, membershipTier } = require("../membership");
const { effectiveRole } = require("../account-roles");

module.exports = function createBetaAccess({
  adminEmails, alipay, db, hostedBeta, privateBeta, withEffectiveRole
}) {
  async function betaAccountAccess(email) {
    const user = await db.findUserByEmail(email, { consistent: true });
    if (!user) return { grant: null, role: "student", membershipTier: "standard" };
    const role = effectiveRole(user, adminEmails());
    const grant = isAdminRole(role)
      ? hashToken(JSON.stringify(["beta-role", user.id, role, user.betaRoleVersion || "initial"])) : null;
    // Keep the legacy main-to-beta protocol compatible with older beta readers.
    // A granted role is authoritative. The student tier is unused for that grant.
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
        const { grant, role, membershipTier } = access;
        const validGrant = role === "student" ? grant === null :
          isAdminRole(role) && typeof grant === "string" && /^[a-f0-9]{64}$/.test(grant);
        const validTier = MEMBERSHIP_TIERS.includes(membershipTier) || (isAdminRole(role) && role === membershipTier);
        if (!validGrant || !validTier) throw new Error("Invalid role response");
        return access;
      } catch {
        throw Object.assign(new Error("主站身份校验暂不可用。"), { statusCode: 503 });
      }
    };
  }

  const lookupBetaAccess = privateBeta ? betaRoleLookup() : null;

  async function openMainBetaSession(code, verifier) {
    const response = await fetch(new URL("/api/internal/beta-sign-in", process.env.BETA_ROLE_ORIGIN), {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + process.env.BETA_ROLE_KEY },
      body: JSON.stringify({ code, verifier }), redirect: "error", signal: AbortSignal.timeout(4000)
    });
    if (response.status === 403) return null;
    if (!response.ok) throw Object.assign(new Error("主站登录服务暂不可用。"), { statusCode: 503 });
    const { email, name, access } = await response.json();
    if (!validEmail(email) || !access?.grant || !isAdminRole(access.role)) return null;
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
    return createBetaSession(user, access, "main-site");
  }

  async function openWechatBetaSession(key) {
    const user = await db.findUserByWechat(key);
    if (!user || !validEmail(user.email)) return null;
    const access = await lookupBetaAccess(user.email);
    if (!access.grant || !isAdminRole(access.role)) return null;
    return createBetaSession(user, access, "wechat");
  }

  async function createBetaSession(user, access, authMethod) {
    const email = user.email;
    await syncBetaAccount(email, access);
    const token = createSessionToken();
    await db.createSession({ tokenHash: hashToken(token), userId: user.id, authMethod,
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
      // A matching administrative role already determines all benefits. Let
      // the next verified visit normalize its legacy tier without a bulk rewrite.
      if (isAdminRole(role) && access.role === role) continue;
      await syncBetaAccount(email, access);
    }
  }

  function canUseAdvancedStudyThinking(user) {
    return studyThinking.canUseAdvanced(user.role, membershipTier(user));
  }

  async function studyJobThinkingEffort(userId, effort) {
    if (!studyThinking.levels[effort]?.plusOnly) return effort;
    const user = hostedBeta ? await betaAiUser(userId) : withEffectiveRole(await db.getUser(userId, { consistent: true }));
    if (!user) throw Object.assign(new Error("Please log in first."), { statusCode: 401 });
    if (!hostedBeta) user.paidMembershipExpiresAt = await alipay.entitlement(userId);
    return canUseAdvancedStudyThinking(user) ? effort : studyThinking.highestFreeLevel;
  }

  return {
    betaAccountAccess, lookupBetaAccess, canUseAdvancedStudyThinking, openMainBetaSession,
    openWechatBetaSession, syncBetaAccount, betaAiUser, studyJobThinkingEffort, refreshBetaAccounts
  };
};
