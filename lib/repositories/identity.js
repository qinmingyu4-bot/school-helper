"use strict";

const { randomInt, randomUUID } = require("crypto");
const { MEMBERSHIP_TIERS, membershipTier, isAdminRole } = require("../membership");
const { effectiveRole } = require("../account-roles");
const { general } = require("../../shared/study").chatSpaces;
const courseReads = require("../course-reads");
const { normalizeEmail } = require("../security");
const { now } = require("./records");

// Check the current record on every conditional retry, including no-ops.
// Only the legacy tier-only operation supports a creator editing their own tier.
function classificationTargetRole(user, creators) {
  if (!user) throw Object.assign(new Error("用户不存在，请刷新列表。"), { statusCode: 404 });
  const role = effectiveRole(user, creators);
  if (role === "admin") {
    throw Object.assign(new Error("管理员身份受保护。"), { statusCode: 403 });
  }
  return role;
}

function normalizedSbId(user = {}) {
  return String(user.profile?.sbId ?? "").trim();
}

function knownSbIds(users) {
  return new Set(Object.values(users || {}).map(normalizedSbId));
}

function assignInitialSbId(record, used) {
  if (normalizedSbId(record)) return false;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let sbId;
  do {
    sbId = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");
  } while (used.has(sbId));
  used.add(sbId);
  record.profile = { ...record.profile, sbId };
  return true;
}

function sbIdClaim(user) {
  return { pk: `SBID#${normalizedSbId(user)}`, sk: "USER", type: "sbId", data: { userId: user.id }, createOnly: true };
}

function retryableUserWrite(error) {
  return error.code === "TransactionCanceledException" &&
    error.cancellationReasons?.some(({ Code }) => ["ConditionalCheckFailed", "TransactionConflict"].includes(Code));
}

function claimInvite(invite, userId) {
  if (!invite || invite.kind === "passwordReset" || invite.active === false || Number(invite.uses || 0) >= 1 || invite.usedBy?.length) {
    throw Object.assign(new Error("Invitation code is invalid, disabled, or already used."), { statusCode: 403 });
  }
  const { bootstrap, ...record } = invite;
  return { ...record, maxUses: 1, uses: 1, usedBy: [{ userId, usedAt: now() }], updatedAt: now(), createdAt: record.createdAt || now() };
}

function assertUniqueSbId(users, nextUser) {
  const sbId = normalizedSbId(nextUser);
  if (!sbId) return;
  const duplicate = Object.values(users || {}).find((user) => user.id !== nextUser.id && normalizedSbId(user) === sbId);
  if (duplicate) throw new Error("This SB ID is already taken. Please choose another one.");
}

module.exports = {
  async findUserByEmail(email, { consistent = false } = {}) {
    const address = normalizeEmail(email);
    const matching = user => user && address && normalizeEmail(user.email) === address ? user : null;
    if (this.dynamo) {
      const mapping = await this.dynamo.get(`EMAIL#${email}`, "USER", { consistent });
      return mapping ? matching(await this.getUser(mapping.userId, { consistent })) : null;
    }
    return this.local.read(({emailIndex, users}) => {
      const id = emailIndex[email];
      return id && users[id]?.id === id ? matching(users[id]) : null;
    });
  },

  async findUserBySbId(sbId, { forLogin = false } = {}) {
    const normalized = String(sbId ?? "").trim();
    if (!normalized) return null;
    if (forLogin && this.dynamo) {
      // Share discovery for legacy profiles. Only IDs are cached. Always re-read
      // the credential and current SB ID consistently before authenticating.
      if (!this.loginSbIds || this.loginSbIds.expires <= Date.now()) {
        const ids = this.dynamo.scanType("user", { consistent: true }).then(users => {
          const map = new Map();
          for (const user of users) {
            const key = normalizedSbId(user);
            if (key) map.set(key, map.has(key) ? null : user.id);
          }
          return map;
        });
        this.loginSbIds = { ids, expires: Date.now() + 30000 };
        ids.catch(() => { if (this.loginSbIds?.ids === ids) this.loginSbIds = null; });
      }
      const id = (await this.loginSbIds.ids).get(normalized);
      const user = id && await this.getUser(id, { consistent: true });
      return user && normalizedSbId(user) === normalized ? user : null;
    }
    if (this.dynamo) {
      const users = await this.listUsers();
      return users.find((user) => normalizedSbId(user) === normalized) || null;
    }
    return this.local.read(({ users }) => {
      let match = null;
      for (const user of Object.values(users || {})) {
        if (!user || normalizedSbId(user) !== normalized) continue;
        if (users[user.id] !== user || match) return null;
        if (!forLogin) return user;
        match = user;
      }
      return match;
    });
  },

  async getUser(userId, { consistent = false } = {}) {
    if (!userId) return null;
    const user = this.dynamo ? await this.dynamo.get(`USER#${userId}`, "PROFILE", { consistent })
      : await this.local.read(db => db.users[userId]);
    return user?.id === userId ? user : null;
  },

  async ensureUserSbId(user, usedIds) {
    if (!user || normalizedSbId(user)) return user;
    if (!this.dynamo) {
      const { record } = await this.local.write((state) => {
        const record = state.users[user.id] || null;
        const assigned = Boolean(record && !normalizedSbId(record) && assignInitialSbId(record, knownSbIds(state.users)));
        return { record, assigned };
      }, { tables: ["users"], skipSave: ({ assigned }) => !assigned });
      return record;
    }
    const used = usedIds ?? knownSbIds(await this.listUsers({ consistent: true }));
    let current = user;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (!current || normalizedSbId(current)) return current;
      const record = { ...current, updatedAt: now() };
      assignInitialSbId(record, used);
      try {
        await this.dynamo.transactPut([
          { pk: `USER#${user.id}`, sk: "PROFILE", type: "user", data: record, expectedData: current },
          sbIdClaim(record)
        ]);
        this.loginSbIds = null;
        return record;
      } catch (error) {
        if (!retryableUserWrite(error)) throw error;
        current = await this.getUser(user.id, { consistent: true });
      }
    }
    if (!current || normalizedSbId(current)) return current;
    throw Object.assign(new Error("账号资料正在其他位置更新，请重试。"), { statusCode: 409 });
  },

  async backfillMissingSbIds() {
    if (!this.dynamo) {
      const hasMissing = await this.local.read((state) => Object.values(state.users).some((user) => !normalizedSbId(user)));
      if (!hasMissing) return;
      return this.local.write((state) => {
        const used = knownSbIds(state.users);
        let assigned = 0;
        for (const user of Object.values(state.users)) {
          if (assignInitialSbId(user, used)) assigned++;
        }
        return assigned;
      }, { tables: ["users"], skipSave: (assigned) => !assigned });
    }
    const marker = ["MIGRATIONS", "SB_ID_BACKFILL_V1"];
    if (await this.dynamo.get(...marker, { consistent: true })) return;
    const users = await this.listUsers({ consistent: true });
    const used = knownSbIds(users);
    for (const user of users) {
      if (!normalizedSbId(user)) await this.ensureUserSbId(user, used);
    }
    await this.dynamo.put(...marker, "migration", { completedAt: now() });
  },

  async createUser(user, invite = null, verifiedBetaAccess = null) {
    const record = { ...user, membershipTier: isAdminRole(user.role) ? user.role : verifiedBetaAccess?.membershipTier ?? (invite ? "plus" : "standard"), createdAt: now(), updatedAt: now(), preferences: user.preferences || {} };
    if (this.dynamo) {
      const users = await this.listUsers({ consistent: true });
      if (!normalizedSbId(record)) assignInitialSbId(record, knownSbIds(users));
      assertUniqueSbId(users, record);
      if (invite) {
        const existing = await this.findInviteByCode(invite.code);
        const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), record.id);
        try {
          await this.dynamo.transactPut([
            { pk: `INVITE#${invite.code}`, sk: "META", type: "invite", data: claimed, ...(existing ? { expectedData: existing } : { createOnly: true }) },
            { pk: `USER#${record.id}`, sk: "PROFILE", type: "user", data: record, createOnly: true },
            { pk: `EMAIL#${record.email}`, sk: "USER", type: "email", data: { userId: record.id }, createOnly: true },
            sbIdClaim(record)
          ]);
        } catch (error) {
          if (error.code === "TransactionCanceledException") {
            const inviteConflict = error.cancellationReasons?.[0]?.Code === "ConditionalCheckFailed";
            throw Object.assign(new Error(inviteConflict ? "Invitation code is no longer available." : "Registration conflicted with another request. Please try again."), { statusCode: inviteConflict ? 403 : 409 });
          }
          throw error;
        }
        this.loginSbIds = null;
        return record;
      }
      try {
        await this.dynamo.transactPut([
          { pk: `USER#${record.id}`, sk: "PROFILE", type: "user", data: record, createOnly: true },
          { pk: `EMAIL#${record.email}`, sk: "USER", type: "email", data: { userId: record.id }, createOnly: true },
          sbIdClaim(record)
        ]);
      } catch (error) {
        if (error.code === "TransactionCanceledException") throw Object.assign(new Error("This email is already registered or registration conflicted. Please sign in or retry."), { statusCode: 409 });
        throw error;
      }
      this.loginSbIds = null;
      return record;
    }
    return this.local.write((db) => {
      if (Object.hasOwn(db.users, record.id)) throw Object.assign(new Error("Account ID already exists."), { statusCode: 409 });
      if (!normalizedSbId(record)) assignInitialSbId(record, knownSbIds(db.users));
      assertUniqueSbId(db.users, record);
      if (db.emailIndex[record.email]) throw Object.assign(new Error("This email is already registered."), { statusCode: 409 });
      if (invite) {
        const existing = db.invites[invite.id];
        const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), record.id);
        db.invites[invite.id] = claimed;
      }
      db.users[record.id] = record;
      db.emailIndex[record.email] = record.id;
      return record;
    }, { tables: ["users", "emailIndex", "invites"] });
  },

  async setUserMembership(userId, tier, actorId, expectedTier, creators) {
    if (!["standard", "plus"].includes(tier) || !["standard", "plus"].includes(expectedTier)) throw Object.assign(new Error("请选择普通用户或 Plus 用户。"), { statusCode: 400 });
    const change = (user) => {
      if (classificationTargetRole(user, creators) !== "student") throw Object.assign(new Error("请通过用户身份管理调整权限。"), { statusCode: 403 });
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
      const role = classificationTargetRole(user, creators);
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
      const user = state.users[userId];
      const result = change(user?.id === userId ? user : null);
      if (result.changed) state.users[userId] = result.user;
      return result;
    }, { tables: ["users"], skipSave: (result) => !result.changed });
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
    }, { tables: ["users", "invites"], skipSave: (result) => !result.redeemed });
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

  async listUsers({ consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.scanType("user", { consistent });
    return this.local.read((db) =>
      Object.values(db.users).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  },

  async getUserStats(userId) {
    if (this.dynamo?.queryEach) return courseReads.cloudStats(this, userId);
    if (this.dynamo) {
      const courses = await this.listCourses(userId);
      const perCourse = await Promise.all(
        courses.map(async (course) => {
          const [documents, messages] = await Promise.all([
            this.listDocuments(userId, course.id, { summary: true }),
            this.listMessages(userId, course.id, Infinity)
          ]);
          return { documents: documents.length, messages: messages.length };
        })
      );
      const generalMessages = await this.listMessages(userId, general.id, Infinity);
      return {
        courses: courses.length,
        documents: perCourse.reduce((total, item) => total + item.documents, 0),
        messages: generalMessages.length + perCourse.reduce((total, item) => total + item.messages, 0)
      };
    }
    return this.local.read((db) => ({
      courses: Object.values(db.courses).filter((item) => item.userId === userId).length,
      documents: Object.values(db.documents).filter((item) => item.userId === userId).length,
      messages: Object.values(db.messages).filter((item) => item.userId === userId).length
    }));
  },

  async updateUser(userId, patch, { mergeProfile = false } = {}) {
    if (Object.hasOwn(patch, "id") && patch.id !== userId) throw Object.assign(new Error("Account ID mismatch."), { statusCode: 409 });
    const apply = (existing) => ({ ...existing, ...patch,
      ...(mergeProfile ? { profile: { ...existing.profile, ...patch.profile } } : {}), updatedAt: now() });
    if (this.dynamo) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const pk = `USER#${userId}`;
        const existing = await this.dynamo.get(pk, "PROFILE", { consistent: true });
        if (existing?.id !== userId) return null;
        const updated = apply(existing);
        const oldId = normalizedSbId(existing);
        const nextId = normalizedSbId(updated);
        const changedId = oldId !== nextId;
        const writes = [{ pk, sk: "PROFILE", type: "user", data: updated, expectedData: existing }];
        if (changedId) {
          assertUniqueSbId(await this.listUsers({ consistent: true }), updated);
          if (nextId) writes.push(sbIdClaim(updated));
          if (oldId) {
            const oldKey = `SBID#${oldId}`;
            const claim = await this.dynamo.get(oldKey, "USER", { consistent: true });
            if (claim?.userId === userId) writes.push({ pk: oldKey, sk: "USER", deleteOnly: true, expectedData: claim });
          }
        }
        try {
          await this.dynamo.transactPut(writes);
          if (changedId) this.loginSbIds = null;
          return updated;
        } catch (error) {
          if (!retryableUserWrite(error)) throw error;
          if (attempt === 5) throw Object.assign(new Error("账号资料正在其他位置更新，请重试保存。"), { statusCode: 409 });
        }
      }
    }
    return this.local.write((db) => {
      const existing = db.users[userId];
      if (existing?.id !== userId) return null;
      const updated = apply(existing);
      assertUniqueSbId(db.users, updated);
      db.users[userId] = updated;
      return updated;
    }, { tables: ["users"], skipSave: result => !result });
  },
};
