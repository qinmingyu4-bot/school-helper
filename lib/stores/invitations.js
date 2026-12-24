"use strict";

const { randomUUID } = require("crypto");
const { MEMBERSHIP_TIERS, membershipTier } = require("../membership");
const { effectiveRole, inviteRole } = require("../account-roles");
const { now, claimInvite } = require("./records");

module.exports = {
  async setUserMembership(userId, tier, actorId, expectedTier, creators = []) {
    if (!["standard", "plus"].includes(tier) || !["standard", "plus"].includes(expectedTier)) throw Object.assign(new Error("请选择普通用户或 Plus 用户。"), { statusCode: 400 });
    const change = (user) => {
      if (!user) throw Object.assign(new Error("用户不存在，请刷新列表。"), { statusCode: 404 });
      if (effectiveRole(user, creators) !== "student") throw Object.assign(new Error("请通过用户身份管理调整权限。"), { statusCode: 403 });
      const current = membershipTier(user);
      if (current === tier) return { user, changed: false };
      if (current !== expectedTier) throw Object.assign(new Error("用户分类已在其他位置更新，请核对后再试。"), { statusCode: 409 });
      const timestamp = now();
      return { changed: true, user: { ...user, membershipTier: tier, membershipSource: "admin",
        membershipUpdatedBy: actorId, membershipUpdatedAt: timestamp, updatedAt: timestamp } };
    };
    return this.changeUserClassification(userId, change);
  },

  async setUserAccess(userId, level, actorId, expectedLevel, creators) {
    const levels = [...MEMBERSHIP_TIERS, "co-admin"];
    if (!levels.includes(level) || !levels.includes(expectedLevel)) {
      throw Object.assign(new Error("请选择普通用户、Plus、Pro 或 Co-admin。"), { statusCode: 400 });
    }
    return this.changeUserClassification(userId, user => {
      if (!user) throw Object.assign(new Error("用户不存在，请刷新列表。"), { statusCode: 404 });
      const role = effectiveRole(user, creators);
      if (role === "admin") throw Object.assign(new Error("管理员身份受保护。"), { statusCode: 403 });
      const current = membershipTier({ ...user, role });
      if (current === level) return { user, changed: false };
      if (current !== expectedLevel) throw Object.assign(new Error("用户分类已在其他位置更新，请核对后再试。"), { statusCode: 409 });
      const timestamp = now();
      const nextRole = level === "co-admin" ? "co-admin" : "student";
      return { changed: true, user: { ...user, role: nextRole, membershipTier: level,
        ...(role !== nextRole ? { betaRoleVersion: randomUUID() } : {}),
        membershipSource: "admin", membershipUpdatedBy: actorId, membershipUpdatedAt: timestamp, updatedAt: timestamp } };
    });
  },

  async changeUserClassification(userId, change) {
    if (!this.dynamo) return this.local.write((state) => {
      const result = change(state.users[userId]);
      if (result.changed) state.users[userId] = result.user;
      return result;
    }, { skipSave: (result) => !result.changed });
    for (let attempt = 0; attempt < 6; attempt++) {
      const pk = `USER#${userId}`, existing = await this.dynamo.get(pk, "PROFILE", { consistent: true });
      const result = change(existing);
      if (!result.changed) return result;
      try {
        await this.dynamo.transactPut([{ pk, sk: "PROFILE", type: "user", data: result.user, expectedData: existing }]);
        return result;
      } catch (error) {
        const conflict = error.code === "TransactionCanceledException" && error.cancellationReasons?.some((reason) => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code));
        if (!conflict) throw error;
        if (attempt === 5) throw Object.assign(new Error("用户正在其他位置更新，请重试。"), { statusCode: 409 });
      }
    }
  },

  async redeemMembershipInvite(userId, invite) {
    const upgrade = (user, claimed) => ({ ...user, membershipTier: "plus", inviteCode: claimed.code, inviteId: claimed.id, membershipSource: "invitation", membershipUpdatedBy: userId, membershipUpdatedAt: now(), updatedAt: now() });
    const missingUser = () => Object.assign(new Error("登录账号不存在，请重新登录。"), { statusCode: 401 });
    if (!this.dynamo) return this.local.write((state) => {
      const user = state.users[userId];
      if (!user) throw missingUser();
      if (membershipTier(user) !== "standard") return { user, redeemed: false };
      const existing = state.invites[invite.id];
      const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), userId);
      const updated = upgrade(user, claimed);
      state.invites[invite.id] = claimed;
      state.users[userId] = updated;
      return { user: updated, redeemed: true };
    }, { skipSave: (result) => !result.redeemed });
    for (let attempt = 0; attempt < 6; attempt++) {
      const pk = `USER#${userId}`;
      const user = await this.dynamo.get(pk, "PROFILE", { consistent: true });
      if (!user) throw missingUser();
      if (membershipTier(user) !== "standard") return { user, redeemed: false };
      const existing = await this.dynamo.get(`INVITE#${invite.code}`, "META", { consistent: true });
      const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), userId);
      const updated = upgrade(user, claimed);
      try {
        await this.dynamo.transactPut([
          { pk: `INVITE#${invite.code}`, sk: "META", type: "invite", data: claimed, ...(existing ? { expectedData: existing } : { createOnly: true }) },
          { pk, sk: "PROFILE", type: "user", data: updated, expectedData: user }
        ]);
        return { user: updated, redeemed: true };
      } catch (error) {
        const conflict = error.code === "TransactionCanceledException" && error.cancellationReasons?.some((reason) => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code));
        if (!conflict) throw error;
        if (attempt === 5) throw Object.assign(new Error("账号或邀请码正在其他位置更新，请重试。"), { statusCode: 409 });
      }
    }
  },

  async createInvite(invite) {
    const record = {
      ...invite,
      maxUses: 1,
      role: inviteRole(invite),
      uses: 0,
      active: invite.active !== false,
      createdAt: now(),
      updatedAt: now()
    };
    if (this.dynamo) {
      await this.dynamo.put(`INVITE#${record.code}`, "META", "invite", record);
      return record;
    }
    return this.local.write((db) => {
      db.invites[record.id] = record;
      return record;
    });
  },

  async listInvites() {
    if (this.dynamo) return this.dynamo.scanType("invite");
    return this.local.read((db) =>
      Object.values(db.invites || {}).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  },

  async findInviteByCode(code) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!normalized) return null;
    if (this.dynamo) return this.dynamo.get(`INVITE#${normalized}`, "META");
    return this.local.read((db) => Object.values(db.invites || {}).find((invite) => invite.code === normalized) || null);
  },

  async updateInvite(inviteId, patch) {
    if (this.dynamo) {
      const invites = await this.listInvites();
      const existing = invites.find((invite) => invite.id === inviteId);
      if (!existing) return null;
      const updated = { ...existing, ...patch, maxUses: 1, updatedAt: now() };
      try {
        await this.dynamo.transactPut([{ pk: `INVITE#${updated.code}`, sk: "META", type: "invite", data: updated, expectedData: existing }]);
      } catch (error) {
        if (error.code === "TransactionCanceledException") throw Object.assign(new Error("Invitation changed. Please refresh and try again."), { statusCode: 409 });
        throw error;
      }
      return updated;
    }
    return this.local.write((db) => {
      const existing = db.invites?.[inviteId];
      if (!existing) return null;
      db.invites[inviteId] = { ...existing, ...patch, maxUses: 1, updatedAt: now() };
      return db.invites[inviteId];
    });
  },

  async deleteInvite(inviteId) {
    if (this.dynamo) {
      const existing = (await this.listInvites()).find((invite) => invite.id === inviteId);
      if (!existing || existing.kind === "passwordReset") return null;
      await this.dynamo.delete(`INVITE#${existing.code}`, "META");
      return existing;
    }
    return this.local.write((db) => {
      const existing = db.invites?.[inviteId];
      if (!existing || existing.kind === "passwordReset") return null;
      delete db.invites[inviteId];
      return existing;
    });
  }
};
