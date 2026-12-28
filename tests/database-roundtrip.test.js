"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");

// Optional second checkout to exercise an actual upgrade followed by code rollback.
// Both versions operate sequentially on a fresh fixture, never on the host database.
const PreviousDatabase = process.env.STUDYBRIDGE_TEST_BASELINE
  ? require(path.resolve(process.env.STUDYBRIDGE_TEST_BASELINE, "lib/database.js")).StudyBridgeDatabase
  : StudyBridgeDatabase;

test("old → current → old retains identity, file references, grade versions and new chat writes", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-roundtrip-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  function open(Database) {
    const db = new Database();
    db.dynamo = null;
    db.local.file = path.join(dir, "users.json");
    return db;
  }
  const before = open(PreviousDatabase);
  for (const id of ["alice", "bob"]) {
    await before.createUser({ id, email: id + "@example.test", name: id, profile: { sbId: id.padEnd(8, "0") },
      legacyField: { preserve: true } });
  }
  await before.createCourse({ id: "math", name: "Math", userId: "alice" });
  const { id } = await before.createConversation("alice", "math");
  const file = { name: "sample.txt", dataUrl: "data:text/plain;base64,YWJj" };
  const ref = await before.saveChatAttachments("alice", "math", "msg1", [file]);
  const groups = [{ id: ref, files: [file] }];
  await before.chatFileNumbers("alice", "math", id, groups);
  await before.saveGradePlan("alice", "math", { version: 0, categories: [], source: "original" });

  const current = open(StudyBridgeDatabase);
  assert.equal((await current.getGradePlan("alice", "math")).source, "original");
  assert.deepEqual(await current.readMaterial("alice", "math", ref), [file]);
  await Promise.all([
    current.updateUser("alice", { profile: { school: "Example" } }, { mergeProfile: true }),
    current.createMessage({ id: "msg2", userId: "alice", courseId: "math", conversationId: id, role: "user", content: "new" }),
    current.saveGradePlan("alice", "math", { version: 1, categories: [], source: "updated" }),
    current.chatFileNumbers("alice", "math", id, [...groups, { id: "next", files: [file] }])
  ]);
  const rollback = open(PreviousDatabase);
  assert.equal((await rollback.findUserBySbId("alice000")).profile.school, "Example");
  assert.deepEqual((await rollback.getUser("alice")).legacyField, { preserve: true });
  await assert.rejects(rollback.updateUser("bob", { profile: { sbId: "alice000" } }), /SB ID is already taken/);
  assert.equal((await rollback.getGradePlan("alice", "math")).version, 2);
  await assert.rejects(rollback.saveGradePlan("alice", "math", { version: 1, categories: [] }), { statusCode: 409 });
  assert.equal((await rollback.getGradePlan("alice", "math")).source, "updated");
  assert.equal((await rollback.listMessages("alice", "math", 10, id))[0].content, "new");
  assert.deepEqual(await rollback.chatFileNumbers("alice", "math", id, groups), { [ref]: 1, next: 2 });
  assert.deepEqual(await rollback.readMaterial("alice", "math", ref), [file]);
  assert.deepEqual(await rollback.listMessages("bob", "math", 10, id), []);
  assert.equal(await rollback.getCourse("bob", "math"), null);
  assert.ok(!await rollback.readMaterial("bob", "math", ref));
});

test("repository split preserves database methods and descriptors on a single instance", () => {
  const descriptors = Database => Object.entries(Object.getOwnPropertyDescriptors(Database.prototype))
    .filter(([name]) => name !== "constructor").map(([name, d]) => ({
      name, arity: d.value.length, enumerable: d.enumerable, configurable: d.configurable, writable: d.writable
    })).sort((a,b) => a.name.localeCompare(b.name));
  assert.deepEqual(descriptors(StudyBridgeDatabase), descriptors(PreviousDatabase));
  for (const name of ["readMaterial", "findUserBySbId", "createDocument", "listMessages", "getCourse", "writeUsageDay"]) {
    assert.equal(Object.getOwnPropertyDescriptor(StudyBridgeDatabase.prototype, name).enumerable, false);
  }
});
