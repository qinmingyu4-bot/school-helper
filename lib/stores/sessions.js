"use strict";

const { now } = require("./records");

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
    });
  },

  async getAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.get(`AUTH#${email}`, purpose, { consistent: true });
    return this.local.read((db) => db.authCodes?.[authCodeKey(email, purpose)] || null);
  },

  async deleteAuthCode(email, purpose) {
    if (this.dynamo) return this.dynamo.delete(`AUTH#${email}`, purpose);
    return this.local.write((db) => {
      if (db.authCodes) delete db.authCodes[authCodeKey(email, purpose)];
    });
  },

  async createSession(session) {
    const record = { ...session, createdAt: now() };
    if (this.dynamo) await this.dynamo.put(`SESSION#${record.tokenHash}`, "META", "session", record);
    else await this.local.write((db) => { db.sessions[record.tokenHash] = record; });
    await this.recordUserActivity(record.userId).catch(() => console.warn("Unable to record login activity."));
    return record;
  },

  async getSession(tokenHash) {
    if (this.dynamo) return this.dynamo.get(`SESSION#${tokenHash}`, "META", { consistent: true });
    return this.local.read((db) => db.sessions[tokenHash] || null);
  },

  async deleteSession(tokenHash) {
    if (this.dynamo) return this.dynamo.delete(`SESSION#${tokenHash}`, "META");
    return this.local.write((db) => {
      delete db.sessions[tokenHash];
    });
  }
};
