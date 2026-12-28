const fs = require("fs/promises");
const path = require("path");
const { randomInt, randomUUID } = require("crypto");
const { DynamoStore } = require("./aws-dynamodb");
const { LocalStore } = require("./local-store");
const trace = require("./request-trace");
const classmateRecords = require("./classmate-records");
const cleanup = require("./file-cleanup");
const { isDeepStrictEqual } = require("node:util");
const materialCommit = require("./material-commit");
const chatWrite = require("./chat-write-store");
const { MEMBERSHIP_TIERS, membershipTier, isAdminRole } = require("./membership");
const { effectiveRole, inviteRole } = require("./account-roles");
const { general } = require("../public/chat-spaces");
const scheduleBatch = require("./schedule-batch");
const courseReads = require("./course-reads");
const noteRemoval = require("./note-removal");
const conversations = require("../public/course-conversations");
const { normalizeEmail } = require("./security");
const { RETENTION_DAYS, dateKey } = require("./usage-analytics");

function now() {
  return new Date().toISOString();
}

function usageRow(row, day, id) {
  return row?.day === day && row.userId === id;
}

function localUsageDays(state, days, userId) {
  return days.flatMap(day => {
    const rows = state.usageDays?.[day] || {};
    if (userId) return usageRow(rows[userId], day, userId) ? [rows[userId]] : [];
    const selected = [];
    for (const id of Object.keys(rows)) if (usageRow(rows[id], day, id)) selected.push(rows[id]);
    return selected;
  });
}

function activityDue(existing, timestamp) {
  const last = Date.parse(existing?.lastSeenAt);
  return !Number.isFinite(last) || timestamp - last >= 60000;
}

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

// Legacy marks are defaults. A concurrent explicit false must survive import.
async function localMarks(local, table, legacy) {
  const active = marks => Object.keys(marks).filter(id => marks[id]);
  const known = await local.read(state => state[table] || {});
  const missing = legacy.filter(id => !Object.hasOwn(known, id));
  if (!missing.length) return active(known);
  const result = await local.write(state => {
    const marks = state[table] ||= {};
    const defaults = missing.filter(id => !Object.hasOwn(marks, id));
    if (defaults.length) state[table] = { ...marks, ...Object.fromEntries(defaults.map(id => [id, true])) };
    return { ids: active(state[table]), changed: defaults.length > 0 };
  }, { batch: true, tables: [table], skipSave: result => !result.changed });
  return result.ids;
}

async function setLocalMark(local, table, id, value) {
  await local.write(state => {
    const marks = state[table] ||= {};
    if (Object.hasOwn(marks, id) && marks[id] === value) return false;
    state[table] = { ...marks, [id]: value };
    return true;
  }, { batch: true, tables: [table], skipSave: changed => !changed });
}

function earlierSteps(previous = {}, steps, at) {
  const changes = [...steps].filter(step => !previous[step] || previous[step] > at);
  return changes.length ? { ...previous, ...Object.fromEntries(changes.map(step => [step, at])) } : null;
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
    return localMarks(this.local, "releaseAcceptance", legacy);
  }

  async setReleaseAcceptance(revision, accepted) {
    // Keep an explicit uncheck so a legacy beta mark cannot resurrect it.
    if (this.dynamo) return this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance", { revision, accepted });
    await setLocalMark(this.local, "releaseAcceptance", revision, accepted);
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
    return localMarks(this.local, "releaseVisibility", legacy);
  }

  async setReleaseHidden(id, hidden) {
    // Keep explicit restores so a later beta import cannot hide the update again.
    if (this.dynamo) return this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden });
    await setLocalMark(this.local, "releaseVisibility", id, hidden);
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
    }, { batch: true, tables: ["academicCalendars"] });
  }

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
  }

  async getUser(userId, { consistent = false } = {}) {
    if (!userId) return null;
    const user = this.dynamo ? await this.dynamo.get(`USER#${userId}`, "PROFILE", { consistent })
      : await this.local.read(db => db.users[userId]);
    return user?.id === userId ? user : null;
  }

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
  }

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
  }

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
  }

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
  }

  async listUsers({ consistent = false } = {}) {
    if (this.dynamo) return this.dynamo.scanType("user", { consistent });
    return this.local.read((db) =>
      Object.values(db.users).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    );
  }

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
      if (Object.hasOwn(db.invites, record.id)) throw Object.assign(new Error("Invitation ID already exists."), { statusCode: 409 });
      db.invites[record.id] = record;
      return record;
    }, { tables: ["invites"] });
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
      if (!existing || existing.id !== inviteId) return null;
      db.invites[inviteId] = { ...existing, ...patch, maxUses: 1, updatedAt: now() };
      return db.invites[inviteId];
    }, { tables: ["invites"], skipSave: result => !result });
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
      if (!existing || existing.id !== inviteId || existing.kind === "passwordReset") return null;
      delete db.invites[inviteId];
      return existing;
    }, { tables: ["invites"], skipSave: result => !result });
  }

  async createAuthCode(record) {
    const next = { ...record, createdAt: record.createdAt || now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`AUTH#${next.email}`, next.purpose, "authCode", next);
    return this.local.write((db) => {
      db.authCodes ||= {};
      db.authCodes[authCodeKey(next.email, next.purpose)] = next;
      return next;
    }, { tables: ["authCodes"] });
  }

  async getAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.get(`AUTH#${email}`, purpose, { consistent: true });
    return this.local.read((db) => db.authCodes?.[authCodeKey(email, purpose)] || null);
  }

  async deleteAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.delete(`AUTH#${email}`, purpose);
    await this.local.write(db => {
      const key = authCodeKey(email, purpose);
      if (!db.authCodes || !Object.hasOwn(db.authCodes, key)) return false;
      delete db.authCodes[key];
      return true;
    }, { tables: ["authCodes"], skipSave: changed => !changed });
  }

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
  }

  // Compare inside the durable write: stale password checks must never overwrite a newer password.
  async updatePassword(userId, expectedHash, passwordHash) {
    const next = (existing) => {
      if (existing?.id !== userId || (existing.passwordHash || "") !== (expectedHash || "")) {
        throw Object.assign(new Error("密码已在其他位置更新，请重新登录后再试。"), { statusCode: 409 });
      }
      return { ...existing, passwordHash, passwordVersion: Number(existing.passwordVersion || 0) + 1, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((db) => {
      const updated = next(db.users[userId]);
      db.users[userId] = updated;
      return updated;
    }, { tables: ["users"] });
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
      if (JSON.stringify(db.appearances[userId]) === JSON.stringify(record)) return db.appearances[userId];
      db.appearances[userId] = record;
      return record;
    }, { batch: true, tables: ["appearances"], skipSave: value => value !== record });
  }

  async createSession(session) {
    const sessionSaved = trace.timer("session");
    const record = { ...session, createdAt: now() };
    if (this.dynamo) {
      await this.dynamo.put(`SESSION#${record.tokenHash}`, "META", "session", record);
      sessionSaved?.();
      const activitySaved = trace.timer("activity");
      await this.recordUserActivity(record.userId).catch(() => console.warn("Unable to record login activity."));
      activitySaved?.();
    } else {
      await this.local.write(db => {
        db.sessions[record.tokenHash] = record;
        const activitySaved = trace.timer("activity");
        db.userActivity ||= {};
        if (activityDue(db.userActivity[record.userId], Date.parse(record.createdAt))) {
          db.userActivity[record.userId] = { userId: record.userId, lastSeenAt: record.createdAt };
        }
        activitySaved?.();
      }, { batch: true, tables: ["sessions", "userActivity"] });
      sessionSaved?.();
    }
    return record;
  }

  async recordUserActivity(userId, timestamp = Date.now()) {
    const record = { userId, lastSeenAt: new Date(timestamp).toISOString() };
    if (this.dynamo) {
      const existing = await this.dynamo.get(`USER#${userId}`, "ACTIVITY");
      if (!activityDue(existing, timestamp)) return existing;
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
    if (!activityDue(existing, timestamp)) return existing;
    return this.local.write((db) => {
      db.userActivity ||= {};
      if (!activityDue(db.userActivity[userId], timestamp)) return db.userActivity[userId];
      return db.userActivity[userId] = record;
    }, { batch: true, tables: ["userActivity"], skipSave: result => result !== record });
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
    const existing = await this.local.read(db => db.usageSince);
    if (existing) return existing;
    return this.local.write((db) => {
      if (db.usageSince) return { since: db.usageSince, existing: true };
      db.usageSince = start;
      return { since: start };
    }, { batch: true, tables: ["usageSince"], skipSave: (result) => result.existing }).then((result) => result.since);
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
      await this.updateUsageRecord(`USAGE#${event.day}`, event.userId, "usageDay", update, expiresAt);
      if (event.steps?.size) await this.markUsageSteps(event.userId, event.steps, event.at);
      return;
    }
    if (event.action === "presence" && !event.steps?.size && await this.local.read((db) => db.usageDays?.[event.day]?.[event.userId]?.active)) return;
    return this.local.write((db) => {
      db.usageDays ||= {};
      const day = db.usageDays[event.day] ||= {};
      const updated = update(day[event.userId]);
      if (updated) day[event.userId] = updated;
      const cutoff = dateKey(Date.now() - (RETENTION_DAYS - 1) * 86400000);
      for (const key of Object.keys(db.usageDays)) if (key < cutoff) delete db.usageDays[key];
      // A step and the counters that establish it belong to the same local snapshot.
      const steps = event.steps?.size && earlierSteps(db.usageSteps?.[event.userId], event.steps, event.at);
      if (steps) (db.usageSteps ||= {})[event.userId] = steps;
      return Boolean(updated || steps);
    }, {
      batch: true, tables: event.steps?.size ? ["usageDays", "usageSteps"] : ["usageDays"],
      skipSave: changed => !changed
    });
  }

  async listUsageDays(days, userId) {
    if (!this.dynamo) return this.local.read(state => localUsageDays(state, days, userId));
    const rows = [];
    for (let offset = 0; offset < days.length; offset += 6) {
      const batch = await Promise.all(days.slice(offset, offset + 6).map(async day => {
        const key = `USAGE#${day}`;
        if (!userId) return this.dynamo.query(key, "", { keyMatch: item => usageRow(item.data, day, item.sk) });
        const row = await this.dynamo.get(key, userId, { consistent: true });
        return usageRow(row, day, userId) ? [row] : [];
      }));
      rows.push(...batch.flat());
    }
    return rows;
  }

  // Keep the local report on one snapshot. Billing entitlements and AI costs
  // continue to use their own ledgers and attribution rules.
  async usageReport(days, userId) {
    if (!this.dynamo) return this.local.read(state => {
      if (!userId) return {
        rows: localUsageDays(state, days),
        users: Object.values(state.users).filter(user => user && state.users[user.id] === user)
      };
      const user = state.users[userId];
      if (user?.id !== userId) return null;
      return {
        user, rows: localUsageDays(state, days, userId),
        activity: state.userActivity?.[userId], steps: state.usageSteps?.[userId] || {}
      };
    });
    if (!userId) {
      const [rows, users] = await Promise.all([
        this.listUsageDays(days),
        this.dynamo.scanType("user", { keyMatch: item => item.sk === "PROFILE" && item.pk === "USER#" + item.data.id })
      ]);
      return { rows, users };
    }
    const user = await this.getUser(userId, { consistent: true });
    if (!user) return null;
    const [rows, steps, activity] = await Promise.all([
      this.listUsageDays(days, userId), this.getUsageSteps(userId), this.getUserActivity(userId)
    ]);
    return { user, rows, steps, activity };
  }

  async getUsageSteps(userId) {
    if (this.dynamo) return (await this.dynamo.get(`USER#${userId}`, "USAGE_STEPS", { consistent: true })) || {};
    return this.local.read((db) => db.usageSteps?.[userId] || {});
  }

  // Also used by older analytics callers which persist the milestones separately.
  async markUsageSteps(userId, steps, at) {
    if (this.dynamo) return this.updateUsageRecord(`USER#${userId}`, "USAGE_STEPS", "usageSteps",
      previous => earlierSteps(previous || {}, steps, at));
    return this.local.write(db => {
      const updated = earlierSteps(db.usageSteps?.[userId], steps, at);
      if (updated) (db.usageSteps ||= {})[userId] = updated;
      return Boolean(updated);
    }, { batch: true, tables: ["usageSteps"], skipSave: changed => !changed });
  }

  async getSession(tokenHash) {
    const session = this.dynamo ? await this.dynamo.get(`SESSION#${tokenHash}`, "META", { consistent: true })
      : await this.local.read(db => db.sessions[tokenHash]);
    // Historical sessions can omit the redundant key, but cannot contradict it.
    return session && (!Object.hasOwn(session, "tokenHash") || session.tokenHash === tokenHash) ? session : null;
  }

  async deleteSession(tokenHash) {
    if (this.dynamo) return this.dynamo.delete(`SESSION#${tokenHash}`, "META");
    await this.local.write(db => {
      if (!Object.hasOwn(db.sessions, tokenHash)) return false;
      delete db.sessions[tokenHash];
      return true;
    }, { batch: true, tables: ["sessions"], skipSave: changed => !changed });
  }

  async listCourses(userId) {
    // Legacy Dynamo directories can omit the redundant owner in a user partition.
    if (this.dynamo) return (await this.dynamo.query(`USER#${userId}`, "COURSE#"))
      .filter(item => !item.kind && (item.userId == null || item.userId === userId));
    return this.local.read(state => courseReads.localCourses(state, userId));
  }

  async createCourse(course) {
    const record = { ...course, createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `COURSE#${record.id}`, "course", record);
    return this.local.write((db) => {
      if (Object.hasOwn(db.courses, record.id)) throw Object.assign(new Error("Course already exists."), { statusCode: 409 });
      db.courses[record.id] = record;
      return record;
    }, { batch: true, tables: ["courses"] });
  }

  async getCourse(userId, courseId) {
    const course = this.dynamo ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}`)
      : await this.local.read(db => db.courses[courseId]);
    return course?.id === courseId && (course.userId === userId || (this.dynamo && course.userId == null)) ? course : null;
  }

  async setCourseArchived(userId, courseId, archived) {
    const update = (course) => {
      if (!course || course.userId !== userId) return null;
      if (Boolean(course.archivedAt) === archived) return course;
      return { ...course, archivedAt: archived ? now() : null, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((state) => {
      const before = state.courses[courseId];
      const course = before?.id === courseId ? update(before) : null;
      const changed = Boolean(course && before !== course);
      if (changed) state.courses[courseId] = course;
      return { course, changed };
    }, { batch: true, tables: ["courses"], skipSave: result => !result.changed }).then(result => result.course);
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

  async listDocuments(userId, courseId, { summary = false, scheduleOnly = false, headersOnly = false } = {}) {
    let documents = this.dynamo
      ? (await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#DOC#`, {
          keyMatch: row => row.data?.id && row.pk === `USER#${userId}` && row.sk === `COURSE#${courseId}#DOC#${row.data.id}`
        }))
        .filter(doc => doc?.userId === userId && doc.courseId === courseId)
      : await this.local.read((db) => Object.values(db.documents)
        .filter((doc) => doc && db.documents[doc.id] === doc && doc.userId === userId && doc.courseId === courseId)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    if (scheduleOnly) documents = documents.filter(scheduleBatch.isScheduleDocument);
    if (summary) return documents.map(documentSummary);
    if (!this.dynamo || headersOnly) return documents;
    return courseReads.mapReads(documents, doc => this.hydrateDocument(doc));
  }

  async getDocumentHeader(userId, courseId, id) {
    const doc = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${id}`, { consistent: true })
      : await this.local.read(state => state.documents[id]);
    return doc && doc.id === id && doc.userId === userId && doc.courseId === courseId ? doc : null;
  }

  async hydrateDocument(doc) {
    if (!this.dynamo || !doc?.materialStored) return doc;
    const body = await this.readMaterial(doc.userId, doc.courseId, `DOC#${doc.id}`);
    return { ...doc, text: body.text };
  }

  async getDocument(userId, courseId, id) {
    return this.hydrateDocument(await this.getDocumentHeader(userId, courseId, id));
  }

  async readDocumentContent(userId, courseId, id) {
    const doc = await this.getDocument(userId, courseId, id);
    return doc && { ...documentSummary(doc), text: doc.text };
  }

  async createDocument(document, options) {
    const [saved] = await this.createDocuments([document], options);
    return saved;
  }

  // Publish all records and private originals from a ZIP in one commit.
  async createDocuments(documents, { courseGuard, materials = [] } = {}) {
    const records = documents.map(document => ({ ...document, kind: "document", createdAt: now(), updatedAt: now() }));
    const { userId, courseId } = records[0];
    const markers = records.map(noteRemoval.marker).filter(Boolean);
    const removed = () => Object.assign(new Error("Course not found."), { statusCode: 404 });
    const duplicate = () => Object.assign(new Error("Document already exists."), { code: "DocumentExists", statusCode: 409 });
    if (courseGuard && (courseGuard.id !== courseId || courseGuard.userId !== userId)) throw removed();
    if (records.some(r => r.courseId !== courseId || r.userId !== userId)) throw removed();
    if (new Set(records.map(r => r.id)).size !== records.length) throw duplicate();
    const createLocal = state => {
      if (courseGuard && (state.courses[courseId]?.id !== courseId || state.courses[courseId].userId !== userId)) throw removed();
      if (markers.some(marker => state.removedNotes?.[marker.key])) throw noteRemoval.conflict();
      if (records.some(record => state.documents[record.id])) throw duplicate();
      for (const record of records) state.documents[record.id] = record;
      return records;
    };
    if (!this.dynamo) {
      if (materials.length) return materialCommit.saveLocal(this.local, userId, courseId, materials, createLocal);
      return this.local.write(createLocal, { batch: true, tables: ["documents", "courses", "removedNotes"] });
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
    for (const marker of markers) writes.push({ pk, sk: marker.sk, checkOnly: true, createOnly: true });
    if (records.some(scheduleBatch.isScheduleDocument)) writes.push(scheduleBatch.guardWrite(userId));
    if (parts.length + writes.length > 100) {
      throw Object.assign(new Error("ZIP 中的大文件或图片过多，请分批上传。"), { statusCode: 400 });
    }
    try {
      await materialCommit.saveCloud(this.dynamo, userId, courseId, parts, writes);
    } catch (error) {
      if (error.code === "TransactionCanceledException") {
        if (courseGuard && !await this.dynamo.get(pk, sk, { consistent: true })) throw removed();
        for (const marker of markers) if (await this.dynamo.get(pk, marker.sk, { consistent: true })) throw noteRemoval.conflict();
        error.statusCode = 409;
      }
      throw error;
    }
    return records;
  }

  async updateDocument(userId, courseId, documentId, patch, expectedUpdatedAt) {
    const conflict = () => Object.assign(new Error("资料已在另一处更新，请刷新后重试。"), { statusCode: 409 });
    const apply = existing => {
      if (existing?.id !== documentId || existing.userId !== userId || existing.courseId !== courseId) return null;
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw conflict();
      const timestamp = Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1);
      return { ...existing, ...patch, id: documentId, userId, courseId, kind: "document", updatedAt: new Date(timestamp).toISOString() };
    };
    if (!this.dynamo) return this.local.write(state => {
      const updated = apply(state.documents[documentId]);
      if (updated) state.documents[documentId] = updated;
      return updated;
    }, { batch: true, tables: ["documents"], skipSave: result => !result });

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#DOC#${documentId}`;
    const existing = await this.dynamo.get(pk, sk, { consistent: true });
    const updated = apply(existing);
    if (!updated) return null;
    const preserveBody = existing.materialStored && patch.text === undefined;
    const materialStored = preserveBody || Buffer.byteLength(updated.text || "", "utf8") >= 60000;
    const data = { ...updated, materialStored, text: materialStored ? "" : updated.text };
    const writes = [{ pk, sk, type: "document", data, expectedData: existing }];
    if (scheduleBatch.isScheduleDocument(existing) || scheduleBatch.isScheduleDocument(data)) writes.push(scheduleBatch.guardWrite(userId));
    try {
      if (preserveBody) updated.text = (await this.readMaterial(userId, courseId, `DOC#${documentId}`)).text;
      if (materialStored && !preserveBody) {
        await this.writeMaterial(userId, courseId, `DOC#${documentId}`, { text: updated.text }, { documentWrites: writes });
      } else await this.dynamo.transactPut(writes);
      return updated;
    } catch (error) {
      if (error.code !== "TransactionCanceledException") throw error;
      if (!await this.dynamo.get(pk, sk, { consistent: true })) return null;
      if (error.cancellationReasons?.some(reason => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code))) throw conflict();
      throw error;
    }
  }

  async writeMaterial(userId, courseId, id, value, { concurrency = 1, documentWrites = [], sourceDocument, jobGuard, batch } = {}) {
    const materials = [{ id, value, concurrency }];
    if (jobGuard) return chatWrite.saveStudyMaterial(this, userId, courseId, materials, jobGuard, batch);
    if (!this.dynamo) return materialCommit.saveLocal(this.local, userId, courseId, materials, state => {
      if (sourceDocument) {
        const current = state.documents[sourceDocument.id];
        if (current?.id !== sourceDocument.id || current.userId !== userId || current.courseId !== courseId || current.updatedAt !== sourceDocument.updatedAt) {
          throw new Error("Source changed during indexing.");
        }
      }
    }, { materialOnly: true, checkSource: !!sourceDocument });
    const writes = [...documentWrites];
    if (sourceDocument) writes.push({ pk: `USER#${userId}`, sk: `COURSE#${courseId}#DOC#${sourceDocument.id}`,
      expectedData: sourceDocument.materialStored ? { ...sourceDocument, text: "" } : sourceDocument, checkOnly: true });
    return materialCommit.saveCloud(this.dynamo, userId, courseId, materials, writes);
  }

  async readMaterial(userId, courseId, id) {
    if (!this.dynamo) {
      const record = await this.local.read(state => materialCommit.localRecord(state, userId, courseId, id));
      if (!record) return null;
      if (record.file) return require("./material-files").read(this.local.file, userId, courseId, id, record.file);
      return record.value ?? null;
    }
    const pk = `MATERIAL#${userId}#${courseId}`;
    const manifest = await this.dynamo.get(pk, `${id}#META`, { consistent: true });
    if (!manifest) throw Object.assign(new Error("Saved material is missing. Please upload it again."), { materialIssue: "missing" });
    const parts = await this.dynamo.query(pk, `${id}#PART#${manifest.revision}#`);
    // Tag only a bad document. Database reads above must retain their failure semantics.
    try { return decodeMaterial(manifest, parts); }
    catch (error) { throw Object.assign(error, { materialIssue: "corrupt" }); }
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
      const saved = await this.local.read(state => materialCommit.localRecord(state, userId, courseId, prefix)?.starts);
      if (saved && groups.every(group => saved[group.id])) return saved;
      return this.local.write(state => {
        const starts = {};
        state.materials ||= {};
        const ledger = materialCommit.localRecord(state, userId, courseId, prefix) || { id: prefix, userId, courseId, starts: {}, next: 1 };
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
      }, { batch: true, tables: ["materials"], skipSave: result => !result.changed }).then(result => result.starts);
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

  async listChatAttachmentSources(userId, courseId, conversationId, reference) {
    const groups = [], seen = new Set();
    const add = async (id, original) => {
      if (seen.has(id)) return;
      seen.add(id);
      const optional = key => this.readMaterial(userId, courseId, key).catch(error => {
        if (error.materialIssue === "missing" || /material is missing/i.test(error.message)) return null;
        throw error;
      });
      let attachments = await optional(`STUDYSOURCE#${id}`);
      if (!attachments) {
        const files = original || await (reference ? optional(id) : this.readMaterial(userId, courseId, id));
        if (!files && reference) return;
        attachments = files.map(({ dataUrl, figures, ...item }) => item);
        if (!reference) await this.writeMaterial(userId, courseId, `STUDYSOURCE#${id}`, attachments);
      }
      groups.push({ id, attachments });
    };
    if (reference) {
      // A stored citation must still belong to this conversation. Upload and
      // message timestamps can differ, so the cloud key cannot be inferred.
      const messageId = reference.split("#").at(-1);
      const message = this.dynamo
        ? (await this.listMessages(userId, courseId, Infinity, conversationId)).find(row => row.id === messageId)
        : await this.local.read(state => state.messages[messageId]);
      if (message?.id === messageId && message.userId === userId && message.courseId === courseId &&
          (message.conversationId || conversations.DEFAULT_ID) === conversationId && message.role === "user" &&
          (!message.attachmentRef || message.attachmentRef === reference)) await add(reference);
      return groups;
    }
    const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
    for (const message of messages) if (message.attachmentRef) await add(message.attachmentRef);
    if (messages.some(message => message.attachments?.length && !message.attachmentRef)) {
      // Keep older content-only uploads in this fallback without querying the conversation twice.
      const ids = new Set(messages.map(message => message.id));
      for (const group of await this.readChatAttachmentGroups(userId, courseId, ids, { pageOnly: false })) await add(group.id, group.attachments);
    }
    return groups.sort((a, b) => a.id.localeCompare(b.id));
  }

  async listChatAttachments(userId, courseId, conversationId = null) {
    const groups = await this.listChatAttachmentGroups(userId, courseId, conversationId);
    return groups.flatMap(item => item.attachments);
  }

  async getStudyQuestion(userId, courseId, conversationId, job) {
    if (!job?.id || !job.messageId || !job.createdAt || job.userId !== userId ||
        job.courseId !== courseId || job.conversationId !== conversationId) return;
    const row = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#MSG#${job.createdAt}#${job.messageId}`, { consistent: true })
      : await this.local.read(state => state.messages[job.messageId]);
    if (row?.userId === userId && row.courseId === courseId && row.id === job.messageId &&
        row.createdAt === job.createdAt && row.role === "user" && row.studyJobId === job.id &&
        (row.conversationId || conversations.DEFAULT_ID) === conversationId) return row;
  }

  async listChatAttachmentGroups(userId, courseId, conversationId = null) {
    const messageIds = conversationId === null ? null : new Set((await this.listMessages(userId, courseId, Infinity, conversationId)).map((message) => message.id));
    // Full AI context still uses the bulk query, including when scoped to one conversation.
    return this.readChatAttachmentGroups(userId, courseId, messageIds, { pageOnly: false });
  }

  async readChatAttachmentGroups(userId, courseId, messageIds, { pageOnly = true } = {}) {
    if (!this.dynamo) {
      const records = await this.local.read((state) => Object.values(state.materials || {})
      .filter((item) => item.userId === userId && item.courseId === courseId && item.id.startsWith("CHAT#") && (!messageIds || messageIds.has(item.id.split("#").at(-1))))
        .sort((a, b) => a.id.localeCompare(b.id)));
      const groups = [];
      for (const record of records) groups.push({ id: record.id, attachments: record.file
        ? await require("./material-files").read(this.local.file, userId, courseId, record.id, record.file) : record.value });
      return groups;
    }
    // Old uploads may predate attachmentRef. Find manifest keys first, never
    // transfer every file in the course just to render the current page.
    if (pageOnly && messageIds && this.dynamo.queryPage) {
      const ids = [];
      let cursor;
      do {
        const page = await this.dynamo.queryPage(`MATERIAL#${userId}#${courseId}`,
          { prefix: "CHAT#", limit: 100, cursor, keysOnly: true });
        for (const sk of page.rows) {
          if (sk.endsWith("#META") && messageIds.has(sk.split("#").at(-2))) ids.push(sk.slice(0, -5));
        }
        cursor = page.cursor;
      } while (cursor);
      const groups = [];
      for (const id of ids.sort((a, b) => a.localeCompare(b))) groups.push({ id, attachments: await this.readMaterial(userId, courseId, id) });
      return groups;
    }
    const rows = await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#");
    const manifests = rows.filter((item) => item.sk.endsWith("#META") && (!messageIds || messageIds.has(item.id.split("#").at(-1)))).sort((a, b) => a.id.localeCompare(b.id));
    // Only collect parts of the selected revisions. Avoid rescanning every
    // chunk for each manifest, including unrelated conversations and revisions.
    const selected = new Map(manifests.map(item => [`${item.id}#PART#${item.revision}`, []]));
    for (const part of rows) {
      const key = part.sk.slice(0, part.sk.lastIndexOf("#"));
      selected.get(key)?.push(part);
    }
    return manifests.map(item => ({
      id: item.id, attachments: decodeMaterial(item, selected.get(`${item.id}#PART#${item.revision}`))
    }));
  }

  async listMessages(userId, courseId, limit = 80, conversationId = null) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#MSG#`);
      return rows.filter(message => message?.userId === userId && message.courseId === courseId &&
        (conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId)).slice(-limit);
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
    const rows = this.dynamo
      ? await this.dynamo.scanType("classmate", { consistent: true, keyMatch: classmateRecords.keyMatch("CLASSMATE#") })
      : await this.local.read(state => classmateRecords.localRows(state.classmates));
    return rows.filter(item => classmateRecords.connection(item) && item.userIds.includes(userId))
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  }

  async hasUnreadDirectMessages(userId) {
    if (this.dynamo) {
      for (const chat of await this.listClassmates(userId)) {
        if ((await this.listDirectMessages(chat.id, Infinity)).some((message) => message.senderId !== userId && !message.readAt)) return true;
      }
      return false;
    }
    return this.local.read((state) => {
      const chats = new Set(classmateRecords.localRows(state.classmates)
        .filter(chat => classmateRecords.connection(chat) && chat.userIds.includes(userId)).map(chat => chat.id));
      return Object.values(state.directMessages || {}).some((message) => chats.has(message.chatId) && message.senderId !== userId && !message.readAt);
    });
  }

  async getClassmate(userId, classmateId) {
    const row = this.dynamo ? await this.dynamo.get(`CLASSMATE#${classmateId}`, "META", { consistent: true })
      : await this.local.read(state => state.classmates?.[classmateId]);
    return classmateRecords.connection(row, classmateId) && row.userIds.includes(userId) ? row : null;
  }

  async findClassmateByUsers(userId, peerId) {
    if (userId === peerId) return null;
    return (await this.listClassmates(userId)).find(row => row.userIds.includes(peerId)) || null;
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
      if (Object.hasOwn(db.classmates, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.classmates[record.id] = record;
      return record;
    }, { tables: ["classmates"] });
  }

  async listClassmateRequests(userId) {
    const rows = this.dynamo
      ? await this.dynamo.scanType("classmateRequest", { consistent: true, keyMatch: classmateRecords.keyMatch("CLASSMATE_REQUEST#") })
      : await this.local.read(state => classmateRecords.localRows(state.classmateRequests));
    return rows.filter(item => classmateRecords.request(item) && (item.fromUserId === userId || item.toUserId === userId))
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  }

  async findClassmateRequestByUsers(fromUserId, toUserId) {
    return (await this.listClassmateRequests(fromUserId)).find(item =>
      item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending") || null;
  }

  async createClassmateRequest(request) {
    const record = { ...request, kind: "classmateRequest", status: request.status || "pending", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE_REQUEST#${record.id}`, "META", "classmateRequest", record);
    return this.local.write((db) => {
      db.classmateRequests ||= {};
      if (Object.hasOwn(db.classmateRequests, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.classmateRequests[record.id] = record;
      return record;
    }, { tables: ["classmateRequests"] });
  }

  async getClassmateRequest(userId, requestId) {
    const row = this.dynamo ? await this.dynamo.get(`CLASSMATE_REQUEST#${requestId}`, "META", { consistent: true })
      : await this.local.read(state => state.classmateRequests?.[requestId]);
    return classmateRecords.request(row, requestId) &&
      (row.fromUserId === userId || row.toUserId === userId) ? row : null;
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
      if (existing?.id !== requestId) return null;
      db.classmateRequests[requestId] = { ...existing, ...patch, updatedAt: now() };
      return db.classmateRequests[requestId];
    }, { tables: ["classmateRequests"], skipSave: result => !result });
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
        .filter(message => message?.chatId === chatId)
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
      if (Object.hasOwn(db.directMessages, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.directMessages[record.id] = record;
      return record;
    }, { tables: ["directMessages"] });
  }

  async getConversation(userId, courseId, id) {
    const record = this.dynamo ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#CONV#${id}`, { consistent: true })
      : await this.local.read((state) => state.conversations?.[conversations.key(userId, courseId, id)] || null);
    if (record) return !record.deletedAt && record.userId === userId && record.courseId === courseId && record.id === id ? record : null;
    if (id !== conversations.DEFAULT_ID) return null;
    return { id, userId, courseId, kind: "conversation", title: "默认对话", createdAt: "1970-01-01T00:00:00.000Z", updatedAt: "1970-01-01T00:00:00.000Z" };
  }

  async listConversations(userId, courseId) {
    const belongs = item => item?.userId === userId && item.courseId === courseId;
    const rows = this.dynamo ? (await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#CONV#`)).filter(belongs)
      : await this.local.read(state => Object.entries(state.conversations || {})
        .filter(([key, item]) => belongs(item) && key === conversations.key(userId, courseId, item.id))
        .map(([, item]) => item));
    if (!rows.some(item => item.id === conversations.DEFAULT_ID)) {
      const fallback = await this.getConversation(userId, courseId, conversations.DEFAULT_ID);
      if (fallback) rows.push(fallback);
    }
    return rows.filter((item) => !item.deletedAt).sort((a, b) => a.id === conversations.DEFAULT_ID ? -1 : b.id === conversations.DEFAULT_ID ? 1 : b.updatedAt.localeCompare(a.updatedAt));
  }

  async createConversation(userId, courseId, title = "新对话", { courseGuard } = {}) {
    const record = { id: `chat_${randomUUID()}`, userId, courseId, kind: "conversation", title: conversations.title(title), titleEdited: title !== "新对话", createdAt: now(), updatedAt: now() };
    if (this.dynamo) {
      const checks = await chatWrite.courseChecks(this.dynamo, courseGuard, userId, courseId);
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${record.id}`;
      if (!checks.length) return this.dynamo.put(pk, sk, "conversation", record);
      await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, createOnly: true }, ...checks]);
      return record;
    }
    return this.local.write((state) => {
      if (chatWrite.courseRequired(courseGuard, userId, courseId)) chatWrite.checkCourse(state.courses[courseId], userId, courseId);
      (state.conversations ||= {})[conversations.key(userId, courseId, record.id)] = record;
      return record;
    }, { batch: true, tables: ["courses", "conversations"] });
  }

  async renameConversation(userId, courseId, id, title, { courseGuard } = {}) {
    title = conversations.title(title);
    if (!this.dynamo) return this.local.write((state) => {
      if (chatWrite.courseRequired(courseGuard, userId, courseId)) chatWrite.checkCourse(state.courses[courseId], userId, courseId);
      const key = conversations.key(userId, courseId, id);
      const previous = state.conversations?.[key] || (id === conversations.DEFAULT_ID ? { id, userId, courseId, kind: "conversation", createdAt: now() } : null);
      if (!previous || previous.deletedAt) return null;
      state.conversations ||= {};
      return state.conversations[key] = { ...previous, title, titleEdited: true, updatedAt: now() };
    }, { batch: true, tables: ["courses", "conversations"], skipSave: result => !result });
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
      const checks = await chatWrite.courseChecks(this.dynamo, courseGuard, userId, courseId);
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (previous?.deletedAt || !previous && id !== conversations.DEFAULT_ID) return null;
      const record = { ...(previous || await this.getConversation(userId, courseId, id)), title, titleEdited: true, updatedAt: now() };
      try { await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, ...(previous ? { expectedData: previous } : { createOnly: true }) }, ...checks]); return record; }
      catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
  }

  async deleteConversation(userId, courseId, id) {
    const key = conversations.key(userId, courseId, id);
    const matches = (message) => message.userId === userId && message.courseId === courseId && (message.conversationId || conversations.DEFAULT_ID) === id;
    if (!this.dynamo) {
      let token;
      const deleted = await this.local.write((state) => {
        const original = state.conversations?.[key];
        if (original && (original.id !== id || original.userId !== userId || original.courseId !== courseId)) return false;
        if (!original && id !== conversations.DEFAULT_ID) return false;
        // Never use an embedded ID to delete a different record or its files.
        const ids = new Set(), jobs = new Set();
        for (const [key, message] of Object.entries(state.messages)) {
          if (!matches(message)) continue;
          if (!key || key !== message.id) throw Object.assign(Error("Message key mismatch."), { statusCode: 409 });
          ids.add(key);
        }
        for (const [key, job] of Object.entries(state.studyJobs || {})) {
          if (job.userId !== userId || job.courseId !== courseId || job.conversationId !== id) continue;
          if (!key || key !== job.id) throw Object.assign(Error("Study job key mismatch."), { statusCode: 409 });
          jobs.add(key);
        }
        for (const jobId of jobs) delete state.studyJobs[jobId];
        state.conversations ||= {};
        state.conversations[key] = { id, userId, courseId, kind: "conversation", deletedAt: now() };
        for (const messageId of ids) delete state.messages[messageId];
        const removed = [];
        for (const [materialKey, material] of Object.entries(state.materials || {})) {
          if (material.userId !== userId || material.courseId !== courseId) continue;
          const [kind, jobId] = material.id.split("#", 2);
          const jobFile = ["STUDYINPUT", "STUDYPLAN", "STUDYRESULT", "STUDYACCEPT"].includes(kind) && jobs.has(jobId);
          if (material.id === "FILENUM#" + encodeURIComponent(id) + "#" || jobFile || /^(?:STUDYSOURCE#)?CHAT#/.test(material.id) && ids.has(material.id.split("#").at(-1))) {
            if (materialKey !== userId + "#" + courseId + "#" + material.id) throw Error("Material owner mismatch.");
            removed.push(material.id);
            delete state.materials[materialKey];
          }
        }
        token = cleanup.stage(state, userId, courseId, removed);
        return true;
      }, { tables: ["conversations", "messages", "studyJobs", "materials","pendingFileDeletes"], skipSave: changed => !changed });
      if (token) await cleanup.resume(this.local, token);
      return deleted;
    }
    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (!previous && id !== conversations.DEFAULT_ID) return false;
      if (previous && (previous.id !== id || previous.userId !== userId || previous.courseId !== courseId)) return false;
      if (previous?.deletedAt) break;
      try {
        // A tombstone blocks late replies and prevents the virtual default chat reappearing.
        await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: { id, userId, courseId, kind: "conversation", deletedAt: now() }, ...(previous ? { expectedData: previous } : { createOnly: true }) }]);
        break;
      } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
    // Validate the physical keys before removing any files. A conflict leaves
    // the tombstone in place for repair and retry, including on later pages.
    const prefix = `COURSE#${courseId}#MSG#`;
    const messages = (await this.dynamo.query(pk, prefix, { keyMatch: row => {
      if (!matches(row.data)) return false;
      if (row.pk !== pk || !row.data.id || row.sk !== prefix + row.data.createdAt + "#" + row.data.id) {
        throw Object.assign(Error("Message key mismatch."), { statusCode: 409 });
      }
      return true;
    } })).filter(matches);
    const jobs = await this.listStudyJobs(userId, courseId, id);
    await this.deleteMaterials(userId, courseId, "FILENUM#" + encodeURIComponent(id) + "#");
    await this.deleteMaterials(userId, courseId, "STUDYADMIT#" + encodeURIComponent(id) + "#");
    const ids = new Set(messages.map((message) => message.id));
    // Keep message and job IDs available until their files are gone, so
    // an interrupted cleanup can resume from the conversation tombstone.
    const materials = `MATERIAL#${userId}#${courseId}`;
    for (const prefix of ["CHAT#", "STUDYSOURCE#CHAT#"]) {
      for (const material of await this.dynamo.query(materials, prefix)) {
        const reference = material.id || material.sk.split("#PART#")[0].replace(/#META$/, "");
        if (material.sk.startsWith(prefix) && ids.has(reference.split("#").at(-1))) await this.dynamo.delete(materials, material.sk);
      }
    }
    for (const message of messages) await this.dynamo.delete(pk, `COURSE#${courseId}#MSG#${message.createdAt}#${message.id}`);
    for (const job of jobs) {
      if (job.userId !== userId || job.courseId !== courseId) continue;
      for (const prefix of ["STUDYINPUT#", "STUDYPLAN#", "STUDYRESULT#", "STUDYACCEPT#"]) {
        await this.deleteMaterials(userId, courseId, prefix + job.id + "#");
      }
      const queueKey = "JOB#" + job.id;
      const queued = await this.dynamo.get("STUDY_QUEUE", queueKey, { consistent: true });
      const writes = [{ pk, sk: `COURSE#${courseId}#STUDYJOB#${job.id}`, deleteOnly: true, expectedData: job }];
      if (queued?.userId === userId && queued.courseId === courseId) {
        writes.push({ pk: "STUDY_QUEUE", sk: queueKey, deleteOnly: true, expectedData: queued });
      }
      await this.dynamo.transactPut(writes);
    }
    return true;
  }

  async createMessage(message, options) {
    return chatWrite.saveMessage(this, { ...message, kind: "message", createdAt: now() }, options);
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
    }, { batch: true, tables: ["officeProjects"] });
  }

  async saveCreativeJob(record, { expected } = {}) {
    if (this.dynamo && expected) {
      await this.dynamo.transactPut([{ pk: "USER#" + record.userId, sk: "CREATIVE#" + record.id,
        type: "creativeJob", data: record, expectedData: expected }]);
      return record;
    }
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `CREATIVE#${record.id}`, "creativeJob", record);
    return this.local.write((state) => {
      state.creativeJobs ||= {};
      const previous = state.creativeJobs[record.id];
      if ((expected && !isDeepStrictEqual(previous, expected)) ||
          (previous && (previous.userId !== record.userId || previous.id !== record.id))) {
        throw Object.assign(new Error("Creative job conflict."), { statusCode: 409 });
      }
      if (isDeepStrictEqual(previous, record)) return null;
      state.creativeJobs[record.id] = structuredClone(record);
      return record;
    }, { tables: ["creativeJobs"], skipSave: value => !value }).then(() => record);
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
    }, { tables: ["creativeQuota"] });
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
    const record = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `CREATIVE#${id}`, { consistent: true })
      : await this.local.read(state => state.creativeJobs?.[id]);
    return record?.id === id && record.userId === userId ? record : null;
  }

  async listCreativeJobs(userId) {
    // Reconciliation may issue a refund. Match the storage key as well as the embedded owner.
    const owned = job => job?.userId === userId && typeof job.id === "string" && job.id.length > 0;
    const records = this.dynamo ? (await this.dynamo.query(`USER#${userId}`, "CREATIVE#", {
      keyMatch: row => row.pk === `USER#${userId}` && owned(row.data) && row.sk === `CREATIVE#${row.data.id}`
    })).filter(owned) : await this.local.read(({ creativeJobs = {} }) =>
      Object.values(creativeJobs).filter(job => owned(job) && creativeJobs[job.id] === job));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
  }

  async resumeFileCleanup() {
    if (!this.dynamo) await cleanup.resume(this.local);
  }

  async deleteCreativeJob(userId, id) {
    if (this.dynamo) {
      const job = await this.getCreativeJob(userId, id);
      if (!job) return;
      await this.dynamo.transactPut([{ pk: "USER#" + userId, sk: "CREATIVE#" + id, deleteOnly: true, expectedData: job }]);
      if (!await this.getCreativeJob(userId, id)) await this.deleteCreativeFiles(userId, id);
      return;
    }
    const token = await this.local.write(state => {
      const job = state.creativeJobs?.[id];
      if (job?.userId !== userId || job.id !== id) return;
      cleanup.checkJobKeys(state, userId, id);
      this.creativeFileDirectory(userId, id);
      const ids = [];
      for (const [key, row] of Object.entries(state.materials || {})) {
        if (row.userId !== userId || row.courseId !== "_creative" || !row.id.startsWith(id + "#")) continue;
        if (key !== userId + "#_creative#" + row.id) throw Error("Material owner mismatch.");
        ids.push(row.id);
        delete state.materials[key];
      }
      delete state.creativeJobs[id];
      return cleanup.stage(state, userId, "_creative", ids, id);
    }, { tables: ["creativeJobs","materials","pendingFileDeletes"], skipSave: key => !key });
    if (token) await cleanup.resume(this.local, token);
  }

  creativeFileDirectory(userId, jobId) {
    return cleanup.creativeDirectory(this.local.file, userId, jobId);
  }

  async saveCreativeFile(userId, jobId, fileId, bytes) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) return this.writeMaterial(userId, "_creative", `${jobId}#${fileId}`, { base64: bytes.toString("base64") });
    const directory = this.creativeFileDirectory(userId, jobId);
    await this.local.write(async state => {
      for (const [key, row] of Object.entries(state.pendingFileDeletes || {})) {
        if (row.userId === userId && row.jobId === jobId && !this.local.writer.completedFileDeletes.has(key)) {
          throw Object.assign(Error("Creative cleanup pending."), { statusCode: 409 });
        }
      }
      const target = path.join(directory, fileId);
      await require("./material-files").checkDirectory(path.dirname(this.local.file), directory);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = target + "." + randomUUID() + ".tmp";
      try {
        await fs.writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
        await fs.rename(temporary, target);
      } finally { await fs.unlink(temporary).catch(() => {}); }
    }, { tables: ["pendingFileDeletes"], skipSave: () => true });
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
    await this.local.write(async state => {
      cleanup.checkJobKeys(state, userId, jobId);
      if (state.creativeJobs?.[jobId]?.status === "ready") throw Error("Creative files still in use.");
      await cleanup.removeJob(this.local.file, userId, jobId);
    }, { tables: ["creativeJobs"], skipSave: () => true });
    await this.deleteMaterials(userId, "_creative", `${jobId}#`);
  }
}

Object.assign(StudyBridgeDatabase.prototype, require("./course-removal"));
Object.assign(StudyBridgeDatabase.prototype, require("./schedule-store"));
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
