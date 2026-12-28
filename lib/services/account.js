"use strict";
const { hashToken, normalizeEmail, publicUser } = require("../security");
const { workspaceUser } = require("../profile-media");
const { validEmail } = require("../email-verification");
const { membershipTier } = require("../membership");
const { isResetRequest } = require("../manual-password-reset");
const { effectiveRole, inviteRole } = require("../account-roles");
const studyThinking = require("../../shared/study").studyThinking;

function createAccount({
  hostedBeta, db, port, googleClientId, googleClientSecret, nodemailer
}) {
  function normalizeInviteCode(code) {
    return String(code || "").trim().toUpperCase();
  }

  function adminEmails() {
    return String(process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "")
      .split(",")
      .map((email) => normalizeEmail(email))
      .filter(Boolean);
  }

  function feedbackRecipient() {
    const address = String(process.env.FEEDBACK_EMAIL_TO ?? adminEmails()[0] ?? "").trim();
    return validEmail(address) && !/[<>,;:"()]/.test(address) ? address : "";
  }

  function feedbackOrigin() {
    try {
      const url = new URL(process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL);
      if (["https:", "http:"].includes(url.protocol)) return url.origin;
    } catch { /* Fall back to the official console for notification links. */ }
    return "https://studybridge.ink";
  }

  function withEffectiveRole(user, access) {
    if (!user) return null;
    if (hostedBeta && access) return { ...user, role: access.role, membershipTier: membershipTier(access) };
    return hostedBeta ? user : { ...user, role: effectiveRole(user, adminEmails()) };
  }

  function canUseAdvancedStudyThinking(user) {
    return studyThinking.canUseAdvanced(user.role, membershipTier(user));
  }

  async function signupRole(email, invite) {
    const creators = adminEmails();
    if (creators.includes(email)) return "admin";
    if (inviteRole(invite) !== "co-admin" || !invite.createdBy) return "student";
    const issuer = await db.getUser(invite.createdBy, { consistent: true });
    return issuer && creators.includes(normalizeEmail(issuer.email)) ? "co-admin" : "student";
  }

  // These limits only apply when setting a password. Existing credentials
  // must continue to use the original verification rules in lib/security.
  function newPasswordError({ password, passwordConfirm }, registering = false) {
    const tooShort = typeof password !== "string" || password.length < 8;
    if (registering && tooShort) return "Password must be at least 8 characters.";
    if (tooShort || password.length > 128) return "新密码需要 8–128 个字符。";
    if (password !== passwordConfirm) return registering ? "The two passwords do not match." : "两次输入的新密码不一致。";
    return "";
  }

  const accountPasswordAttempts = new Map();
  function accountSecurity(auth) {
    const hasPassword = Boolean(auth.user.passwordHash);
    const age = Date.now() - Date.parse(auth.session.createdAt);
    return { hasPassword, googleLinked: Boolean(auth.user.googleSub),
      needsGoogleReauth: !hasPassword && (!auth.user.googleSub || auth.session.authMethod !== "google" || !Number.isFinite(age) || age < 0 || age > 10 * 60 * 1000),
      csrfToken: hashToken(`account-password:${auth.tokenHash}`) };
  }

  function normalizeSbId(value) {
    return String(value ?? "")
      .trim()
      .replace(/^@+/, "");
  }

  function cleanProfile(body = {}) {
    const avatarUrl = String(body.avatarUrl || "").trim();
    const backgroundUrl = String(body.backgroundUrl || "").trim();
    if (avatarUrl.length > 2200000 || backgroundUrl.length > 2200000) throw new Error("资料图片过大，请刷新页面，重新选择照片后自动压缩保存。");
    return {
      ...(Object.hasOwn(body, "avatarUrl") ? { avatarUrl } : {}),
      ...(Object.hasOwn(body, "backgroundUrl") ? { backgroundUrl } : {}),
      school: String(body.school || "").trim().slice(0, 120),
      campus: String(body.campus || "").trim().slice(0, 100),
      faculty: String(body.faculty || "").trim().slice(0, 100),
      major: String(body.major || "").trim().slice(0, 120),
      ...(body.sbId != null ? { sbId: String(body.sbId).trim() } : {})
    };
  }

  function isValidSbId(value) {
    return /^[A-Za-z0-9]{1,8}$/.test(String(value ?? ""));
  }

  async function validateInviteForRegistration(inviteCode, email) {
    const normalized = normalizeInviteCode(inviteCode);
    if (!normalized) return { type: "open", label: "Standard registration" };
    const ownerCode = normalizeInviteCode(process.env.OWNER_INVITE_CODE || process.env.REGISTRATION_CODE || "");
    if (ownerCode && normalized === ownerCode) {
      if (!adminEmails().includes(email)) throw new Error("Creator invitation code can only be used by the creator email.");
      if ((await db.listUsers()).some((user) => normalizeInviteCode(user.inviteCode) === normalized)) throw new Error("Invitation code has already been used.");
      const existing = await db.findInviteByCode(normalized);
      if (existing && (existing.active === false || Number(existing.uses || 0) >= 1 || existing.usedBy?.length)) throw new Error("Invitation code is disabled or already used.");
      return { type: "owner", code: normalized, invite: existing || { id: `owner_${normalized}`, code: normalized, label: "Creator invite", role: "admin", active: true, uses: 0, bootstrap: true } };
    }

    const invite = await db.findInviteByCode(normalized);
    if (!invite || isResetRequest(invite)) throw new Error("Invitation code is invalid.");
    if (invite.active === false) throw new Error("Invitation code is disabled.");
    if (Number(invite.uses || 0) >= 1 || invite.usedBy?.length) throw new Error("Invitation code has already been used.");
    return { type: "invite", invite };
  }

  function appBaseUrl(req) {
    const configured = String(process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
    if (configured) return configured;
    const protocol = req.headers["x-forwarded-proto"] || (process.env.NODE_ENV === "production" ? "https" : "http");
    const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${port}`;
    return `${protocol}://${host}`.replace(/\/+$/, "");
  }

  function googleRedirectUri(req) {
    return String(process.env.GOOGLE_REDIRECT_URI || "").trim() || `${appBaseUrl(req)}/api/auth/google/callback`;
  }

  function googleAuthEnabled() {
    return Boolean(googleClientId && googleClientSecret);
  }

  function emailDeliveryConfigured() {
    const host = String(process.env.SMTP_HOST || "").trim();
    const user = String(process.env.SMTP_USER || "").trim();
    const pass = String(process.env.SMTP_PASS || "").trim();
    const from = String(process.env.MAIL_FROM || process.env.SMTP_FROM || user).trim();
    return Boolean(nodemailer && host && from && (!user || pass));
  }

  function ownUserView(url, user) {
    return url.searchParams.get("view") === "workspace" ? workspaceUser(user) : publicUser(user);
  }

  return {
    withEffectiveRole, appBaseUrl, adminEmails, canUseAdvancedStudyThinking, googleAuthEnabled,
    googleRedirectUri, validateInviteForRegistration, signupRole, normalizeInviteCode, ownUserView,
    accountSecurity, newPasswordError, accountPasswordAttempts, cleanProfile, isValidSbId,
    emailDeliveryConfigured, feedbackRecipient, feedbackOrigin, normalizeSbId
  };
}

module.exports = { createAccount };
