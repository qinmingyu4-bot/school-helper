const fs = require("fs/promises");
const path = require("path");
const { randomInt, randomUUID } = require("crypto");
const { DynamoStore } = require("./aws-dynamodb");
const { LocalStore } = require("./local-store");
const { MEMBERSHIP_TIERS, membershipTier, isAdminRole } = require("./membership");
const { effectiveRole, inviteRole } = require("./account-roles");
const { general } = require("../public/chat-spaces");
const scheduleBatch = require("./schedule-batch");
const scheduleManagement = require("./schedule-management");
const importedCourses = require("./import-courses");
const conversations = require("../public/course-conversations");
const { RETENTION_DAYS, dateKey } = require("./usage-analytics");

function now() {
  return new Date().toISOString();
}

function documentSummary(doc) {
  const { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt } = doc;
  return { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt, ...(blankNote && doc.paperTemplate ? {paperTemplate:doc.paperTemplate} : {}), ...(blankNote && doc.blankOrientation ? {blankOrientation:doc.blankOrientation} : {}), ...(doc.originalFileName ? {originalFileName:doc.originalFileName, originalIsPdf:doc.originalIsPdf} : {}) };
}

function decodeMaterial(manifest, parts) {
  parts.sort((a, b) => a.index - b.index);
  if (parts.length !== manifest.count || parts.some((part, index) => part.index !== index)) throw new Error("Saved material is incomplete. Please upload it again.");
  return JSON.parse(parts.map((part) => part.text).join(""));
}

function authCodeKey(email, purpose) {
  return `${purpose}:${email}`;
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

class StudyBridgeDatabase {
  constructor() {
    this.mode = process.env.STUDYBRIDGE_DB || "local";
    this.local = new LocalStore(process.env.LOCAL_DB_FILE);
    this.dynamo = this.mode === "dynamodb" ? new DynamoStore() : null;
  }

  async acceptedReleaseRevisions(legacy = []) {
    if (this.dynamo) {
      const read = () => this.dynamo.query("RELEASE_ACCEPTANCE");
      let rows = await read();
      if (legacy.length) {
        const known = new Set(rows.map(row => row.revision));
        const missing = legacy.filter(revision => !known.has(revision));
        // A concurrent explicit decision must win over an imported beta mark.
        for (const revision of missing) {
          try {
            await this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance",
              { revision, accepted: true }, { createOnly: true });
          } catch (error) {
            if (error.code !== "ConditionalCheckFailedException") throw error;
          }
        }
        if (missing.length) rows = await read();
      }
      return rows.filter(row => row.accepted !== false).map(row => row.revision);
    }
    const known = await this.local.read(state => state.releaseAcceptance || {});
    const missing = legacy.filter(revision => !Object.hasOwn(known, revision));
    if (!missing.length) return Object.keys(known).filter(revision => known[revision]);
    return this.local.write(state => {
      state.releaseAcceptance ||= {};
      for (const revision of missing) state.releaseAcceptance[revision] ??= true;
      return Object.keys(state.releaseAcceptance).filter(revision => state.releaseAcceptance[revision]);
    });
  }

  async setReleaseAcceptance(revision, accepted) {
    // Keep an explicit uncheck so a legacy beta mark cannot resurrect it.
    if (this.dynamo) return this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance", { revision, accepted });
    return this.local.write(state => {
      state.releaseAcceptance ||= {};
      state.releaseAcceptance[revision] = accepted;
    });
  }

  async hiddenReleaseIds(legacy = []) {
    if (this.dynamo) {
      const read = () => this.dynamo.query("RELEASE_VISIBILITY");
      let rows = await read();
      const known = new Set(rows.map(row => row.id));
      const missing = legacy.filter(id => !known.has(id));
      for (const id of missing) {
        try {
          await this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden: true }, { createOnly: true });
        } catch (error) {
          if (error.code !== "ConditionalCheckFailedException") throw error;
        }
      }
      if (missing.length) rows = await read();
      return rows.filter(row => row.hidden).map(row => row.id);
    }
    const hiddenIds = marks => Object.keys(marks).filter(id => marks[id]);
    const known = await this.local.read(state => state.releaseVisibility || {});
    const missing = legacy.filter(id => !Object.hasOwn(known, id));
    if (!missing.length) return hiddenIds(known);
    return this.local.write(state => {
      const marks = new Map(Object.entries(state.releaseVisibility || {}));
      for (const id of missing) if (!marks.has(id)) marks.set(id, true);
      state.releaseVisibility = Object.fromEntries(marks);
      return hiddenIds(state.releaseVisibility);
    });
  }

  async setReleaseHidden(id, hidden) {
    // Keep explicit restores so a later beta import cannot hide the update again.
    if (this.dynamo) return this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden });
    return this.local.write(state => {
      state.releaseVisibility = { ...state.releaseVisibility, [id]: hidden };
    });
  }

  async getAcademicCalendar(key) {
    if (this.dynamo) return this.dynamo.get("ACADEMIC_CALENDAR", key, { consistent: true });
    return this.local.read((state) => state.academicCalendars?.[key] || null);
  }

  async putAcademicCalendar(key, calendar) {
    if (this.dynamo) return this.dynamo.put("ACADEMIC_CALENDAR", key, "academicCalendar", calendar);
    return this.local.write((state) => {
      state.academicCalendars ||= {};
      state.academicCalendars[key] = calendar;
    });
  }

  async findUserByEmail(email, { consistent = false } = {}) {
    if (this.dynamo) {
      const mapping = await this.dynamo.get(`EMAIL#${email}`, "USER", { consistent });
      return mapping ? this.getUser(mapping.userId, { consistent }) : null;
    }
    return this.local.read((db) => {
      const userId = db.emailIndex[email];
      return userId ? db.users[userId] : null;
    });
  }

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
  }

  async getUser(userId, { consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "PROFILE", { consistent });
    return this.local.read((db) => db.users[userId] || null);
  }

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
  }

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
  }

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
    });
  }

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
  }

  async setUserAccess(userId, level, actorId, expectedLevel, creators) {
    const levels = [...MEMBERSHIP_TIERS, "co-admin"];
    if (!levels.includes(level) || !levels.includes(expectedLevel)) {
      throw Object.assign(new Error("请选择普通用户、Plus、Pro 或 Co-admin。"), { statusCode: 400 });
    }
    return this.changeUserClassification(userId, user => {
      if (!user) throw Object.assign(new Error("用户不存在，请刷新列表。"), { statusCode: 404 });
      const role = effectiveRole(user, creators);
      if (role === "admin") throw Object.assign(new Error("管理员身份受保护。"), { statusCode: 403 });
      const current = role === "co-admin" ? role : membershipTier(user);
      if (current === level) return { user, changed: false };
      if (current !== expectedLevel) throw Object.assign(new Error("用户分类已在其他位置更新，请核对后再试。"), { statusCode: 409 });
      const timestamp = now();
      const nextRole = level === "co-admin" ? "co-admin" : "student";
      return { changed: true, user: { ...user, role: nextRole, membershipTier: level,
        ...(role !== nextRole ? { betaRoleVersion: randomUUID() } : {}),
        membershipSource: "admin", membershipUpdatedBy: actorId, membershipUpdatedAt: timestamp, updatedAt: timestamp } };
    });
  }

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
  }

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
  }

  async listUsers({ consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.scanType("user", { consistent });
    return this.local.read((db) =>
      Object.values(db.users).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  }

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
  }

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
  }

  async listInvites() {
    if (this.dynamo) return this.dynamo.scanType("invite");
    return this.local.read((db) =>
      Object.values(db.invites || {}).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  }

  async findInviteByCode(code) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!normalized) return null;
    if (this.dynamo) return this.dynamo.get(`INVITE#${normalized}`, "META");
    return this.local.read((db) => Object.values(db.invites || {}).find((invite) => invite.code === normalized) || null);
  }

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
  }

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

  async createAuthCode(record) {
    const next = { ...record, createdAt: record.createdAt || now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`AUTH#${next.email}`, next.purpose, "authCode", next);
    return this.local.write((db) => {
      db.authCodes ||= {};
      db.authCodes[authCodeKey(next.email, next.purpose)] = next;
      return next;
    });
  }

  async getAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.get(`AUTH#${email}`, purpose, { consistent: true });
    return this.local.read((db) => db.authCodes?.[authCodeKey(email, purpose)] || null);
  }

  async deleteAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.delete(`AUTH#${email}`, purpose);
    return this.local.write((db) => {
      if (db.authCodes) delete db.authCodes[authCodeKey(email, purpose)];
    });
  }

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
  }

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
  }

  // Keep appearance separate so concurrent Learning Style/profile saves cannot erase it.
  async getUserAppearance(userId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "APPEARANCE");
    return this.local.read((db) => db.appearances?.[userId] || null);
  }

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

  async createSession(session) {
    const record = { ...session, createdAt: now() };
    if (this.dynamo) await this.dynamo.put(`SESSION#${record.tokenHash}`, "META", "session", record);
    else await this.local.write((db) => { db.sessions[record.tokenHash] = record; });
    await this.recordUserActivity(record.userId).catch(() => console.warn("Unable to record login activity."));
    return record;
  }

  async recordUserActivity(userId, timestamp = Date.now()) {
    const record = { userId, lastSeenAt: new Date(timestamp).toISOString() };
    const needsUpdate = (existing) => !Number.isFinite(Date.parse(existing?.lastSeenAt)) || timestamp - Date.parse(existing.lastSeenAt) >= 60000;
    if (this.dynamo) {
      const existing = await this.dynamo.get(`USER#${userId}`, "ACTIVITY");
      if (!needsUpdate(existing)) return existing;
      // Keep presence separate from profiles, and reject stale concurrent heartbeats.
      try {
        await this.dynamo.transactPut([{ pk: `USER#${userId}`, sk: "ACTIVITY", type: "userActivity", data: record,
          ...(existing ? { expectedData: existing } : { createOnly: true }) }]);
      } catch (error) {
        if (error.code !== "TransactionCanceledException" || error.cancellationReasons?.[0]?.Code !== "ConditionalCheckFailed") throw error;
        return this.dynamo.get(`USER#${userId}`, "ACTIVITY");
      }
      return record;
    }
    const existing = await this.local.read((db) => db.userActivity?.[userId]);
    if (!needsUpdate(existing)) return existing;
    return this.local.write((db) => {
      db.userActivity ||= {};
      if (needsUpdate(db.userActivity[userId])) db.userActivity[userId] = record;
      return db.userActivity[userId];
    });
  }

  async getUserActivity(userId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "ACTIVITY", { consistent: true });
    return this.local.read((db) => db.userActivity?.[userId] || null);
  }

  async listUserActivity() {
    if (this.dynamo) return this.dynamo.scanType("userActivity");
    return this.local.read((db) => Object.values(db.userActivity || {}));
  }

  async usageStart(start) {
    if (this.dynamo) {
      const existing = await this.dynamo.get("USAGE", "START", { consistent: true });
      if (existing) return existing.since;
      try {
        await this.dynamo.transactPut([{ pk: "USAGE", sk: "START", type: "usageStart", data: { since: start }, createOnly: true }]);
        return start;
      } catch (error) {
        if (error.code !== "TransactionCanceledException") throw error;
        const winner = await this.dynamo.get("USAGE", "START", { consistent: true });
        if (!winner) throw error;
        return winner.since;
      }
    }
    return this.local.write((db) => {
      if (db.usageSince) return { since: db.usageSince, existing: true };
      db.usageSince = start;
      return { since: start };
    }, { skipSave: (result) => result.existing }).then((result) => result.since);
  }

  async updateUsageRecord(pk, sk, type, update, expiresAt) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      const data = update(previous);
      if (!data) return;
      try {
        await this.dynamo.transactPut([{ pk, sk, type, data, expiresAt,
          ...(previous ? { expectedData: previous } : { createOnly: true }) }]);
        return;
      } catch (error) {
        const retryable = error.code === "TransactionConflictException" || error.code === "TransactionCanceledException" &&
          ["ConditionalCheckFailed", "TransactionConflict"].includes(error.cancellationReasons?.[0]?.Code);
        if (!retryable || attempt === 7) throw error;
        await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1) + randomInt(10)));
      }
    }
  }

  async writeUsageDay(event, merge) {
    const update = (previous) => event.action === "presence" && previous?.active ? null : merge(previous, event);
    if (this.dynamo) {
      const expiresAt = Date.parse(event.day) / 1000 + RETENTION_DAYS * 86400;
      return this.updateUsageRecord(`USAGE#${event.day}`, event.userId, "usageDay", update, expiresAt);
    }
    if (event.action === "presence" && await this.local.read((db) => db.usageDays?.[event.day]?.[event.userId]?.active)) return;
    return this.local.write((db) => {
      db.usageDays ||= {};
      const day = db.usageDays[event.day] ||= {};
      const updated = update(day[event.userId]);
      if (updated) day[event.userId] = updated;
      const cutoff = dateKey(Date.now() - (RETENTION_DAYS - 1) * 86400000);
      for (const key of Object.keys(db.usageDays)) if (key < cutoff) delete db.usageDays[key];
      return Boolean(updated);
    }, { skipSave: (changed) => !changed });
  }

  async listUsageDays(days, userId) {
    if (!this.dynamo) return this.local.read((db) => days.flatMap((day) => {
      const rows = db.usageDays?.[day] || {};
      return userId ? [rows[userId]].filter(Boolean) : Object.values(rows);
    }));
    const rows = [];
    for (let offset = 0; offset < days.length; offset += 6) {
      const batch = await Promise.all(days.slice(offset, offset + 6).map((day) => userId
        ? this.dynamo.get(`USAGE#${day}`, userId, { consistent: true })
        : this.dynamo.query(`USAGE#${day}`)));
      rows.push(...batch.flat().filter(Boolean));
    }
    return rows;
  }

  async getUsageSteps(userId) {
    if (this.dynamo) return (await this.dynamo.get(`USER#${userId}`, "USAGE_STEPS", { consistent: true })) || {};
    return this.local.read((db) => db.usageSteps?.[userId] || {});
  }

  async markUsageSteps(userId, steps, at) {
    const update = (previous = {}) => {
      const changes = [...steps].filter((step) => !previous[step] || previous[step] > at);
      return changes.length ? { ...previous, ...Object.fromEntries(changes.map((step) => [step, at])) } : null;
    };
    if (this.dynamo) return this.updateUsageRecord(`USER#${userId}`, "USAGE_STEPS", "usageSteps", (value) => update(value || {}));
    return this.local.write((db) => {
      const result = update(db.usageSteps?.[userId]);
      if (!result) return false;
      db.usageSteps ||= {};
      db.usageSteps[userId] = result;
      return true;
    }, { skipSave: (changed) => !changed });
  }

  async getSession(tokenHash) {
    if (this.dynamo) return this.dynamo.get(`SESSION#${tokenHash}`, "META", { consistent: true });
    return this.local.read((db) => db.sessions[tokenHash] || null);
  }

  async deleteSession(tokenHash) {
    if (this.dynamo) return this.dynamo.delete(`SESSION#${tokenHash}`, "META");
    return this.local.write((db) => {
      delete db.sessions[tokenHash];
    });
  }

  async listCourses(userId) {
    if (this.dynamo) return (await this.dynamo.query(`USER#${userId}`, "COURSE#")).filter((item) => !item.kind);
    return this.local.read((db) =>
      Object.values(db.courses)
        .filter((course) => course.userId === userId)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    );
  }

  async createCourse(course) {
    const record = { ...course, createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `COURSE#${record.id}`, "course", record);
    return this.local.write((db) => {
      db.courses[record.id] = record;
      return record;
    });
  }

  async getCourse(userId, courseId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}`);
    return this.local.read((db) => {
      const course = db.courses[courseId];
      return course?.userId === userId ? course : null;
    });
  }

  async setCourseArchived(userId, courseId, archived) {
    const update = (course) => {
      if (!course || course.userId !== userId) return null;
      if (Boolean(course.archivedAt) === archived) return course;
      return { ...course, archivedAt: archived ? now() : null, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((state) => {
      const course = update(state.courses[courseId]);
      if (course) state.courses[courseId] = course;
      return course;
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}`;
      const before = await this.dynamo.get(pk, sk, { consistent: true });
      const after = update(before);
      if (!after || after === before) return after;
      try {
        await this.dynamo.transactPut([{ pk, sk, type: "course", data: after, expectedData: before }]);
        return after;
      } catch (error) {
        if (error.code !== "TransactionCanceledException") throw error;
      }
    }
    throw Object.assign(new Error("课程状态刚刚发生变化，请刷新后重试。"), { statusCode: 409 });
  }

  async deleteCourse(userId, courseId) {
    await this.deleteMaterials(userId, courseId);
    if (this.dynamo) {
      const items = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}`);
      await Promise.all([
        this.dynamo.delete(`USER#${userId}`, `COURSE#${courseId}`),
        ...items.map((item) => {
          if (item.id === courseId) return null;
          const sk = item.kind === "courseNotes" ? item.sk : item.kind === "gradePlan" ? `COURSE#${courseId}#GRADES` : item.kind === "learningState" ? `COURSE#${courseId}#LEARNING` : item.kind === "learningQuiz" ? `COURSE#${courseId}#QUIZ#${item.id}` : item.kind === "message" ? `COURSE#${courseId}#MSG#${item.createdAt}#${item.id}` : item.kind === "conversation" ? `COURSE#${courseId}#CONV#${item.id}` : item.kind === "studyJob" ? `COURSE#${courseId}#STUDYJOB#${item.id}` : `COURSE#${courseId}#DOC#${item.id}`;
          if (item.kind === "studyJob") return Promise.all([this.dynamo.delete(`USER#${userId}`, sk), this.dynamo.delete("STUDY_QUEUE", `JOB#${item.id}`)]);
          return this.dynamo.delete(`USER#${userId}`, sk);
        }).filter(Boolean)
      ]);
      return;
    }
    return this.local.write((db) => {
      delete db.courses[courseId];
      for (const collection of [db.learningStates, db.learningQuizzes, db.gradePlans, db.courseNotes]) for (const [key, item] of Object.entries(collection || {})) {
        if (item.userId === userId && item.courseId === courseId) delete collection[key];
      }
      for (const [id, job] of Object.entries(db.studyJobs || {})) if (job.userId === userId && job.courseId === courseId) delete db.studyJobs[id];
      for (const [key, conversation] of Object.entries(db.conversations || {})) {
        if (conversation.userId === userId && conversation.courseId === courseId) delete db.conversations[key];
      }
      Object.keys(db.documents).forEach((id) => {
        if (db.documents[id].courseId === courseId && db.documents[id].userId === userId) delete db.documents[id];
      });
      Object.keys(db.messages).forEach((id) => {
        if (db.messages[id].courseId === courseId && db.messages[id].userId === userId) delete db.messages[id];
      });
    });
  }

  async listDocuments(userId, courseId, { summary = false } = {}) {
    const documents = this.dynamo
      ? await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#DOC#`)
      : await this.local.read((db) => Object.values(db.documents)
        .filter((doc) => doc.userId === userId && doc.courseId === courseId)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    if (summary) return documents.map(documentSummary);
    if (!this.dynamo) return documents;
    return Promise.all(documents.map(async (doc) => doc.materialStored
      ? { ...doc, text: (await this.readMaterial(userId, courseId, `DOC#${doc.id}`)).text }
      : doc));
  }

  async getDocumentHeader(userId,courseId,id) {
    const doc=this.dynamo ? await this.dynamo.get(`USER#${userId}`,`COURSE#${courseId}#DOC#${id}`,{consistent:true})
      : await this.local.read(state=>state.documents[id]);
    return doc?.userId===userId && doc.courseId===courseId ? doc : null;
  }

  async readDocumentContent(userId, courseId, id) {
    const doc = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${id}`, { consistent: true })
      : await this.local.read((db) => db.documents[id]);
    if (!doc || doc.userId !== userId || doc.courseId !== courseId) return null;
    const text = this.dynamo && doc.materialStored
      ? (await this.readMaterial(userId, courseId, `DOC#${id}`)).text
      : doc.text;
    return { ...documentSummary(doc), text };
  }

  // Publish all records and private originals from a ZIP in one commit.
  async createArchiveDocuments(documents, { courseGuard, materials = [] } = {}) {
    const records = documents.map(document => ({ ...document, kind: "document", createdAt: now(), updatedAt: now() }));
    const { userId, courseId } = records[0];
    const materialCommit = require("./material-commit");
    const removed = () => Object.assign(new Error("Course not found."), { statusCode: 404 });
    const duplicate = () => Object.assign(new Error("Document already exists."), { code: "DocumentExists", statusCode: 409 });
    if (courseGuard && (courseGuard.id !== courseId || courseGuard.userId !== userId)) throw removed();
    if (records.some(r => r.courseId !== courseId || r.userId !== userId)) throw removed();
    if (new Set(records.map(r => r.id)).size !== records.length) throw duplicate();
    const createLocal = state => {
      if (courseGuard && (state.courses[courseId]?.id !== courseId || state.courses[courseId].userId !== userId)) throw removed();
      if (records.some(record => state.documents[record.id])) throw duplicate();
      for (const record of records) state.documents[record.id] = record;
      return records;
    };
    if (!this.dynamo) {
      return materialCommit.saveLocal(this.local, userId, courseId, materials, createLocal);
    }

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}`;
    const parts = [...materials], writes = [];
    if (courseGuard) writes.push({ pk, sk, type: "course", expectedData: courseGuard, checkOnly: true });
    for (const record of records) {
      const materialStored = Buffer.byteLength(record.text || "", "utf8") >= 60000;
      const data = materialStored ? { ...record, text: "", materialStored } : { ...record, materialStored };
      if (materialStored) parts.push({ id: `DOC#${record.id}`, value: { text: record.text } });
      writes.push({ pk, sk: `${sk}#DOC#${record.id}`, type: "document", data, createOnly: true });
    }
    if (parts.length + writes.length > 100) {
      throw Object.assign(new Error("ZIP 中的大文件或图片过多，请分批上传。"), { statusCode: 400 });
    }
    try {
      await materialCommit.saveCloud(this.dynamo, userId, courseId, parts, writes);
    } catch (error) {
      if (error.code === "TransactionCanceledException") {
        if (courseGuard && !await this.dynamo.get(pk, sk, { consistent: true })) throw removed();
        error.statusCode = 409;
      }
      throw error;
    }
    return records;
  }

  async createDocument(document, {courseGuard} = {}) {
    const record = { ...document, kind: "document", createdAt: now(), updatedAt: now() };
    if (this.dynamo) {
      const stored = await this.documentRecord(record);
      if (courseGuard) {
        const pk = `USER#${record.userId}`;
        await this.dynamo.transactPut([
          { pk, sk: `COURSE#${record.courseId}`, type: "course", expectedData: courseGuard, checkOnly: true },
          { pk, sk: `COURSE#${record.courseId}#DOC#${record.id}`, type: "document", data: stored, createOnly: true }
        ]);
        return record;
      }
      await this.dynamo.put(
        `USER#${record.userId}`,
        `COURSE#${record.courseId}#DOC#${record.id}`,
        "document",
        stored
      );
      return record;
    }
    return this.local.write((db) => {
      if (courseGuard && db.courses[record.courseId]?.userId !== record.userId) throw new Error("Course removed.");
      if (courseGuard && db.documents[record.id]) throw Object.assign(new Error("Document already exists."), {code:"DocumentExists"});
      db.documents[record.id] = record;
      return record;
    });
  }

  async ensureImportedCourses(userId, names, term) {
    if (!Array.isArray(names) || names.length > 200) throw new Error("课程数量无效。");
    if (!this.dynamo) return this.local.write((state) => {
      const result = importedCourses.prepareCourses(userId, names, Object.values(state.courses), term);
      result.createdCourses.forEach((course) => { state.courses[course.id] = course; });
      return result;
    }, { skipSave: (result) => !result.createdCourses.length });
    const createdCourses = [], matched = new Map();
    // Limit transactions to 80 course records plus the shared import guard.
    for (let offset = 0; offset < names.length; offset += 80) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const pk = `USER#${userId}`, sk = "SCHEDULE#IMPORT";
        const guard = await this.dynamo.get(pk, sk, { consistent: true });
        const result = importedCourses.prepareCourses(userId, names.slice(offset, offset + 80), await this.listCourses(userId), term, names);
        if (result.createdCourses.length) {
          const writes = result.createdCourses.map((course) => ({ pk, sk: `COURSE#${course.id}`, type: "course", data: course, createOnly: true }));
          writes.push({ pk, sk, type: "scheduleImportGuard", data: { version: result.createdCourses[0].id }, ...(guard ? { expectedData: guard } : { createOnly: true }) });
          try { await this.dynamo.transactPut(writes); }
          catch (error) { if (error.code === "TransactionCanceledException" && attempt < 3) continue; throw error; }
        }
        createdCourses.push(...result.createdCourses);
        result.courses.forEach((course) => matched.set(course.id, course));
        break;
      }
    }
    return { courses: [...matched.values()], createdCourses };
  }

  async importScheduleBatch(userId, items) {
    if (!this.dynamo) return this.local.write((state) => {
      const result = scheduleBatch.prepareBatch(userId, items, Object.values(state.courses), Object.values(state.documents));
      if (result.newCourse) state.courses[result.course.id] = result.course;
      result.records.forEach((record) => { state.documents[record.id] = record; });
      return result;
    }, { skipSave: (result) => !result.saved });
    // The guard makes concurrent imports retry a fresh, consistent duplicate
    // check, including when more than one Node process handles the same user.
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = "SCHEDULE#IMPORT";
      const guard = await this.dynamo.get(pk, sk, { consistent: true });
      const courses = await this.listCourses(userId);
      const documents = (await Promise.all(courses.map((course) => this.listDocuments(userId, course.id)))).flat();
      const result = scheduleBatch.prepareBatch(userId, items, courses, documents);
      if (!result.saved) return result;
      const writes = result.records.map((record) => ({ pk, sk: `COURSE#${record.courseId}#DOC#${record.id}`, type: "document", data: record, createOnly: true }));
      if (result.newCourse) writes.push({ pk, sk: `COURSE#${result.course.id}`, type: "course", data: result.course, createOnly: true });
      writes.push({ pk, sk, type: "scheduleImportGuard", data: { version: result.records[0].id }, ...(guard ? { expectedData: guard } : { createOnly: true }) });
      try { await this.dynamo.transactPut(writes); return result; }
      catch (error) {
        if (error.code !== "TransactionCanceledException" || attempt === 3) throw error;
      }
    }
  }

  async manageScheduleItems(userId, body) {
    const request = scheduleManagement.normalizeRequest(body);
    if (!this.dynamo) return this.local.write((state) => {
      const result = scheduleManagement.prepareChanges(userId, request, Object.values(state.courses), Object.values(state.documents));
      for (const { before, after } of result.changes) {
        if (after) state.documents[after.id] = after;
        else delete state.documents[before.id];
      }
      return { changed: result.changes.length, items: result.items };
    }, { skipSave: (result) => !result.changed });
    const courses = await this.listCourses(userId);
    const raw = await Promise.all(request.items.map(({ courseId, docId }) => this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${docId}`, { consistent: true })));
    const documents = await Promise.all(raw.filter(Boolean).map(async (doc) => doc.materialStored ? { ...doc, text: (await this.readMaterial(userId, doc.courseId, `DOC#${doc.id}`)).text } : doc));
    const result = scheduleManagement.prepareChanges(userId, request, courses, documents);
    if (result.changes.length) {
      const writes = result.changes.map(({ before, after }) => ({ pk: `USER#${userId}`, sk: `COURSE#${before.courseId}#DOC#${before.id}`, type: "document",
        ...(after ? { data: after } : { deleteOnly: true }), expectedData: raw.find((doc) => doc?.id === before.id && doc.courseId === before.courseId) }));
      try { await this.dynamo.transactPut(writes); }
      catch (error) {
        if (error.code === "TransactionCanceledException") throw Object.assign(new Error("安排刚刚发生变化，请刷新日程后重试。"), { statusCode: 409 });
        throw error;
      }
    }
    return { changed: result.changes.length, items: result.items };
  }

  async updateDocument(userId, courseId, documentId, patch, expectedUpdatedAt) {
    const conflict = () => Object.assign(new Error("资料已在另一处更新，请刷新后重试。"), { statusCode: 409 });
    const apply = existing => {
      if (!existing || existing.userId !== userId || existing.courseId !== courseId) return null;
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw conflict();
      const timestamp = Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1);
      return { ...existing, ...patch, id: documentId, userId, courseId, kind: "document", updatedAt: new Date(timestamp).toISOString() };
    };
    if (!this.dynamo) return this.local.write(state => {
      const updated = apply(state.documents[documentId]);
      if (updated) state.documents[documentId] = updated;
      return updated;
    }, { skipSave: result => !result });

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#DOC#${documentId}`;
    const existing = await this.dynamo.get(pk, sk, { consistent: true });
    const updated = apply(existing);
    if (!updated) return null;
    const preserveBody = existing.materialStored && patch.text === undefined;
    const materialStored = preserveBody || Buffer.byteLength(updated.text || "", "utf8") >= 60000;
    const data = { ...updated, materialStored, text: materialStored ? "" : updated.text };
    const documentWrite = { pk, sk, type: "document", data, expectedData: existing };
    try {
      if (preserveBody) updated.text = (await this.readMaterial(userId, courseId, `DOC#${documentId}`)).text;
      if (materialStored && !preserveBody) {
        await this.writeMaterial(userId, courseId, `DOC#${documentId}`, { text: updated.text }, { documentWrite });
      } else await this.dynamo.transactPut([documentWrite]);
      return updated;
    } catch (error) {
      if (error.code !== "TransactionCanceledException") throw error;
      if (!await this.dynamo.get(pk, sk, { consistent: true })) return null;
      if (error.cancellationReasons?.some(reason => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code))) throw conflict();
      throw error;
    }
  }

  async deleteDocument(userId, courseId, documentId) {
    // Remove the document first so an overlapping edit cannot publish a new body during cleanup.
    if (this.dynamo) {
      await this.dynamo.delete(`USER#${userId}`, `COURSE#${courseId}#DOC#${documentId}`);
      const notes = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#NOTES#${documentId}#`);
      await Promise.all(notes.map(note => this.dynamo.delete(`USER#${userId}`, note.sk)));
    } else await this.local.write(state => {
      if (state.documents[documentId]?.userId === userId && state.documents[documentId]?.courseId === courseId) delete state.documents[documentId];
      for (const [key, note] of Object.entries(state.courseNotes || {})) if (note.userId === userId && note.courseId === courseId && note.documentId === documentId) delete state.courseNotes[key];
    });
    await this.deleteMaterials(userId, courseId, `DOC#${documentId}#`);
    await this.deleteMaterials(userId, courseId, `DOCFILE#${documentId}#`);
  }

  async documentRecord(record) {
    if (Buffer.byteLength(record.text || "", "utf8") < 60000) return { ...record, materialStored: false };
    await this.writeMaterial(record.userId, record.courseId, `DOC#${record.id}`, { text: record.text });
    return { ...record, text: "", materialStored: true };
  }

  async writeMaterial(userId, courseId, id, value, { concurrency = 1, documentWrite } = {}) {
    if (!this.dynamo) {
      const file = await require("./material-files").write(this.local.file, userId, courseId, id, value);
      return this.local.write((state) => {
        state.materials ||= {};
        state.materials[`${userId}#${courseId}#${id}`] = { userId, courseId, id, file };
      });
    }
    const serialized = JSON.stringify(value);
    const revision = require("crypto").randomUUID();
    const parts = [];
    // 60k UTF-16 units remain below DynamoDB's item limit even with escaping.
    for (let offset = 0; offset < serialized.length; offset += 60000) parts.push(serialized.slice(offset, offset + 60000));
    for (let offset = 0; offset < parts.length; offset += concurrency) {
      const writes = parts.slice(offset, offset + concurrency).map((text, item) => {
        const index = offset + item;
        const sk = `${id}#PART#${revision}#${String(index).padStart(6, "0")}`;
        return this.dynamo.put(`MATERIAL#${userId}#${courseId}`, sk, "materialPart", { sk, index, text });
      });
      // Settle every in-flight part before callers clean up a failed upload.
      const results = await Promise.allSettled(writes);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    }
    // Publish the manifest only after every part is durable.
    const sk = `${id}#META`;
    const pk = `MATERIAL#${userId}#${courseId}`;
    const data = { sk, id, revision, count: parts.length, bytes: Buffer.byteLength(serialized, "utf8") };
    if (!documentWrite) return this.dynamo.put(pk, sk, "material", data);
    try {
      await this.dynamo.transactPut([documentWrite, { pk, sk, type: "material", data }]);
    } catch (error) {
      // Only a definitively rejected transaction is safe to clean up.
      if (error.code === "TransactionCanceledException") await this.deleteMaterials(userId, courseId, `${id}#PART#${revision}#`);
      throw error;
    }
  }

  async readMaterial(userId, courseId, id) {
    if (!this.dynamo) {
      const record = await this.local.read((state) => state.materials?.[`${userId}#${courseId}#${id}`] || null);
      if (!record) return null;
      if (record.file) return require("./material-files").read(this.local.file, userId, courseId, id, record.file);
      return record.value ?? null;
    }
    const pk = `MATERIAL#${userId}#${courseId}`;
    const manifest = await this.dynamo.get(pk, `${id}#META`, { consistent: true });
    if (!manifest) throw new Error("Saved material is missing. Please upload it again.");
    const parts = await this.dynamo.query(pk, `${id}#PART#${manifest.revision}#`);
    return decodeMaterial(manifest, parts);
  }

  async saveChatAttachments(userId, courseId, messageId, attachments, reference) {
    if (!attachments.length) return null;
    const id = reference || `CHAT#${now()}#${messageId}`;
    const sourceId = `STUDYSOURCE#${id}`;
    await this.writeMaterial(userId, courseId, sourceId, attachments.map(({ dataUrl, figures, ...item }) => item));
    try { await this.writeMaterial(userId, courseId, id, attachments); }
    catch (error) {
      if (!reference) await this.deleteMaterials(userId, courseId, sourceId + "#").catch(() => {});
      throw error;
    }
    return id;
  }

  async chatFileNumbers(userId, courseId, conversationId, groups) {
    const prefix = "FILENUM#" + encodeURIComponent(conversationId) + "#";
    const pk = `MATERIAL#${userId}#${courseId}`;
    if (!this.dynamo) {
      const key = `${userId}#${courseId}#${prefix}`;
      const saved = await this.local.read(state => state.materials?.[key]?.starts);
      if (saved && groups.every(group => saved[group.id])) return saved;
      return this.local.write(state => {
        const starts = {};
        state.materials ||= {};
        const ledger = state.materials[key] || { id: prefix, userId, courseId, starts: {}, next: 1 };
        let changed = false;
        for (const { id, files } of groups) {
          if (!ledger.starts[id]) {
            ledger.starts[id] = ledger.next;
            ledger.next += files.length;
            changed = true;
          }
          starts[id] = ledger.starts[id];
        }
        if (changed) state.materials[key] = ledger;
        return { starts, changed };
      }, { skipSave: result => !result.changed }).then(result => result.starts);
    }
    const saved = await this.dynamo.query(pk, prefix);
    const starts = Object.fromEntries(saved.filter(row => row.reference).map(row => [row.reference, row.first]));
    for (const { id, files } of groups) {
      if (starts[id]) continue;
      const sk = prefix + id;
      for (let attempt = 0; ; attempt++) {
        const previous = await this.dynamo.get(pk, prefix, { consistent: true });
        const existing = await this.dynamo.get(pk, sk, { consistent: true });
        if (existing) { starts[id] = existing.first; break; }
        const first = previous?.next || 1;
        try {
          await this.dynamo.transactPut([
            { pk, sk: prefix, type: "chatFileCounter", data: { sk: prefix, next: first + files.length }, ...(previous ? { expectedData: previous } : { createOnly: true }) },
            { pk, sk, type: "chatFileNumbers", data: { sk, reference: id, first }, createOnly: true }
          ]);
          starts[id] = first;
          break;
        } catch (error) {
          if (!["TransactionCanceledException", "TransactionConflictException"].includes(error.code) || attempt >= 7) throw error;
          await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 8));
        }
      }
    }
    return starts;
  }

  async listChatAttachmentSources(userId, courseId, conversationId) {
    const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
    const groups = [], seen = new Set();
    const add = async (id, original) => {
      if (seen.has(id)) return;
      seen.add(id);
      let attachments = await this.readMaterial(userId, courseId, `STUDYSOURCE#${id}`).catch((error) => { if (/material is missing/i.test(error.message)) return null; throw error; });
      if (!attachments) {
        attachments = (original || await this.readMaterial(userId, courseId, id)).map(({ dataUrl, figures, ...item }) => item);
        await this.writeMaterial(userId, courseId, `STUDYSOURCE#${id}`, attachments);
      }
      groups.push({ id, attachments });
    };
    for (const message of messages) if (message.attachmentRef) await add(message.attachmentRef);
    if (messages.some((message) => message.attachments?.length && !message.attachmentRef)) {
      for (const group of await this.listChatAttachmentGroups(userId, courseId, conversationId)) await add(group.id, group.attachments);
    }
    return groups.sort((a, b) => a.id.localeCompare(b.id));
  }

  async listChatAttachments(userId, courseId, conversationId = null) {
    let groups = await this.listChatAttachmentGroups(userId, courseId, conversationId);
    if (conversationId !== null) {
      const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
      const ids = new Set(messages.map((message) => message.id));
      groups = groups.filter((group) => ids.has(group.id.split("#").at(-1)));
    }
    return groups.flatMap((item) => item.attachments);
  }

  async listChatAttachmentGroups(userId, courseId, conversationId = null) {
    const messageIds = conversationId === null ? null : new Set((await this.listMessages(userId, courseId, Infinity, conversationId)).map((message) => message.id));
    if (!this.dynamo) {
      const records = await this.local.read((state) => Object.values(state.materials || {})
      .filter((item) => item.userId === userId && item.courseId === courseId && item.id.startsWith("CHAT#") && (!messageIds || messageIds.has(item.id.split("#").at(-1))))
        .sort((a, b) => a.id.localeCompare(b.id)));
      const groups = [];
      for (const record of records) groups.push({ id: record.id, attachments: record.file
        ? await require("./material-files").read(this.local.file, userId, courseId, record.id, record.file) : record.value });
      return groups;
    }
    const rows = await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#");
    const manifests = rows.filter((item) => item.sk.endsWith("#META") && (!messageIds || messageIds.has(item.id.split("#").at(-1)))).sort((a, b) => a.id.localeCompare(b.id));
    return manifests.map((item) => ({ id: item.id, attachments: decodeMaterial(item, rows.filter((part) => part.sk.startsWith(`${item.id}#PART#${item.revision}#`))) }));
  }

  async deleteMaterials(userId, courseId, prefix = "") {
    if (this.dynamo) {
      const pk = `MATERIAL#${userId}#${courseId}`;
      const rows = await this.dynamo.query(pk, prefix);
      for (const row of rows) await this.dynamo.delete(pk, row.sk);
      return;
    }
    const removed = await this.local.write((state) => {
      const ids = [];
      for (const [key, item] of Object.entries(state.materials || {})) {
        if (item.userId === userId && item.courseId === courseId && (!prefix || item.id === prefix.replace(/#$/, "") || item.id.startsWith(prefix))) { ids.push(item.id); delete state.materials[key]; }
      }
      return ids;
    });
    for (const id of removed) await require("./material-files").remove(this.local.file, userId, courseId, id);
  }

  async listMessages(userId, courseId, limit = 80, conversationId = null) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#MSG#`);
      return rows.filter((message) => conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId).slice(-limit);
    }
    return this.local.read((db) =>
      Object.values(db.messages)
        .filter((message) => message.userId === userId && message.courseId === courseId)
        .filter((message) => conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit)
    );
  }

  async listClassmates(userId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmate", { consistent: true });
      return rows
        .filter((item) => Array.isArray(item.userIds) && item.userIds.includes(userId))
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    }
    return this.local.read((db) =>
      Object.values(db.classmates || {})
        .filter((item) => Array.isArray(item.userIds) && item.userIds.includes(userId))
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    );
  }

  async hasUnreadDirectMessages(userId) {
    if (this.dynamo) {
      for (const chat of await this.listClassmates(userId)) {
        if ((await this.listDirectMessages(chat.id, Infinity)).some((message) => message.senderId !== userId && !message.readAt)) return true;
      }
      return false;
    }
    return this.local.read((state) => {
      const chats = new Set(Object.values(state.classmates || {}).filter((chat) => chat.userIds?.includes(userId)).map((chat) => chat.id));
      return Object.values(state.directMessages || {}).some((message) => chats.has(message.chatId) && message.senderId !== userId && !message.readAt);
    });
  }

  async getClassmate(userId, classmateId) {
    if (this.dynamo) {
      const row = await this.dynamo.get(`CLASSMATE#${classmateId}`, "META", { consistent: true });
      return row?.userIds?.includes(userId) ? row : null;
    }
    return this.local.read((db) => {
      const row = db.classmates?.[classmateId];
      return row?.userIds?.includes(userId) ? row : null;
    });
  }

  async findClassmateByUsers(userId, peerId) {
    const [a, b] = [userId, peerId].sort();
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmate");
      return rows.find((item) => item.userIds?.[0] === a && item.userIds?.[1] === b) || null;
    }
    return this.local.read((db) =>
      Object.values(db.classmates || {}).find((item) => item.userIds?.[0] === a && item.userIds?.[1] === b) || null
    );
  }

  async createClassmate(connection) {
    const record = {
      ...connection,
      userIds: [...connection.userIds].sort(),
      kind: "classmate",
      createdAt: now(),
      updatedAt: now()
    };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE#${record.id}`, "META", "classmate", record);
    return this.local.write((db) => {
      db.classmates ||= {};
      db.classmates[record.id] = record;
      return record;
    });
  }

  async listClassmateRequests(userId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest", { consistent: true });
      return rows
        .filter((item) => item.fromUserId === userId || item.toUserId === userId)
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    }
    return this.local.read((db) =>
      Object.values(db.classmateRequests || {})
        .filter((item) => item.fromUserId === userId || item.toUserId === userId)
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    );
  }

  async findClassmateRequestByUsers(fromUserId, toUserId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest");
      return rows.find((item) => item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending") || null;
    }
    return this.local.read((db) =>
      Object.values(db.classmateRequests || {}).find(
        (item) => item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending"
      ) || null
    );
  }

  async createClassmateRequest(request) {
    const record = { ...request, kind: "classmateRequest", status: request.status || "pending", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE_REQUEST#${record.id}`, "META", "classmateRequest", record);
    return this.local.write((db) => {
      db.classmateRequests ||= {};
      db.classmateRequests[record.id] = record;
      return record;
    });
  }

  async getClassmateRequest(userId, requestId) {
    if (this.dynamo) {
      const row = await this.dynamo.get(`CLASSMATE_REQUEST#${requestId}`, "META", { consistent: true });
      return row?.fromUserId === userId || row?.toUserId === userId ? row : null;
    }
    return this.local.read((db) => {
      const row = db.classmateRequests?.[requestId];
      return row?.fromUserId === userId || row?.toUserId === userId ? row : null;
    });
  }

  async updateClassmateRequest(requestId, patch) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest");
      const existing = rows.find((item) => item.id === requestId);
      if (!existing) return null;
      const updated = { ...existing, ...patch, updatedAt: now() };
      await this.dynamo.put(`CLASSMATE_REQUEST#${updated.id}`, "META", "classmateRequest", updated);
      return updated;
    }
    return this.local.write((db) => {
      const existing = db.classmateRequests?.[requestId];
      if (!existing) return null;
      db.classmateRequests[requestId] = { ...existing, ...patch, updatedAt: now() };
      return db.classmateRequests[requestId];
    });
  }

  async localClassmateSummaries(connections, viewerId) {
    if (this.dynamo) return null;
    const summaries = new Map(connections.map(({ id }) => [id, { last: null, unread: 0 }]));
    if (!summaries.size) return summaries;
    return this.local.read((state) => {
      for (const message of Object.values(state.directMessages || {})) {
        const summary = summaries.get(message.chatId);
        if (!summary) continue;
        if (!summary.last || String(message.createdAt).localeCompare(String(summary.last.createdAt)) >= 0) summary.last = message;
        if (message.senderId !== viewerId && !message.readAt) summary.unread++;
      }
      return summaries;
    });
  }

  async listDirectMessages(chatId, limit = 80) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`DM#${chatId}`, "MSG#");
      return rows
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit);
    }
    return this.local.read((db) =>
      Object.values(db.directMessages || {})
        .filter((message) => message.chatId === chatId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit)
    );
  }

  async createDirectMessage(message) {
    const record = { ...message, kind: "directMessage", createdAt: now() };
    if (this.dynamo) {
      return this.dynamo.put(`DM#${record.chatId}`, `MSG#${record.createdAt}#${record.id}`, "directMessage", record);
    }
    return this.local.write((db) => {
      db.directMessages ||= {};
      db.directMessages[record.id] = record;
      return record;
    });
  }

  async markDirectMessagesRead(chatId, userId, messageIds) {
    const ids = new Set(messageIds);
    const readable = (message) => message.chatId === chatId && message.senderId !== userId && ids.has(message.id) && !message.readAt;
    if (this.dynamo) {
      const messages = (await this.listDirectMessages(chatId, Infinity)).filter(readable);
      for (let offset = 0; offset < messages.length; offset += 20) {
        await Promise.all(messages.slice(offset, offset + 20).map((message) =>
          this.dynamo.put(`DM#${chatId}`, `MSG#${message.createdAt}#${message.id}`, "directMessage", { ...message, readAt: now() })
        ));
      }
      return messages.length;
    }
    return this.local.write((db) => {
      let count = 0;
      for (const message of Object.values(db.directMessages || {})) {
        if (!readable(message)) continue;
        message.readAt = now();
        count += 1;
      }
      return count;
    });
  }

  async getConversation(userId, courseId, id) {
    const record = this.dynamo ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#CONV#${id}`, { consistent: true })
      : await this.local.read((state) => state.conversations?.[conversations.key(userId, courseId, id)] || null);
    if (record) return record.deletedAt ? null : record;
    if (id !== conversations.DEFAULT_ID) return null;
    return { id, userId, courseId, kind: "conversation", title: "默认对话", createdAt: "1970-01-01T00:00:00.000Z", updatedAt: "1970-01-01T00:00:00.000Z" };
  }

  async listConversations(userId, courseId) {
    const rows = this.dynamo ? await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#CONV#`)
      : await this.local.read((state) => Object.values(state.conversations || {}).filter((item) => item.userId === userId && item.courseId === courseId));
    if (!rows.some((item) => item.id === conversations.DEFAULT_ID)) rows.push(await this.getConversation(userId, courseId, conversations.DEFAULT_ID));
    return rows.filter((item) => !item.deletedAt).sort((a, b) => a.id === conversations.DEFAULT_ID ? -1 : b.id === conversations.DEFAULT_ID ? 1 : b.updatedAt.localeCompare(a.updatedAt));
  }

  async createConversation(userId, courseId, title = "新对话") {
    const record = { id: `chat_${randomUUID()}`, userId, courseId, kind: "conversation", title: conversations.title(title), titleEdited: title !== "新对话", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${userId}`, `COURSE#${courseId}#CONV#${record.id}`, "conversation", record);
    return this.local.write((state) => { state.conversations ||= {}; state.conversations[conversations.key(userId, courseId, record.id)] = record; return record; });
  }

  async renameConversation(userId, courseId, id, title) {
    title = conversations.title(title);
    if (!this.dynamo) return this.local.write((state) => {
      const key = conversations.key(userId, courseId, id);
      const previous = state.conversations?.[key] || (id === conversations.DEFAULT_ID ? { id, userId, courseId, kind: "conversation", createdAt: now() } : null);
      if (!previous || previous.deletedAt) return null;
      state.conversations ||= {};
      return state.conversations[key] = { ...previous, title, titleEdited: true, updatedAt: now() };
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (previous?.deletedAt || !previous && id !== conversations.DEFAULT_ID) return null;
      const record = { ...(previous || await this.getConversation(userId, courseId, id)), title, titleEdited: true, updatedAt: now() };
      try { await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, ...(previous ? { expectedData: previous } : { createOnly: true }) }]); return record; }
      catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
  }

  async deleteConversation(userId, courseId, id) {
    const key = conversations.key(userId, courseId, id);
    const matches = (message) => message.userId === userId && message.courseId === courseId && (message.conversationId || conversations.DEFAULT_ID) === id;
    if (!this.dynamo) {
      const removed = [];
      const deleted = await this.local.write((state) => {
        const original = state.conversations?.[key];
        if (!original && id !== conversations.DEFAULT_ID) return false;
        const ids = new Set(Object.values(state.messages).filter(matches).map((message) => message.id));
        const jobs = new Set(Object.values(state.studyJobs || {}).filter((job) => job.userId === userId && job.courseId === courseId && job.conversationId === id).map((job) => job.id));
        for (const jobId of jobs) delete state.studyJobs[jobId];
        state.conversations ||= {};
        state.conversations[key] = { id, userId, courseId, kind: "conversation", deletedAt: now() };
        for (const [messageId, message] of Object.entries(state.messages)) if (matches(message)) delete state.messages[messageId];
        if (state.materials) delete state.materials[`${userId}#${courseId}#FILENUM#${encodeURIComponent(id)}#`];
        for (const [materialKey, material] of Object.entries(state.materials || {})) {
          if (material.userId === userId && material.courseId === courseId && (/^(?:STUDYSOURCE#)?CHAT#/.test(material.id) && ids.has(material.id.split("#").at(-1)) || material.id.split("#").some((part) => jobs.has(part)))) {
            removed.push(material.id);
            delete state.materials[materialKey];
          }
        }
        return true;
      });
      for (const materialId of removed) await require("./material-files").remove(this.local.file, userId, courseId, materialId);
      return deleted;
    }
    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (!previous && id !== conversations.DEFAULT_ID) return false;
      if (previous?.deletedAt) break;
      try {
        // A tombstone blocks late replies and prevents the virtual default chat reappearing.
        await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: { id, userId, courseId, kind: "conversation", deletedAt: now() }, ...(previous ? { expectedData: previous } : { createOnly: true }) }]);
        break;
      } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
    await this.deleteMaterials(userId, courseId, "FILENUM#" + encodeURIComponent(id) + "#");
    const messages = (await this.listMessages(userId, courseId, Infinity)).filter(matches);
    const ids = new Set(messages.map((message) => message.id));
    for (const material of await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#")) {
      if (ids.has((material.id || material.sk.split("#PART#")[0].replace(/#META$/, "")).split("#").at(-1))) await this.dynamo.delete(`MATERIAL#${userId}#${courseId}`, material.sk);
    }
    for (const message of messages) await this.dynamo.delete(pk, `COURSE#${courseId}#MSG#${message.createdAt}#${message.id}`);
    for (const message of messages) if (message.attachmentRef) await this.deleteMaterials(userId, courseId, `STUDYSOURCE#${message.attachmentRef}#`);
    for (const job of await this.listStudyJobs(userId, courseId, id)) {
      await this.dynamo.delete(pk, `COURSE#${courseId}#STUDYJOB#${job.id}`);
      await this.dynamo.delete("STUDY_QUEUE", `JOB#${job.id}`);
      for (const prefix of ["STUDYINPUT#", "STUDYPLAN#", "STUDYRESULT#", "STUDYACCEPT#"]) await this.deleteMaterials(userId, courseId, prefix + job.id);
    }
    return true;
  }

  async createMessage(message) {
    const record = { ...message, kind: "message", createdAt: now() };
    const conversationId = record.conversationId || conversations.DEFAULT_ID;
    const defaultConversation = { id: conversationId, userId: record.userId, courseId: record.courseId, kind: "conversation", title: "默认对话", createdAt: record.createdAt };
    if (this.dynamo) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const pk = `USER#${record.userId}`, sk = `COURSE#${record.courseId}#CONV#${conversationId}`;
        const previous = await this.dynamo.get(pk, sk, { consistent: true });
        if (previous?.deletedAt || !previous && conversationId !== conversations.DEFAULT_ID) throw new Error("Conversation not found.");
        try {
          await this.dynamo.transactPut([
            { pk, sk: `COURSE#${record.courseId}#MSG#${record.createdAt}#${record.id}`, type: "message", data: record, createOnly: true },
            { pk, sk, type: "conversation", data: conversations.touch(previous || defaultConversation, record), ...(previous ? { expectedData: previous } : { createOnly: true }) }
          ]);
          return record;
        } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
      }
    }
    const key = conversations.key(record.userId, record.courseId, conversationId);
    return this.local.write((db) => {
      const originalConversation = db.conversations?.[key];
      if (originalConversation?.deletedAt || !originalConversation && conversationId !== conversations.DEFAULT_ID) throw new Error("Conversation not found.");
      db.conversations ||= {};
      db.conversations[key] = conversations.touch(originalConversation || defaultConversation, record);
      db.messages[record.id] = record;
      return record;
    });
  }

  async listOfficeProjects(userId) {
    return this.dynamo ? this.dynamo.query(`USER#${userId}`, "OFFICE#")
      : this.local.read((state) => Object.values(state.officeProjects || {}).filter((item) => item.userId === userId));
  }

  async getOfficeProject(userId, id) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `OFFICE#${id}`, { consistent: true });
    return this.local.read((state) => { const item = state.officeProjects?.[id]; return item?.userId === userId ? item : null; });
  }

  async saveOfficeProject(record, expected) {
    if (this.dynamo) {
      try {
        await this.dynamo.transactPut([{ pk: `USER#${record.userId}`, sk: `OFFICE#${record.id}`, type: "officeProject", data: record,
          ...(expected ? { expectedData: expected } : { createOnly: true }) }]);
      } catch (error) {
        if (/TransactionCanceled|ConditionalCheckFailed/.test(String(error.message || error))) throw Object.assign(new Error("作品已在另一处更新。请另存副本，避免覆盖。"), { statusCode: 409 });
        throw error;
      }
      return record;
    }
    return this.local.write((state) => {
      state.officeProjects ||= {};
      const existing = state.officeProjects[record.id];
      if (existing && existing.userId !== record.userId) throw Object.assign(new Error("作品不存在。"), { statusCode: 404 });
      if (JSON.stringify(existing || null) !== JSON.stringify(expected || null)) throw Object.assign(new Error("作品已在另一处更新。请另存副本，避免覆盖。"), { statusCode: 409 });
      state.officeProjects[record.id] = record;
      return record;
    });
  }

  async saveCreativeJob(record) {
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `CREATIVE#${record.id}`, "creativeJob", record);
    return this.local.write((state) => {
      state.creativeJobs ||= {};
      state.creativeJobs[record.id] = record;
      return record;
    });
  }

  async claimCreativeQuota(userId) {
    const timestamp = Date.now();
    const next = (existing) => {
      const timestamps = (existing?.timestamps || []).filter((value) => timestamp - value < 3600000);
      if (timestamps.length >= 10) throw Object.assign(new Error("每小时最多提交 10 个生成任务。"), { statusCode: 429 });
      return { userId, timestamps: [...timestamps, timestamp] };
    };
    if (!this.dynamo) return this.local.write((state) => {
      state.creativeQuota ||= {};
      state.creativeQuota[userId] = next(state.creativeQuota[userId]);
    });
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await this.dynamo.get(`USER#${userId}`, "CREATIVE_QUOTA");
      const record = next(existing);
      try {
        await this.dynamo.transactPut([{ pk: `USER#${userId}`, sk: "CREATIVE_QUOTA", type: "creativeQuota", data: record, ...(existing ? { expectedData: existing } : { createOnly: true }) }]);
        return;
      } catch (error) {
        if (error.code !== "TransactionCanceledException" || error.cancellationReasons?.[0]?.Code !== "ConditionalCheckFailed") throw error;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
    throw Object.assign(new Error("生成请求较多，请稍后再试。"), { statusCode: 429 });
  }

  async getCreativeJob(userId, id) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `CREATIVE#${id}`);
    return this.local.read((state) => {
      const record = state.creativeJobs?.[id];
      return record?.userId === userId ? record : null;
    });
  }

  async listCreativeJobs(userId) {
    const records = this.dynamo ? await this.dynamo.query(`USER#${userId}`, "CREATIVE#")
      : await this.local.read((state) => Object.values(state.creativeJobs || {}).filter((record) => record.userId === userId));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
  }

  async deleteCreativeJob(userId, id) {
    await this.deleteCreativeFiles(userId, id);
    if (this.dynamo) return this.dynamo.delete(`USER#${userId}`, `CREATIVE#${id}`);
    return this.local.write((state) => { if (state.creativeJobs?.[id]?.userId === userId) delete state.creativeJobs[id]; });
  }

  creativeFileDirectory(userId, jobId) {
    if (!/^[\w-]{1,100}$/.test(jobId)) throw new Error("Invalid creative job ID.");
    const owner = require("node:crypto").createHash("sha256").update(String(userId)).digest("hex");
    const root = path.resolve(path.dirname(this.local.file), "creative-files");
    const directory = path.resolve(root, owner, jobId);
    if (!directory.startsWith(root + path.sep)) throw new Error("Invalid creative file path.");
    return directory;
  }

  async saveCreativeFile(userId, jobId, fileId, bytes) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) return this.writeMaterial(userId, "_creative", `${jobId}#${fileId}`, { base64: bytes.toString("base64") });
    const directory = this.creativeFileDirectory(userId, jobId);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(directory, fileId), bytes, { mode: 0o600 });
  }

  async readCreativeFile(userId, jobId, fileId) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) {
      const material = await this.readMaterial(userId, "_creative", `${jobId}#${fileId}`);
      return material?.base64 ? Buffer.from(material.base64, "base64") : null;
    }
    try { return await fs.readFile(path.join(this.creativeFileDirectory(userId, jobId), fileId)); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const legacy = await this.readMaterial(userId, "_creative", `${jobId}#${fileId}`);
      return legacy?.base64 ? Buffer.from(legacy.base64, "base64") : null;
    }
  }

  async deleteCreativeFiles(userId, jobId) {
    if (this.dynamo) return this.deleteMaterials(userId, "_creative", `${jobId}#`);
    // The resolved directory is checked against the private storage root before removal.
    await fs.rm(this.creativeFileDirectory(userId, jobId), { recursive: true, force: true });
    await this.deleteMaterials(userId, "_creative", `${jobId}#`);
  }
}

Object.assign(StudyBridgeDatabase.prototype, require("./community-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./classmate-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./direct-message-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./mailbox-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./study-job-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./learning-loop-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./billing-store"));

Object.assign(StudyBridgeDatabase.prototype, require("./push-store"));

Object.assign(StudyBridgeDatabase.prototype, require("./ai-usage-store"));

Object.assign(StudyBridgeDatabase.prototype, require("./grade-planner-store"));

module.exports = { StudyBridgeDatabase };

Object.assign(StudyBridgeDatabase.prototype, require("./ai-cost-store"));

Object.assign(StudyBridgeDatabase.prototype, require("./calendar-refresh-store"));
