"use strict";
// Four pinned checkouts on an ephemeral runner. No service or worker is started.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readers, verifyDatabase } = require("../../scripts/verify-code-rollback");
const versions = {
  legacy: "202584b30a379cd677bd7bd52db96dcd57f585f9",
  candidate: process.env.GITHUB_SHA,
  baseline: "4550fc9113dca7e9a289979ffd460338ac204dbd",
  remediation: "63f630be0af8aa7f1a81b1a4f9a5f84fbf023352"
};
const root = name => path.resolve(__dirname, "../../..", name);
const lib = (name, file) => require(path.join(root(name), "lib", file));
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const location = dir => path.join(dir, "local.json");
const userId = "fixture", courseId = "class", conversationId = "default";
const owner = { userId, courseId };
const note = { ...owner, id: "doc_blank_replay", title: "isolated", blankNote: true, text: "" };
const context = { user: { id: userId, preferences: {} }, course: { id: courseId },
  conversationId, message: "sample", mode: "study", attachments: [] };
const alias = "request-repeat";
const task = key => "task_" + digest([userId, courseId, conversationId, key]).slice(0, 40);
const detected = { questions: [] };

function open(name, dir) {
  process.env.LOCAL_DB_FILE = location(dir);
  const db = new (lib(name, "database").StudyBridgeDatabase)();
  assert.equal(db.local.file, location(dir));
  assert.equal(db.dynamo, null);
  return db;
}

async function append(name, dir, i) {
  const db = open(name, dir);
  if (!i) {
    await db.createUser({ id: userId, email: "a@example.invalid", profile: { sbId: "SAMPLE01" } });
    await db.createCourse({ id: courseId, userId, name: "Example" });
  }
  const id = "row" + i;
  await db.createSession({ userId, tokenHash: id });
  await db.createDocument({ ...owner, id: "doc_blank_" + id, title: id, blankNote: true, text: id });
  const items = lib(name, "schedule-batch").normalizeBatch({ items: [
    { title: id, courseId, kind: "DDL", timeZone: "UTC", startsAt: "2026-01-0" + (i + 1) + "T12:00" }
  ] });
  assert.equal((await db.importScheduleBatch(userId, items)).saved, 1);
  const attachmentRef = "CHAT#test#" + id;
  const attachments = [{ name: id, dataUrl: "data:text/plain;base64," + Buffer.from(id).toString("base64") }];
  const modern = ["baseline", "remediation"].includes(name);
  if (!modern) await db.writeMaterial(userId, courseId, attachmentRef, attachments);
  await db.createMessage({ ...owner, id, conversationId, role: "user", content: id, attachmentRef },
    { attachments, courseGuard: { id: courseId } });
  await db.writeMaterial(userId, courseId, "DOCFILE#" + id, { text: id });
  await db.saveCreativeFile(userId, id, "file", Buffer.from(id));
  await db.putAiCost({ id, startedAt: "2026-01-01T00:00:00.000Z", amount: i + 1 });
  await db.changeAiUsage(userId, old => ({ units: (old?.units || 0) + 1 }));
  await db.saveStudyJob({ ...owner, conversationId, id: task(id), status: "completed",
    questions: [], batches: [], createdAt: new Date().toISOString() });
}

async function check(name, dir, count) {
  const before = await verifyDatabase(location(dir));
  const db = open(name, dir);
  assert.equal((await db.getUser(userId)).profile.sbId, "SAMPLE01");
  assert.equal((await db.getUser(userId)).membershipTier, "standard");
  assert.equal((await db.getAiUsage(userId)).units, count);
  assert.equal((await db.listAiCosts(["2026-01-01"])).length, count);
  const messages = await db.listMessages(userId, courseId);
  assert.equal(messages.length, count);
  const docs = await db.listDocuments(userId, courseId);
  assert.equal(docs.length, count * 2);
  for (let i = 0; i < count; i++) {
    const id = "row" + i;
    assert.equal((await db.getSession(id)).userId, userId);
    assert.equal((await db.getDocumentHeader(userId, courseId, "doc_blank_" + id)).text, id);
    assert.ok(docs.some(doc => doc.type === "Schedule" && JSON.parse(doc.text).title === id));
    const message = messages.find(item => item.id === id);
    assert.equal(message.content, id);
    const files = await db.readMaterial(userId, courseId, message.attachmentRef);
    assert.equal(files[0].dataUrl, "data:text/plain;base64," + Buffer.from(id).toString("base64"));
    assert.deepEqual(await db.readMaterial(userId, courseId, "DOCFILE#" + id), { text: id });
    assert.equal(await db.readMaterial("other", courseId, message.attachmentRef), null);
    assert.deepEqual(await db.readCreativeFile(userId, id, "file"), Buffer.from(id));
    assert.equal((await db.getStudyJob(userId, courseId, task(id))).status, "completed");
    assert.equal(await db.getStudyJob("other", courseId, task(id)), null);
  }
  assert.equal((await verifyDatabase(location(dir))).digest, before.digest);
}

async function roundTrip(temp, from, to) {
  const dir = path.join(temp, from);
  const backup = dir + "-pre", current = dir + "-post";
  await append(from, dir, 0);
  await fs.cp(dir, backup, { recursive: true });
  await check(to, dir, 1);
  await append(to, dir, 1);
  await fs.cp(dir, current, { recursive: true });
  await check(from, dir, 2);
  await append(from, dir, 2);
  await check(to, dir, 3);
  await check(from, backup, 1);
  await check(to, current, 2);
  console.log("verified roundtrip", from, to, "live=3 restored=1,2");
}

// Produce actual deletion, duplicate request and cancellation records. Stop at
// admission if an old reader attempts to submit work. No model calls or charges.
async function seedReplay(dir) {
  const db = open("remediation", dir);
  await db.createDocument(note);
  await db.deleteDocument(userId, courseId, note.id);
  const jobs = lib("remediation", "study-jobs").createStudyJobs({ db, admitUpload: () => assert.fail("unexpected submission") });
  await jobs.stop();
  const job = { ...owner, conversationId, createdAt: new Date().toISOString(), questions: [], batches: [],
    id: task("first-request"), status: "queued", fingerprint: digest(["sample", "study", [], {}]), paperHash: digest(detected) };
  await db.saveStudyJob(job);
  const linked = await jobs.create(context, detected, alias);
  assert.deepEqual(linked.requestAliases, [task(alias)]);
  await db.saveStudyJob({ ...linked, status: "completed" }, linked.revision);
  const stopped = await db.saveStudyJob({ ...job, id: task("second-request"), status: "accepting",
    requestId: "second-request", acceptRef: "STUDYACCEPT#test" }, null, null, { input: { detected } });
  assert.equal((await jobs.cancel(stopped)).resumeAcceptance, true);
}

async function replay(temp, name) {
  const dir = path.join(temp, "copy-" + name);
  await fs.cp(path.join(temp, "replay"), dir, { recursive: true });
  const db = open(name, dir);
  let rejected = false;
  try { await db.createDocument(note); }
  catch (error) { assert.equal(error.code, "NoteRemoved"); rejected = true; }
  const saved = await db.getDocumentHeader(userId, courseId, note.id);
  assert.equal(Boolean(saved), !rejected);
  const jobs = lib(name, "study-jobs").createStudyJobs({ db, admitUpload: () => ({ id: "would-submit" }) });
  await jobs.stop();
  const found = await jobs.create(context, detected, alias);
  const retry = await jobs.retry(await db.getStudyJob(userId, courseId, task("second-request")));
  const verdict = [rejected, found.id === task("first-request"), retry.status, Boolean(retry.resumeAcceptance)];
  const compatible = name === "baseline" || name === "remediation";
  assert.deepEqual(verdict, compatible ? [true, true, "accepting", false] : [false, false, "queued", true]);
  if (!compatible) assert.equal(found.id, "would-submit");
  console.log("verified replay", name, compatible ? "preserved" : "incompatible", ...verdict);
}

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_WORKFLOW, "Isolated StudyBridge handoff");
  assert.equal(process.env.GITHUB_REF, "refs/heads/codex/step25c3g-readiness-20261218");
  process.env.STUDYBRIDGE_DB = "local";
  for (const [name, sha] of Object.entries(versions)) {
    assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root(name), encoding: "utf8" }).trim(), sha);
    assert.equal(require("node:fs").existsSync(path.join(root(name), ".env")), false);
  }
  process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = Object.keys(versions)
    .map(name => path.join(root(name), ".git/objects")).join(path.delimiter);
  readers(root("candidate"), versions.legacy, versions.candidate);
  for (const name of ["baseline", "remediation"]) {
    assert.throws(() => readers(root("candidate"), versions.candidate, versions[name]), { code: "ERR_ASSERTION" });
    assert.throws(() => readers(root("candidate"), versions[name], versions.legacy), { code: "ERR_ASSERTION" });
  }
  console.log("verified existing reader guard rejects mixed families");
  const temp = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP, "cross-reader-"));
  try {
    await roundTrip(temp, "legacy", "candidate");
    await roundTrip(temp, "baseline", "remediation");
    const source = path.join(temp, "replay");
    await fs.cp(path.join(temp, "baseline-post"), source, { recursive: true });
    await seedReplay(source);
    const before = await verifyDatabase(location(source));
    for (const name of Object.keys(versions)) await replay(temp, name);
    assert.equal((await verifyDatabase(location(source))).digest, before.digest);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
