"use strict";
const { checkLedger, conflict } = require("./billing-identity");
const { effectiveRole, inviteRole } = require("./account-roles");
const { membershipTier } = require("./membership");
const { normalizeEmail } = require("./security");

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

// Only return the issuer's own direct gifts. Never export invite records,
// idempotency keys, internal user IDs or the recipient's other identifiers.
async function history(db, actorId) {
  const direct = ledgers => ledgers.flatMap(ledger => ledger.entries.filter(entry => entry.intent[0] === "upgrade"));
  const entries = [];
  if (db.dynamo) {
    // Monthly ledgers are ordered newest first. Older months cannot displace a full page.
    let cursor;
    do {
      const page = await db.dynamo.queryPage(`USER#${actorId}`, { prefix: "PLUSGRANTS#", limit: 12, cursor });
      entries.push(...direct(page.rows));
      cursor = page.cursor;
    } while (cursor && entries.length < 20);
  } else {
    entries.push(...await db.local.read(s => direct(Object.values(s.coAdminPlus?.[actorId] || {}))));
  }
  return entries
    .sort((a,b) => b.at.localeCompare(a.at)).slice(0, 20)
    .map(({ at, recipient }) => ({ at, recipient: recipient || null }));
}

function giftRecipient(identifier) {
  if (!identifier.includes("@")) return "SB ID · " + identifier;
  const [name, domain] = identifier.split("@");
  return name.slice(0, 2) + "***@" + domain;
}

// Both issuance paths commit their side effect and quota record together.
async function grant(db, { actorId, creators, requestId, expectedMonth, invite, targetId, gift }, date = new Date()) {
  const month = monthOf(date), timestamp = date.toISOString();
  if (expectedMonth && expectedMonth !== month) throw error(409, "月份已变更，请刷新名额后重试。");
  const intent = invite ? ["invite", invite.label] : ["upgrade", targetId];
  const record = invite && { ...invite, role: "student", createdBy: actorId, plusGrantMonth: month, uses: 0, maxUses: 1, active: true, createdAt: timestamp, updatedAt: timestamp };
  function plan(actor, target, billing, ledger, access) {
    const admin = !invite && gift?.role === "admin";
    const actorRole = admin ? "admin" : "co-admin";
    if (!actor || actor.id !== actorId || effectiveRole(actor, creators) !== actorRole) throw error(403, "此账号无权赠送会员。");
    if (!admin && access && !access.rights.includes("invites")) throw error(403, "会员赠送权限已关闭。");
    const cap = access?.limit ?? limit;
    const balance = current => admin ? null : summary(month, current, cap);
    const used = ledger.entries.find(e => e.requestId === requestId);
    if (used) {
      if (JSON.stringify(used.intent) !== JSON.stringify(intent)) throw error(409, "操作已变更，请重试。");
      return { result: { invite: used.invite, changed: true, quota: balance(ledger) } };
    }
    let upgraded;
    if (!invite) {
      if (target && target.id !== targetId) throw conflict();
      if (!target || effectiveRole(target, creators) !== "student" ||
          !["student", "user", ""].includes(String(target.role ?? "").trim().toLowerCase()) ||
          !["standard", "plus", ""].includes(target.membershipTier ?? "")) {
        throw error(400, "该账号无法通过此入口升级。");
      }
      // Recheck the requested address/ID inside the write in case it changed since lookup.
      if (gift) {
        const actual = gift.identifier.includes("@") ? normalizeEmail(target.email) : target.profile?.sbId;
        if (actual !== gift.identifier) throw error(409, "账号信息已变更，请刷新后重试。");
      }
      // Old grant checks also accepted the two-field read-only pass projection.
      const legacy = billing?.mode === "alipay-live" && Number.isSafeInteger(billing.entitlementExpiresAt) && Object.keys(billing).length === 2;
      if (!legacy) checkLedger(billing, targetId, "alipay-live");
      const paid = billing?.mode === "alipay-live" && billing.entitlementExpiresAt > date.getTime();
      if (paid || membershipTier(target, date.getTime()) === "plus") return { result: { changed: false, quota: balance(ledger) } };
      upgraded = { ...target, membershipTier: "plus", membershipSource: actorRole, membershipUpdatedBy: actorId, membershipUpdatedAt: timestamp, updatedAt: timestamp };
    }
    if (!admin && !balance(ledger).remaining) throw error(409, `本月的 ${cap} 个 Plus 名额已用完。`);
    const entry = { requestId, intent, at: timestamp };
    if (record) entry.invite = record;
    if (gift) entry.recipient = giftRecipient(gift.identifier);
    const next = { ...ledger, entries: [...ledger.entries, entry] };
    return { next, upgraded, result: { changed: true, invite: record, quota: balance(next) } };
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
  }, { tables: ["users", "alipayLive", "invites", "coAdminPlus", "teamWorkspace"], skipSave: change => !change.next }).then(change => change.result);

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

module.exports = { quota, grant, history };
