"use strict";

const trace = require("../request-trace");
const { now, activityDue } = require("./records");

function authCodeKey(email, purpose) {
  return `${purpose}:${email}`;
}

module.exports = {
  async createAuthCode(record) {
    const next = { ...record, createdAt: record.createdAt || now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`AUTH#${next.email}`, next.purpose, "authCode", next);
    return this.local.write((db) => {
      db.authCodes ||= {};
      db.authCodes[authCodeKey(next.email, next.purpose)] = next;
      return next;
    }, { tables: ["authCodes"] });
  },

  async getAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.get(`AUTH#${email}`, purpose, { consistent: true });
    return this.local.read((db) => db.authCodes?.[authCodeKey(email, purpose)] || null);
  },

  async deleteAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.delete(`AUTH#${email}`, purpose);
    await this.local.write(db => {
      const key = authCodeKey(email, purpose);
      if (!db.authCodes || !Object.hasOwn(db.authCodes, key)) return false;
      delete db.authCodes[key];
      return true;
    }, { tables: ["authCodes"], skipSave: changed => !changed });
  },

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
      if (JSON.stringify(db.appearances[userId]) === JSON.stringify(record)) return db.appearances[userId];
      db.appearances[userId] = record;
      return record;
    }, { batch: true, tables: ["appearances"], skipSave: value => value !== record });
  },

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
  },

  async getSession(tokenHash) {
    const session = this.dynamo ? await this.dynamo.get(`SESSION#${tokenHash}`, "META", { consistent: true })
      : await this.local.read(db => db.sessions[tokenHash]);
    // Historical sessions can omit the redundant key, but cannot contradict it.
    return session && (!Object.hasOwn(session, "tokenHash") || session.tokenHash === tokenHash) ? session : null;
  },

  async deleteSession(tokenHash) {
    if (this.dynamo) return this.dynamo.delete(`SESSION#${tokenHash}`, "META");
    await this.local.write(db => {
      if (!Object.hasOwn(db.sessions, tokenHash)) return false;
      delete db.sessions[tokenHash];
      return true;
    }, { batch: true, tables: ["sessions"], skipSave: changed => !changed });
  },
};
