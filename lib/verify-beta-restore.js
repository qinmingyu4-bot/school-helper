"use strict";
// Offline only. The input is the result of local-backup.verify(), never a live database.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const check = ok => { if (!ok) throw Error("Mismatch"); };
const hash = data => createHash("sha256").update(data).digest("hex");

async function read(file, json, row) {
  const fh = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    check(stat.isFile() && stat.nlink === 1 && (!row || stat.size === row.bytes));
    if (json) {
      const data = await fh.readFile();
      if (row) check(hash(data) === row.sha256);
      return data;
    }
    const digest = createHash("sha256");
    for await (const chunk of fh.createReadStream({autoClose:false})) digest.update(chunk);
    check(digest.digest("hex") === row.sha256);
  } finally { await fh.close(); }
}

// Only these two fields may change during recovery. Preserve the original identity,
// owner, destination, and any filing markers even after an interrupted conversion.
async function checkJob(file, row, source) {
  const original = JSON.parse(await read(path.join(source.imports, row.name), true, row));
  const job = JSON.parse(await read(file, true));
  check(job.owner === row.owner && Number.isSafeInteger(job.updated));
  check(job.updated > Date.now() - 86400000 && job.updated <= Date.now());
  if (original.state === "working") original.state = "queued";
  check(isDeepStrictEqual(job, {...original, updated:job.updated}));
}

async function checkCopy({db, state, entries, source}, root) {
  check((await fs.lstat(root)).isDirectory());
  const bytes = await read(path.join(root, "database.json"), true);
  check(bytes.equals(db));
  const copy = JSON.parse(bytes);
  check(isDeepStrictEqual(copy, state));
  const expected = new Map();
  for (const [folder, rows] of [["material-files", entries.materialFiles],
    ["creative-files", entries.creativeInventory], ["class-note-imports", entries.importInventory]]) {
    for (const row of rows) {
      const name = folder + "/" + row.name;
      check(!expected.has(name));
      expected.set(name, row);
    }
  }
  async function walk(dir, prefix) {
    for (const entry of await fs.readdir(dir, {withFileTypes:true})) {
      const file = path.join(dir, entry.name), name = prefix + entry.name;
      if (name === "database.json") continue;
      if (entry.isDirectory()) { await walk(file, name + "/"); continue; }
      const row = expected.get(name);
      check(entry.isFile() && row);
      expected.delete(name);
      if (name.startsWith("class-note-imports/") && name.endsWith("/status.json")) {
        await checkJob(file, row, source);
      } else if (name.startsWith("material-files/")) {
        check(JSON.parse(await read(file, true, row)) != null);
      } else await read(file, false, row);
    }
  }
  await walk(root, "");
  check(expected.size === 0);
  return copy;
}

function checkRecords(s, entries) {
  const rows = k => Object.entries(s[k] ?? {});
  const has = k => rows(k).length > 0;
  const user = id => typeof id === "string" && Object.hasOwn(s.users, id) && s.users[id]?.id === id;
  const owns = r => user(r.userId) && (r.courseId === "general" || s.courses[r.courseId]?.userId === r.userId);
  function material(u, c, id) {
    const m = s.materials?.[[u,c,id].join("#")];
    check(m && m.userId === u && m.courseId === c && m.id === id && (m.file || m.value != null));
  }
  for (const [id] of rows("users")) check(user(id));
  for (const table of ["billing","alipayLive","alipayTest","aiUsage","uploadStorage","coAdminPlus"]) {
    for (const [owner, record] of rows(table)) check(user(owner) && record && typeof record === "object");
  }
  for (const [, ledger] of rows("aiUsage")) {
    for (const p of Object.values(ledger.periods || {})) {
      for (const amount of [p.used, p.estimated, ...Object.values(p.holds || {}).map(h => h.amount)]) {
        if (amount != null) check(Number.isSafeInteger(amount) && amount >= 0);
      }
    }
  }
  if (s.sampleCourseSeeds !== undefined) check(s.sampleCourseSeeds && typeof s.sampleCourseSeeds === "object" && !Array.isArray(s.sampleCourseSeeds));
  for (const [id,flag] of rows("sampleCourseSeeds")) check(user(id) && flag === true);
  for (const [,u] of rows("users")) if (u.betaSampleCoursesAdded !== undefined) check(typeof u.betaSampleCoursesAdded === "boolean");
  for (const [id,j] of rows("studyJobs")) check(j.id === id && owns(j));
  for (const [id,c] of rows("courses")) {
    check(c.id === id && user(c.userId));
    if (c.sampleDocumentIds === undefined) continue;
    check(Array.isArray(c.sampleDocumentIds) && new Set(c.sampleDocumentIds).size === c.sampleDocumentIds.length);
    for (const docId of c.sampleDocumentIds) {
      check(typeof docId === "string" && docId.length > 0);
      const doc = s.documents?.[docId];
      // Removing a reading is permanent. Never recreate missing readings.
      if (doc) check(doc.courseId === id && doc.userId === c.userId);
    }
  }
  let attachments = false;
  for (const [id,m] of rows("messages")) {
    check(m.id === id && owns(m));
    if (m.attachmentRef) { material(m.userId, m.courseId, m.attachmentRef); attachments = true; }
  }
  for (const [,m] of rows("directMessages")) if (m.attachmentRef) {
    check(m.attachments?.length && user(m.senderId));
    for (const i of m.attachments.keys()) material("_classmates", m.chatId, m.attachmentRef + "#FILE#" + i);
    attachments = true;
  }
  for (const [id,d] of rows("documents")) {
    check(d.id === id && owns(d));
    if (d.materialStored) material(d.userId, d.courseId, "DOC#" + id);
    if (d.hasSourcePdf || d.originalIsPdf) material(d.userId, d.courseId, "DOCFILE#" + id + "#PDF");
    else if (d.figureCount) material(d.userId, d.courseId, "DOCFILE#" + id + "#FIGURES");
    if (d.originalFileName && !d.originalIsPdf) material(d.userId, d.courseId, "DOCFILE#" + id + "#ORIGINAL");
  }
  for (const [,n] of rows("courseNotes")) {
    const d = s.documents[n.documentId];
    check(d && owns(n) && d.userId === n.userId && d.courseId === n.courseId && Array.isArray(n.items));
  }
  for (const [,p] of rows("officeProjects")) if (!p.deletedAt) material(p.userId, "_office", p.materialId);
  for (const [k,m] of rows("materials")) {
    check(m.userId === "_classmates" || user(m.userId));
    check(k === [m.userId,m.courseId,m.id].join("#"));
    // Database.chatFileNumbers persists a numbering ledger in the same
    // collection. It has no file payload. A message reference still must.
    if (!m.file && m.value == null && /^FILENUM#[^#]*#$/.test(m.id)) {
      check(m.starts && typeof m.starts === "object" && !Array.isArray(m.starts));
      check(Number.isSafeInteger(m.next) && m.next > 0);
      for (const n of Object.values(m.starts)) check(Number.isSafeInteger(n) && n > 0 && n < m.next);
    } else material(m.userId, m.courseId, m.id);
  }
  for (const row of entries.creativeInventory) {
    // Unattributed legacy files must be retained without inventing a new owner.
    if (row.owner != null) check(user(row.owner) && row.name.startsWith(hash(row.owner) + "/"));
  }
  for (const row of entries.importInventory) check(user(row.owner));
  return {
    users:has("users"), courses:has("courses"), messages:has("messages") || has("directMessages"),
    notes:has("courseNotes") || rows("documents").some(([,d]) => d.blankNote || d.hasSourcePdf),
    attachments, materials:has("materials"), creative:entries.creativeInventory.length > 0,
    imports:entries.importInventory.length > 0, usage:has("aiUsage"),
    membership:rows("users").some(([,u]) => !!(u.membershipTier || u.inviteId || u.inviteCode)),
    billing:["billing","alipayLive","alipayTest"].some(has)
  };
}

async function verifyBetaRestore(source, restored) {
  try {
    return checkRecords(await checkCopy(source, restored), source.entries);
  } catch {
    // Do not expose paths, malformed payloads or account references in deployment logs.
    throw Error("Beta restore verification failed.");
  }
}
module.exports = {verifyBetaRestore};
