"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { LocalStore } = require("../lib/local-store");
const schedule = require("../lib/schedule-store");
const mailbox = require("../lib/mailbox-store");
const { version } = require("../lib/mailbox-changes");

const event = { title: "Quiz", kind: "DDL", startsAt: "2026-11-16T09:00", timeZone: "UTC" };
const record = id => ({ id, userId: "alice", courseId: "math", type: "Schedule", text: JSON.stringify(event) });
const connection = { userId: "alice", provider: "gmail", generation: "g", active: true };
const items = ["valid", "occupied"].map(docId => ({ courseId: "math", docId }));

async function fixture(t, writeMode) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-schedule-keys-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const local = new LocalStore(path.join(dir, "db.json"), { writeMode });
  await local.write(state => {
    state.courses.math = { id: "math", userId: "alice", name: "Mathematics" };
    state.documents.valid = record("valid");
    state.documents.displaced = record("occupied");
    state.documents.occupied = { id: "occupied", userId: "bob", courseId: "art", text: "Keep me" };
    state.mailboxes = { "alice:gmail": connection };
    state.mailboxDrafts = { "alice:d": { ...connection, id: "d", status: "pending" } };
  });
  return { ...schedule, ...mailbox, local };
}

for (const mode of ["grouped", "serial"]) {
  for (const action of ["delete", "edit", "cancel", "update"]) {
    test(mode + " displaced schedule rejects the entire " + action + " without changing another owner's file or draft", async t => {
      const db = await fixture(t, mode);
      const before = await fs.readFile(db.local.file, "utf8");
      const changes = items.map(({ docId }) => ({ ...event, title: "Moved", changeAction: action,
        targetId: docId, targetVersion: version(record(docId)) }));
      const operation = action === "delete" || action === "edit"
        ? db.manageScheduleItems("alice", { operation: action, items, patch: { location: "New room" } })
        : db.resolveMailboxDraft("alice", "d", changes, "confirm", "g");
      await assert.rejects(operation, { statusCode: 409 });
      assert.deepEqual(await db.local.read(state => state), JSON.parse(before));
      assert.equal(await fs.readFile(db.local.file, "utf8"), before);
      const retry = await db.manageScheduleItems("alice", { operation: "delete", items: [items[0]] });
      assert.equal(retry.changed, 1);
      assert.equal(await db.local.read(s => s.documents.occupied.text), "Keep me");
    });
  }
  test(mode + " schedule listing excludes a displaced document", async t => {
    const db = await fixture(t, mode);
    assert.deepEqual(await db.listScheduleDocuments("alice", [{ id: "math" }]), [record("valid")]);
  });
}
