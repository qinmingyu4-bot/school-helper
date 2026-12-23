"use strict";

const { randomInt } = require("crypto");
const { RETENTION_DAYS, dateKey } = require("../usage-analytics");

module.exports = {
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
  },

  async getUserActivity(userId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, "ACTIVITY", { consistent: true });
    return this.local.read((db) => db.userActivity?.[userId] || null);
  },

  async listUserActivity() {
    if (this.dynamo) return this.dynamo.scanType("userActivity");
    return this.local.read((db) => Object.values(db.userActivity || {}));
  },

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
  },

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
  },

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
  },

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
  },

  async getUsageSteps(userId) {
    if (this.dynamo) return (await this.dynamo.get(`USER#${userId}`, "USAGE_STEPS", { consistent: true })) || {};
    return this.local.read((db) => db.usageSteps?.[userId] || {});
  },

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
};
