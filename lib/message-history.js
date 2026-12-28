"use strict";
const { DEFAULT_ID, key } = require("../shared/study").courseConversations;
const pageSize = 80;
const stale = () => Object.assign(new Error("聊天记录已变化，请刷新后重试。"), { statusCode: 409 });
const conversation = row => row.conversationId || DEFAULT_ID;
const same = (row, anchor) => row.id === anchor.id && String(row.createdAt) === anchor.createdAt;

function decode(value) {
  if (value === null) return null;
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,1024}$/.test(value)) {
    try {
      const bytes = Buffer.from(value, "base64url");
      const fields = JSON.parse(bytes.toString());
      if (bytes.toString("base64url") === value && Array.isArray(fields) && fields.length === 2 &&
          fields.every(x => typeof x === "string" && x && !x.includes("#"))) {
        return { createdAt: fields[0], id: fields[1] };
      }
    } catch { /* Do not reflect invalid input. */ }
  }
  throw Object.assign(new Error("聊天记录位置无效，请刷新后重试。"), { statusCode: 400 });
}

function result(messages, older) {
  if (!older) return { messages, nextBefore: null };
  const first = messages[0];
  return { messages, nextBefore: Buffer.from(JSON.stringify([String(first.createdAt), first.id])).toString("base64url") };
}

// LocalStore publishes a fresh messages object on commit. Retain only a weak
// reference to that snapshot and keep the legacy insertion order for time ties.
const snapshots = new WeakMap();
function localPage(records, userId, courseId, conversationId, anchor) {
  const scope = key(userId, courseId, conversationId);
  let index = snapshots.get(records);
  if (!index) snapshots.set(records, index = new Map());
  let rows = index.get(scope);
  if (!rows) {
    rows = Object.values(records).filter(row => row.userId === userId && row.courseId === courseId &&
      conversation(row) === conversationId);
    rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    // Do not cache arbitrary requests for missing or empty conversations.
    if (rows.length) index.set(scope, rows);
  }
  const end = anchor ? rows.findIndex(row => same(row, anchor)) : rows.length;
  if (end < 0) throw stale();
  return result(rows.slice(Math.max(0, end - pageSize), end), end > pageSize);
}

async function messagePage(db, userId, courseId, conversationId, before = null) {
  const anchor = decode(before);
  if (!db.dynamo) return db.local.read(state =>
    localPage(state.messages, userId, courseId, conversationId, anchor));

  const pk = "USER#" + userId, prefix = "COURSE#" + courseId + "#MSG#";
  const inScope = row => row && row.userId === userId && row.courseId === courseId && conversation(row) === conversationId;
  const boundary = anchor ? prefix + anchor.createdAt + "#" + anchor.id : "";
  if (anchor) {
    const row = await db.dynamo.get(pk, boundary, { consistent: true });
    if (!inScope(row) || !same(row, anchor)) throw stale();
  }
  // A partition contains all conversations. Continue across unrelated rows
  // and service page boundaries until a matching lookahead row or exhaustion.
  const found = [];
  let cursor;
  do {
    const page = await db.dynamo.queryPage(pk, { prefix, before: boundary, limit: pageSize + 1, cursor });
    for (const row of page.rows) if (inScope(row)) {
      if (found.length === pageSize) return result(found.reverse(), true);
      found.push(row);
    }
    cursor = page.cursor;
  } while (cursor);
  return result(found.reverse(), false);
}

module.exports = { messagePage };
