"use strict";

const { randomInt } = require("crypto");
const { isAdminRole } = require("../membership");
const { general } = require("../../public/chat-spaces");
const { now, claimInvite } = require("./records");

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

function assertUniqueSbId(users, nextUser) {
  const sbId = normalizedSbId(nextUser);
  if (!sbId) return;
  const duplicate = Object.values(users || {}).find((user) => user.id !== nextUser.id && normalizedSbId(user) === sbId);
  if (duplicate) throw new Error("This SB ID is already taken. Please choose another one.");
}

module.exports = {
  async findUserByEmail(email, { consistent = false } = {}) {
    if (!email) return null;
    if (this.dynamo) {
      const mapping = await this.dynamo.get(`EMAIL#${email}`, "USER", { consistent });
      return mapping ? this.getUser(mapping.userId, { consistent }) : null;
    }
    return this.local.read((db) => {
      const userId = db.emailIndex[email];
      return userId ? db.users[userId] : null;
    });
  },

  async findUserByWechat(key) {
    if (this.dynamo) {
      const owner = await this.dynamo.get(`WECHAT#${key}`, "USER", { consistent: true });
      return owner && this.getUser(owner.userId, { consistent: true });
    }
    return this.local.read(state => state.users[state.wechatIndex?.[key]] || null);
  },

  async bindLoginIdentity(userId, field, key, passwordHash) {
    if (!["wechatKey", "email"].includes(field) || !key) throw new Error("Invalid login identity.");
    const wechat = field === "wechatKey";
    const conflict = () => Object.assign(new Error(wechat ? "微信已绑定账号，请使用原登录方式。" : "邮箱已绑定账号，请使用其他邮箱。"), { statusCode: 409 });
    const change = user => {
      if (!user || user[field] || (!wechat && (!user.wechatKey || !passwordHash))) throw conflict();
      return { ...user, [field]: key, ...(!wechat ? { passwordHash } : {}), updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write(state => {
      const index = wechat ? (state.wechatIndex ||= {}) : state.emailIndex;
      if (index[key]) throw conflict();
      const user = change(state.users[userId]);
      state.users[userId] = user;
      index[key] = userId;
      return user;
    });
    const previous = await this.getUser(userId, { consistent: true });
    const updated = change(previous);
    try {
      await this.dynamo.transactPut([
        { pk: `${wechat ? "WECHAT" : "EMAIL"}#${key}`, sk: "USER", type: wechat ? "wechat" : "email", data: { userId }, createOnly: true },
        { pk: `USER#${userId}`, sk: "PROFILE", type: "user", data: updated, expectedData: previous }
      ]);
    } catch (error) {
      if (error.code === "TransactionCanceledException") throw conflict();
      throw error;
    }
    return updated;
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
    return this.local.read((db) =>
      Object.values(db.users || {}).find((user) => normalizedSbId(user) === normalized) || null
    );
  },

  async getUser(userId, { consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "PROFILE", { consistent });
    return this.local.read((db) => db.users[userId] || null);
  },

  async ensureUserSbId(user, usedIds) {
    if (!user || normalizedSbId(user)) return user;
    if (!this.dynamo) {
      const { record } = await this.local.write((state) => {
        const record = state.users[user.id] || null;
        const assigned = Boolean(record && !normalizedSbId(record) && assignInitialSbId(record, knownSbIds(state.users)));
        return { record, assigned };
      }, { skipSave: ({ assigned }) => !assigned });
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
      }, { skipSave: (assigned) => !assigned });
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
    const membershipTier = isAdminRole(user.role) ? user.role : verifiedBetaAccess?.membershipTier ?? (invite ? "plus" : "standard");
    const record = { ...user, membershipTier, createdAt: now(), updatedAt: now(), preferences: user.preferences || {} };
    const identityRows = [];
    if (record.email) identityRows.push({ pk: `EMAIL#${record.email}`, sk: "USER", type: "email", data: { userId: record.id }, createOnly: true });
    if (record.wechatKey) identityRows.push({ pk: `WECHAT#${record.wechatKey}`, sk: "USER", type: "wechat", data: { userId: record.id }, createOnly: true });
    if (this.dynamo) {
      const users = await this.listUsers({ consistent: true });
      if (!normalizedSbId(record)) assignInitialSbId(record, knownSbIds(users));
      assertUniqueSbId(users, record);
      identityRows.push(sbIdClaim(record));
      if (invite) {
        const existing = await this.findInviteByCode(invite.code);
        const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), record.id);
        try {
          await this.dynamo.transactPut([
            { pk: `INVITE#${invite.code}`, sk: "META", type: "invite", data: claimed, ...(existing ? { expectedData: existing } : { createOnly: true }) },
            { pk: `USER#${record.id}`, sk: "PROFILE", type: "user", data: record, createOnly: true },
            ...identityRows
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
          ...identityRows
        ]);
      } catch (error) {
        if (error.code === "TransactionCanceledException") throw Object.assign(new Error("This email is already registered or registration conflicted. Please sign in or retry."), { statusCode: 409 });
        throw error;
      }
      this.loginSbIds = null;
      return record;
    }
    return this.local.write((db) => {
      if (!normalizedSbId(record)) assignInitialSbId(record, knownSbIds(db.users));
      assertUniqueSbId(db.users, record);
      if (record.wechatKey && db.wechatIndex?.[record.wechatKey]) throw Object.assign(new Error("微信已绑定账号，请重新登录。"), { statusCode: 409 });
      if (record.email && db.emailIndex[record.email]) throw Object.assign(new Error("This email is already registered."), { statusCode: 409 });
      if (invite) {
        const existing = db.invites[invite.id];
        const claimed = claimInvite(existing || (invite.bootstrap ? invite : null), record.id);
        db.invites[invite.id] = claimed;
      }
      db.users[record.id] = record;
      if (record.email) db.emailIndex[record.email] = record.id;
      if (record.wechatKey) (db.wechatIndex ||= {})[record.wechatKey] = record.id;
      return record;
    });
  },

  async listUsers({ consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.scanType("user", { consistent });
    return this.local.read((db) =>
      Object.values(db.users).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  },

  async getUserStats(userId) {
    if (this.dynamo) {
      const courses = await this.listCourses(userId);
      const perCourse = await Promise.all(
        courses.map(async (course) => {
          const [documents, messages] = await Promise.all([
            this.listDocuments(userId, course.id),
            this.listMessages(userId, course.id, 1000)
          ]);
          return { documents: documents.length, messages: messages.length };
        })
      );
      const generalMessages = await this.listMessages(userId, general.id, 1000);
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
    const apply = (existing) => ({ ...existing, ...patch,
      ...(mergeProfile ? { profile: { ...existing.profile, ...patch.profile } } : {}), updatedAt: now() });
    if (this.dynamo) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const pk = `USER#${userId}`;
        const existing = await this.dynamo.get(pk, "PROFILE", { consistent: true });
        if (!existing) return null;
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
      if (!existing) return null;
      const updated = apply(existing);
      assertUniqueSbId(db.users, updated);
      db.users[userId] = updated;
      return updated;
    });
  },

  // Compare inside the durable write: stale password checks must never overwrite a newer password.
  async updatePassword(userId, expectedHash, passwordHash) {
    const next = (existing) => {
      if (!existing || (existing.passwordHash || "") !== (expectedHash || "")) {
        throw Object.assign(new Error("密码已在其他位置更新，请重新登录后再试。"), { statusCode: 409 });
      }
      return { ...existing, passwordHash, passwordVersion: Number(existing.passwordVersion || 0) + 1, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((db) => {
      const updated = next(db.users[userId]);
      db.users[userId] = updated;
      return updated;
    });
    for (let attempt = 0; attempt < 6; attempt++) {
      const pk = `USER#${userId}`, existing = await this.dynamo.get(pk, "PROFILE", { consistent: true });
      const updated = next(existing);
      try {
        await this.dynamo.transactPut([{ pk, sk: "PROFILE", type: "user", data: updated, expectedData: existing }]);
        return updated;
      } catch (error) {
        const conflict = error.code === "TransactionCanceledException" && error.cancellationReasons?.some((reason) => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code));
        if (!conflict) throw error;
        if (attempt === 5) throw Object.assign(new Error("账号正在其他位置更新，请重试。"), { statusCode: 409 });
      }
    }
  },

  // Keep appearance separate so concurrent Learning Style/profile saves cannot erase it.
  async getUserAppearance(userId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "APPEARANCE");
    return this.local.read((db) => db.appearances?.[userId] || null);
  },

  async setUserAppearance(userId, appearance) {
    const record = { theme: appearance.theme, ...(appearance.mode === "dark" ? { mode: "dark" } : {}),
      ...(appearance.logo === "color" ? { logo: "color" } : {}),
      ...(appearance.showReplySources === true ? { showReplySources: true } : {}) };
    if (this.dynamo) return this.dynamo.put(`USER#${userId}`, "APPEARANCE", "userAppearance", record);
    return this.local.write((db) => {
      db.appearances ||= {};
      db.appearances[userId] = record;
      return record;
    });
  }
};
