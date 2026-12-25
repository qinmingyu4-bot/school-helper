"use strict";
const { effectiveRole, inviteRole } = require("./account-roles");
const { membershipTier } = require("./membership");

const limit = 3;
const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const monthOf = date => new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 7);
const summary = (month, ledger, cap = limit) => ({ month, limit: cap, remaining: Math.max(0, cap - ledger.prior - ledger.entries.length) });
const condition = value => value ? { expectedData: value } : { createOnly: true };

function initialLedger(invites, actorId, month) {
  const prior = invites.filter(i => !i.plusGrantMonth && i.createdBy === actorId && i.kind !== "passwordReset" &&
    inviteRole(i) === "student" && Number.isFinite(Date.parse(i.createdAt)) && monthOf(new Date(i.createdAt)) === month).length;
  return { prior, entries: [] };
}

async function quota(db, actorId, invites, date = new Date()) {
  const month = monthOf(date);
  const saved = db.dynamo ? await db.dynamo.get(`USER#${actorId}`, `PLUSGRANTS#${month}`, { consistent: true })
    : await db.local.read(s => s.coAdminPlus?.[actorId]?.[month]);
  const cap = db.dynamo ? limit : await db.local.read(s => s.teamWorkspace?.policies?.[actorId]?.limit ?? limit);
  return summary(month, saved || initialLedger(invites, actorId, month), cap);
}

// Both issuance paths commit their side effect and quota record together.
async function grant(db, { actorId, creators, requestId, expectedMonth, invite, targetId }, date = new Date()) {
  const month = monthOf(date), timestamp = date.toISOString();
  if (expectedMonth && expectedMonth !== month) throw error(409, "月份已变更，请刷新名额后重试。");
  const intent = invite ? ["invite", invite.label] : ["upgrade", targetId];
  const record = invite && { ...invite, role: "student", createdBy: actorId, plusGrantMonth: month, uses: 0, maxUses: 1, active: true, createdAt: timestamp, updatedAt: timestamp };
  function plan(actor, target, billing, ledger, access) {
    if (access && !access.rights.includes("invites")) throw error(403, "邀请码权限已关闭。");
    const cap = access?.limit ?? limit;
    if (!actor || effectiveRole(actor, creators) !== "co-admin") throw error(403, "仅 Co-admin 可以使用该名额。");
    const used = ledger.entries.find(e => e.requestId === requestId);
    if (used) {
      if (JSON.stringify(used.intent) !== JSON.stringify(intent)) throw error(409, "操作已变更，请重试。");
      return { result: { invite: used.invite, changed: true, quota: summary(month, ledger, cap) } };
    }
    let upgraded;
    if (!invite) {
      if (!target || effectiveRole(target, creators) !== "student" ||
          !["student", "user", ""].includes(String(target.role ?? "").trim().toLowerCase()) ||
          !["standard", "plus", ""].includes(target.membershipTier ?? "")) {
        throw error(400, "该账号无法通过此入口升级。");
      }
      const paid = billing?.mode === "alipay-live" && billing.entitlementExpiresAt > date.getTime();
      if (paid || membershipTier(target, date.getTime()) === "plus") return { result: { changed: false, quota: summary(month, ledger, cap) } };
      upgraded = { ...target, membershipTier: "plus", membershipSource: "co-admin", membershipUpdatedBy: actorId, membershipUpdatedAt: timestamp, updatedAt: timestamp };
    }
    if (!summary(month, ledger, cap).remaining) throw error(409, `本月的 ${cap} 个 Plus 名额已用完。`);
    const next = { ...ledger, entries: [...ledger.entries, { requestId, intent, at: timestamp, ...(record && { invite: record }) }] };
    return { next, upgraded, result: { changed: true, invite: record, quota: summary(month, next, cap) } };
  }

  if (!db.dynamo) return db.local.write(s => {
    const saved = s.coAdminPlus?.[actorId]?.[month];
    const change = plan(s.users[actorId], s.users[targetId], s.alipayLive?.[targetId], saved || initialLedger(Object.values(s.invites), actorId, month), s.teamWorkspace?.policies?.[actorId]);
    if (change.next) {
      s.coAdminPlus ||= {};
      (s.coAdminPlus[actorId] ||= {})[month] = change.next;
      if (record) s.invites[record.id] = record;
      else s.users[targetId] = change.upgraded;
    }
    return change;
  }, { skipSave: change => !change.next }).then(change => change.result);

  const actorPk = `USER#${actorId}`, targetPk = `USER#${targetId}`, sk = `PLUSGRANTS#${month}`;
  const read = (pk, key) => db.dynamo.get(pk, key, { consistent: true });
  for (let attempt = 0; attempt < 6; attempt++) {
    const [actor, saved, target, billing] = await Promise.all([read(actorPk, "PROFILE"), read(actorPk, sk),
      targetId && read(targetPk, "PROFILE"), targetId && read(targetPk, "BILLING#alipay-live")]);
    const ledger = saved || initialLedger(await db.dynamo.scanType("invite", { consistent: true }), actorId, month);
    const change = plan(actor, target, billing, ledger);
    if (!change.next) return change.result;
    const writes = [
      { pk: actorPk, sk: "PROFILE", checkOnly: true, expectedData: actor },
      { pk: actorPk, sk, type: "coAdminPlus", data: change.next, ...condition(saved) }
    ];
    if (record) writes.push({ pk: `INVITE#${record.code}`, sk: "META", type: "invite", data: record, createOnly: true });
    else writes.push({ pk: targetPk, sk: "PROFILE", type: "user", data: change.upgraded, expectedData: target },
      { pk: targetPk, sk: "BILLING#alipay-live", checkOnly: true, ...condition(billing) });
    try { await db.dynamo.transactPut(writes); return change.result; }
    catch (err) {
      if (err.code !== "TransactionCanceledException" || !err.cancellationReasons?.some(r => ["ConditionalCheckFailed", "TransactionConflict"].includes(r.Code))) throw err;
    }
  }
  throw error(409, "账号信息已变更，请刷新后重试。");
}

module.exports = { quota, grant };
