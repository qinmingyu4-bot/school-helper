"use strict";

const { randomInt } = require("crypto");
const { RETENTION_DAYS, dateKey } = require("../usage-analytics");
const { activityDue } = require("./records");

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

function earlierSteps(previous = {}, steps, at) {
  const changes = [...steps].filter(step => !previous[step] || previous[step] > at);
  return changes.length ? { ...previous, ...Object.fromEntries(changes.map(step => [step, at])) } : null;
}

module.exports = {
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
    const existing = await this.local.read(db => db.usageSince);
    if (existing) return existing;
    return this.local.write((db) => {
      if (db.usageSince) return { since: db.usageSince, existing: true };
      db.usageSince = start;
      return { since: start };
    }, { batch: true, tables: ["usageSince"], skipSave: (result) => result.existing }).then((result) => result.since);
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
  },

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
  },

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
  },

  async getUsageSteps(userId) {
    if (this.dynamo) return (await this.dynamo.get(`USER#${userId}`, "USAGE_STEPS", { consistent: true })) || {};
    return this.local.read((db) => db.usageSteps?.[userId] || {});
  },

  // Also used by older analytics callers which persist the milestones separately.
  async markUsageSteps(userId, steps, at) {
    if (this.dynamo) return this.updateUsageRecord(`USER#${userId}`, "USAGE_STEPS", "usageSteps",
      previous => earlierSteps(previous || {}, steps, at));
    return this.local.write(db => {
      const updated = earlierSteps(db.usageSteps?.[userId], steps, at);
      if (updated) (db.usageSteps ||= {})[userId] = updated;
      return Boolean(updated);
    }, { batch: true, tables: ["usageSteps"], skipSave: changed => !changed });
  },
};
