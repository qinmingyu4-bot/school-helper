"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");

function task(id = "paper") {
  return { id, userId: "a", courseId: "c", conversationId: "default", requestId: "request-01",
    createdAt: "2026-01-01T00:00:00Z", status: "running", batches: [{ id: "one", status: "pending" }] };
}

async function fixture(t, writeMode) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb-progress-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, "local.json");
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = new LocalStore(file, { writeMode });
  await db.createCourse({ id: "c", userId: "a", name: "C" });
  const disk = () => new LocalStore(file).load();
  const read = () => db.getStudyJob("a", "c", "paper");
  return { db, disk, read };
}

for (const mode of ["grouped", "serial"]) {
  test(mode + " study commits capture their queued input", async t => {
    const { db } = await fixture(t, mode);
    const original = task();
    const writing = db.saveStudyJob(original);
    original.batches[0].status = "uncommitted";
    const saved = await writing;
    assert.equal(saved.batches[0].status, "pending");
  });

  test(mode + " changing a saved task or any public read cannot leak into the next disk commit", async t => {
    const { db, disk, read } = await fixture(t, mode);
    const saved = await db.saveStudyJob(task());
    const expected = (await disk()).studyJobs.paper;
    const pending = await db.pendingStudyJobs();
    const listed = await db.listStudyJobs("a", "c", "default");
    assert.equal(pending.length, 1);
    assert.equal(listed.length, 1);
    for (const row of [saved, await read(), ...pending, ...listed]) row.batches[0].status = "uncommitted";
    // A subsequent unrelated write used to persist a mutation that had never been admitted.
    await db.studySlot(0, "owner", Date.now() + 60000, true);
    assert.deepEqual((await disk()).studyJobs.paper, expected);
  });

  test(mode + " progress does not copy unrelated messages or permit stale parent writes", async t => {
    const { db, disk, read } = await fixture(t, mode);
    const saved = await db.saveStudyJob(task());
    const before = await db.local.load();
    const next = await db.updateStudyJob("a", "c", saved.id, item => {
      item.batches[0].status = "done";
      return item;
    });
    const current = await db.local.load();
    assert.equal(next.revision, 2);
    assert.equal(before.studyJobs.paper.batches[0].status, "pending");
    assert.equal(current.messages, before.messages);
    assert.deepEqual((await disk()).studyJobs.paper, next);
    await db.local.write(state => { delete state.courses.c; });
    await assert.rejects(db.saveStudyJob(next, 2), { statusCode: 404 });
    assert.deepEqual(await read(), next);
  });

  test(mode + " displaced study IDs cannot be overwritten by a matching revision", async t => {
    const { db, disk } = await fixture(t, mode);
    const saved = await db.saveStudyJob(task());
    await db.local.write(s => { s.studyJobs.paper.id = "other"; });
    await assert.rejects(db.saveStudyJob(saved, saved.revision), { code: "StudyConflict" });
    assert.equal((await disk()).studyJobs.paper.id, "other");
  });

  test(mode + " a failed progress save stays isolated from adjacent writers", async t => {
    const { db, disk, read } = await fixture(t, mode);
    const saved = await db.saveStudyJob(task());
    const save = t.mock.method(db.local, "save");
    save.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
    const results = await Promise.allSettled([
      db.saveStudyJob({ ...saved, status: "failed" }, 1),
      db.saveStudyJob({ ...saved, status: "completed" }, 1),
      db.saveStudyJob({ ...saved, status: "canceled" }, 1)
    ]);
    assert.match(results[0].reason.message, /disk full/);
    assert.equal(results[1].value.status, "completed");
    assert.equal(results[2].reason.code, "StudyConflict");
    assert.equal(save.mock.callCount(), 2);
    const committed = (await disk()).studyJobs.paper;
    assert.equal(committed.revision, 2);
    assert.equal(committed.status, "completed");
    assert.deepEqual(await read(), committed);
  });
}

test("acceptance publishes the same input snapshot as the queued task", async t => {
  const { db } = await fixture(t, "grouped");
  const job = { ...task(), status: "accepting", acceptRef: "STUDYACCEPT#paper#fixture" };
  const input = { context: { attachments: [{ name: "exercise", text: "initial" }] } };
  const saving = db.saveStudyJob(job, null, null, { input });
  input.context.attachments[0].text = "changed after submission";
  await saving;
  const accepted = await db.readMaterial("a", "c", job.acceptRef);
  assert.equal(accepted.context.attachments[0].text, "initial");
});
