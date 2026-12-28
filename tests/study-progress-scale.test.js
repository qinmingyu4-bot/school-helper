"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");

async function fixture(t, writeMode) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb-progress-queue-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, "database.json");
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = new LocalStore(file, { writeMode });
  await db.createCourse({ id: "c", userId: "u", name: "C" });
  const common = { userId: "u", courseId: "c", conversationId: "default",
    createdAt: "2026-01-01T00:00:00Z", requestId: "request-1", batches: [{ status: "initial" }] };
  await db.saveStudyJob({ ...common, id: "history", status: "completed" });
  const current = await db.saveStudyJob({ ...common, id: "now", status: "running" });
  return { db, tmp, file, current, disk: () => new LocalStore(file).load() };
}

test("progress replaces one job, leaving prior snapshots and public reads isolated", async t => {
  const { db, current, disk } = await fixture(t, "grouped");
  const before = await db.local.load();
  current.batches[0].status = "done";
  const updated = await db.saveStudyJob(current, 1);
  const after = await db.local.load();
  assert.notEqual(after.studyJobs, before.studyJobs);
  assert.notEqual(after.studyJobs.now, before.studyJobs.now);
  assert.equal(after.studyJobs.history, before.studyJobs.history);
  assert.notEqual(after.courses.c, before.courses.c);
  assert.equal(before.studyJobs.now.batches[0].status, "initial");
  updated.batches[0].status = "external";
  (await db.getStudyJob("u", "c", "history")).batches[0].status = "external";
  assert.equal(after.studyJobs.now.batches[0].status, "done");
  assert.equal(after.studyJobs.history.batches[0].status, "initial");
  assert.deepEqual(after, await disk());
});

test("a throwing retry overlap callback cannot change old jobs", async t => {
  const { db, current, disk } = await fixture(t, "grouped");
  const failed = await db.saveStudyJob({ ...current, status: "failed" }, 1);
  const before = await disk();
  await assert.rejects(db.saveStudyJob({ ...failed, status: "running" }, 2, sibling => {
    sibling.batches[0].status = "leaked";
    throw Error("rejected");
  }), /rejected/);
  assert.deepEqual(await db.local.load(), before);
  assert.deepEqual(await disk(), before);
});

for (const mode of ["serial", "grouped"]) {
  for (const step of ["writeFile", "rename"]) {
    test(mode + " " + step + " ENOSPC rejects only the failing progress write and leaves no torn revision", async t => {
      const { db, current, tmp, file, disk } = await fixture(t, mode);
      const before = await disk();
      const original = fs[step];
      let injected = false;
      t.mock.method(fs, step, async (name, data, options) => {
        if (!injected && String(name).startsWith(file + ".") && name.endsWith(".tmp")) {
          injected = true;
          if (step === "writeFile") await original(name, data.slice(0, 20), options);
          throw Object.assign(Error("disk full"), { code: "ENOSPC" });
        }
        return original(name, data, options);
      });
      const failed = db.saveStudyJob({ ...current, status: "failed" }, 1);
      const witness = db.local.write(async draft => {
        assert.deepEqual(draft, before);
        assert.deepEqual(await disk(), before);
        assert.deepEqual(await fs.readdir(tmp), ["database.json"]);
        assert.equal(db.local.lastSaveFailed, true);
      }, { skipSave: () => true });
      const retry = db.saveStudyJob({ ...current, status: "completed" }, 1);
      const stale = db.saveStudyJob({ ...current, status: "canceled" }, 1);
      const [, , saved] = await Promise.all([
        assert.rejects(failed, { code: "ENOSPC" }), witness, retry, assert.rejects(stale, { code: "StudyConflict" })
      ]);
      await db.local.pending;
      assert.equal(db.local.writing, 0);
      assert.equal(db.local.saveFailures, 1);
      assert.equal(db.local.lastSaveFailed, false);
      assert.equal(saved.revision, 2);
      assert.equal(saved.status, "completed");
      const reopened = await disk();
      assert.deepEqual(reopened.studyJobs.now, saved);
      assert.deepEqual(reopened.studyJobs.history, before.studyJobs.history);
      assert.deepEqual(await db.local.load(), reopened);
    });
  }
}
