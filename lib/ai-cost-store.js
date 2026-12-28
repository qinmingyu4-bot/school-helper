"use strict";

const { isDeepStrictEqual } = require("node:util");
const { settledMicros } = require("./ai-cost-reconciliation");

// Accept enrichment of one existing request, never reassignment or a
// second settlement. Keep the same compare-and-write rule for both stores.
function checkReceipt(before, next) {
  const conflict = () => { throw Error("Conflicting AI cost evidence"); };
  if (isDeepStrictEqual(before, next)) return false;
  if (next.status === "pending" || next.status === "unknown") {
    if (next.amountMicros != null) conflict();
  } else if (settledMicros(next) === null) conflict();
  if (!before) return true;
  if (!["pending", "unknown"].includes(before.status) ||
      (before.status === "unknown" && next.status === "pending")) conflict();
  for (const key of ["id","startedAt","userId","payer","operationId","studyToken","studyBatchId",
    "studyAttemptKind","studyRetry","traceId","holdId","model","source","endpoint","action","trigger","pricingVersion","estimateMicros"]) {
    if (before[key] !== next[key]) conflict();
  }
  for (const key of ["providerRequestId","providerResponseId"]) {
    if (before[key] && before[key] !== next[key]) conflict();
  }
  return true;
}

module.exports = {
  async aiCostSince(at) {
    if (!this.dynamo) {
      const previous = await this.local.read(state => state.aiCostSince);
      if (previous) return previous;
      // Racing initializers can supply identical timestamps. Only the first
      // one needs to persist the start of this accounting window.
      const result = await this.local.write(state => {
        if (state.aiCostSince) return { since: state.aiCostSince, changed: false };
        state.aiCostSince = at;
        return { since: at, changed: true };
      }, { tables: ["aiCostSince"], skipSave: result => !result.changed });
      return result.since;
    }
    const previous = await this.dynamo.get("AI_COST", "START", { consistent: true });
    if (previous) return previous.since;
    try { await this.dynamo.transactPut([{ pk: "AI_COST", sk: "START", type: "aiCostStart", data: { since: at }, createOnly: true }]); }
    catch (error) {
      if (error.code !== "TransactionCanceledException") throw error;
      return (await this.dynamo.get("AI_COST", "START", { consistent: true })).since;
    }
    return at;
  },
  async putAiCost(record) {
    record = structuredClone(record);
    const day = record.startedAt.slice(0, 10);
    if (this.dynamo) {
      const pk = "AI_COST#" + day, sk = record.id;
      for (let attempt = 0; attempt < 8; attempt++) {
        const before = await this.dynamo.get(pk, sk, {consistent:true});
        if (!checkReceipt(before, record)) return;
        try {
          await this.dynamo.transactPut([{pk, sk, type:"aiCost", data:record,
            ...(before ? {expectedData:before} : {createOnly:true})}]);
          return;
        } catch (error) {
          if (error.code !== "TransactionCanceledException" || attempt === 7) throw error;
        }
      }
    }
    await this.local.write(s => {
      const rows = (s.aiCosts ||= {})[day] ||= {};
      if (!checkReceipt(rows[record.id], record)) return false;
      rows[record.id] = record;
      return true;
    }, { tables: ["aiCosts"], skipSave: changed => !changed });
  },
  // A stopped worker can miss multiple UTC rollovers. Keep the two recent
  // lookups for ordinary restarts. Older partitions can be sparse.
  async studyGuardDays(createdAt, tokens) {
    const now = Date.now();
    const days = [now, now - 86400000].map(time => new Date(time).toISOString().slice(0, 10));
    const first = Date.parse(createdAt);
    const since = Number.isFinite(first) ? new Date(first).toISOString().slice(0, 10) : "";
    if (since >= days[1]) return days;
    const before = "guard:" + days[1];
    const relevant = key => key.startsWith("guard:") && key < before && key.slice(6) >= since;
    if (!this.dynamo) return this.local.read(state => days.concat(
      Object.entries(state.aiCostControl || {}).filter(([key, guard]) => relevant(key) &&
        Object.values(guard?.holds || {}).some(hold => tokens.has(hold.studyToken)))
        .map(([key]) => key.slice(6))));
    let cursor;
    do {
      const page = await this.dynamo.queryPage("AI_COST_CONTROL", {
        prefix: "guard:", before, keysOnly: true, limit: 99, cursor
      });
      days.push(...page.rows.filter(relevant).map(key => key.slice(6)));
      if (page.rows.length && page.rows.at(-1).slice(6) <= since) break;
      cursor = page.cursor;
    } while (cursor);
    return days;
  },
  // Holds can expire before recovery. Check the durable ledger as well.
  // This path runs only before an automatic retry of the same study batch.
  async unresolvedStudyCost(request, createdAt) {
    if (!request.operationId || !request.userId || !request.studyBatchId) return true;
    const blocks = row => row.operationId === request.operationId &&
      (!row.studyBatchId || row.studyBatchId === request.studyBatchId) &&
      (row.userId !== request.userId || settledMicros(row) === null);
    if (!this.dynamo) return this.local.read(state =>
      Object.values(state.aiCosts || {}).some(day => Object.values(day).some(blocks)));
    const first = Date.parse(String(createdAt).slice(0, 10));
    const last = Date.parse(request.startedAt.slice(0, 10));
    if (!Number.isFinite(first) || first > last) return true;
    for (let day = last; day >= first; day -= 86400000) {
      const rows = await this.listAiCosts([new Date(day).toISOString().slice(0, 10)]);
      if (rows.some(blocks)) return true;
    }
    return false;
  },
  async listAiCosts(days) {
    if (!this.dynamo) return this.local.read((s) => days.flatMap((day) => Object.values(s.aiCosts?.[day] || {})));
    const result = [];
    // Bound database concurrency; queryPage uses consistent reads and drains every page.
    for (const day of days) {
      let cursor;
      do {
        const page = await this.dynamo.queryPage(`AI_COST#${day}`, { limit: 100, cursor });
        result.push(...page.rows); cursor = page.cursor;
      } while (cursor);
    }
    return result;
  }
};

// Small operational state, shared by ledger guards and official-cost caching.
module.exports.changeAiCostControl = async function (key, mutate) {
  if (!this.dynamo) return this.local.write((s) => {
    const next = mutate(structuredClone(s.aiCostControl?.[key] || null));
    if (next === undefined) return null;
    (s.aiCostControl ||= {})[key] = next; return next;
  }, { tables: ["aiCostControl"], skipSave: (next) => next === null });
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await this.dynamo.get('AI_COST_CONTROL', key, { consistent: true });
    const next = mutate(structuredClone(before));
    if (next === undefined) return null;
    try {
      await this.dynamo.transactPut([{ pk: 'AI_COST_CONTROL', sk: key, type: 'aiCostControl', data: next,
        ...(before ? { expectedData: before } : { createOnly: true }) }]); return next;
    } catch (e) { if (e.code !== 'TransactionCanceledException' || attempt === 7) throw e; }
  }
};
module.exports.getAiCostControl = async function (key) {
  return this.dynamo ? this.dynamo.get('AI_COST_CONTROL', key, { consistent: true })
    : this.local.read((s) => s.aiCostControl?.[key] || null);
};
module.exports.markAiCostUnresolved = async function (row) {
  if (row.status !== 'pending') return;
  if (!this.dynamo) return this.local.write((s) => {
    const current = s.aiCosts?.[row.startedAt.slice(0, 10)]?.[row.id];
    if (!isDeepStrictEqual(current, row)) return false;
    current.status = 'unknown'; current.reason = 'interrupted'; return true;
  }, { tables: ["aiCosts"], skipSave: (changed) => !changed });
  try { await this.dynamo.transactPut([{ pk: `AI_COST#${row.startedAt.slice(0,10)}`, sk: row.id, type: 'aiCost',
    data: { ...row, status: 'unknown', reason: 'interrupted' }, expectedData: row }]); }
  catch (e) { if (e.code !== 'TransactionCanceledException') throw e; }
};

module.exports.getStudyCost = async function (day, id) {
  return this.dynamo ? this.dynamo.get(`AI_COST#${day}`, id, { consistent: true })
    : this.local.read(state => state.aiCosts?.[day]?.[id] || null);
};
