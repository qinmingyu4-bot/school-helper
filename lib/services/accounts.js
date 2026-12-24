"use strict";

const crypto = require("crypto");
const { hashToken, normalizeEmail } = require("../security");
const { membershipTier } = require("../membership");
const { effectiveRole, inviteRole } = require("../account-roles");

module.exports = function createAccounts({ db, hostedBeta }) {
  function normalizeInviteCode(code) {
    return String(code || "").trim().toUpperCase();
  }

  function adminEmails() {
    return String(process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "")
      .split(",")
      .map((email) => normalizeEmail(email))
      .filter(Boolean);
  }

  function withEffectiveRole(user, access) {
    if (!user) return null;
    if (hostedBeta && access) return { ...user, role: access.role, membershipTier: membershipTier(access) };
    return hostedBeta ? user : { ...user, role: effectiveRole(user, adminEmails()) };
  }

  async function signupRole(email, invite) {
    const creators = adminEmails();
    if (creators.includes(email)) return "admin";
    if (inviteRole(invite) !== "co-admin" || !invite.createdBy) return "student";
    const issuer = await db.getUser(invite.createdBy, { consistent: true });
    return issuer && creators.includes(normalizeEmail(issuer.email)) ? "co-admin" : "student";
  }

  function createInviteCode(role) {
    const prefix = role === "co-admin" ? "SB-A" : "SB-U";
    return `${prefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  }

  function createTemporaryPassword() {
    return `SB-${crypto.randomBytes(4).toString("hex").toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  }

  function isResetRequest(invite) {
    return invite?.kind === "passwordReset";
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

  function validatePassword(password) {
    return typeof password === "string" && password.length >= 8;
  }

  function validatePasswordPair(password, passwordConfirm) {
    if (!validatePassword(password)) throw new Error("Password must be at least 8 characters.");
    if (password !== passwordConfirm) throw new Error("The two passwords do not match.");
  }

  function accountSecurity(auth) {
    const hasPassword = Boolean(auth.user.passwordHash);
    const age = Date.now() - Date.parse(auth.session.createdAt);
    return { hasPassword, wechatLinked: Boolean(auth.user.wechatKey), recentWechat: auth.session.authMethod === "wechat" && age >= 0 && age <= 600000, googleLinked: Boolean(auth.user.googleSub),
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

  return {
    withEffectiveRole, adminEmails, validateInviteForRegistration, signupRole, normalizeInviteCode,
    isResetRequest, validatePassword, validatePasswordPair, accountSecurity, cleanProfile, isValidSbId,
    publicResetRequest, publicInvite, createInviteCode, createTemporaryPassword, normalizeSbId
  };
};
