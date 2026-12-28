"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudySources } = require("../lib/study-sources");
const { resolveCitation } = require("../lib/study-source-preview");
const { revision } = require("../lib/study-index");

const scope = { userId: "alice", courseId: "math", conversationId: "default" };
const reference = "CHAT#2026-02-18T09:37:34.001Z#selected";
const selected = "attachment:" + reference + ":1";
const files = [{ name: "other" }, { name: "proof", text: "2 + 2 = 4", kind: "text" }];
const message = { ...scope, id: "selected", role: "user", attachmentRef: reference };

function fixture(cloud, messages) {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const reads = [];
  if (cloud) db.dynamo = { query: async (pk, prefix) => {
    assert.deepEqual([pk, prefix], ["USER#alice", "COURSE#math#MSG#"]);
    return Object.values(messages);
  } };
  else db.local = { read: read => read({ messages }) };
  db.readMaterial = async (user, course, id) => {
    assert.deepEqual([user, course], ["alice", "math"]);
    reads.push(id);
    if (id === "STUDYSOURCE#" + reference) return files;
    throw new Error("Unrelated attachment damaged");
  };
  const { studySources } = createStudySources(db);
  return { db, reads, get: (source = selected) => studySources(scope, source) };
}

for (const cloud of [false, true]) {
  const store = cloud ? "simulated Dynamo" : "local";
  test(store + " citation reads only its own group, preserves index and validates revision", async () => {
    const messages = { selected: message, other: { ...message, id: "other", attachmentRef: "CHAT#old#other" } };
    const { get, reads } = fixture(cloud, messages);
    const sources = await get();
    assert.deepEqual(reads, ["STUDYSOURCE#" + reference]);
    assert.deepEqual(sources, [{ ...files[1], id: selected, materialId: reference, attachmentIndex: 1 }]);
    const saved = { start: 0, end: 9, revision: revision(sources[0]) };
    assert.equal(resolveCitation(saved, { text: "" }, sources[0]).excerpt, files[1].text);
    assert.throws(() => resolveCitation(saved, { text: "" }, { ...sources[0], text: "changed" }), { statusCode: 409 });
    assert.deepEqual(await get("attachment:" + reference + ":2"), []);
  });

  test(store + " citation checks message ownership before opening any file", async () => {
    for (const key of ["userId", "courseId", "conversationId", "id", "attachmentRef", "role"]) {
      const { get, reads } = fixture(cloud, { selected: { ...message, [key]: "other" } });
      assert.deepEqual(await get(), [], key);
      assert.equal(reads.length, 0, key);
    }
    const { get, reads } = fixture(cloud, { selected: message });
    for (const id of ["attachment:BAD#old#selected:0", "attachment:CHAT#old#selected:-1", "attachment:" + reference + ":0junk"]) {
      assert.deepEqual(await get(id), []);
    }
    assert.equal(reads.length, 0);
  });

  test(store + " older citation uses original without writing, missing and damaged sources stay distinct", async () => {
    const { db, get } = fixture(cloud, { selected: { ...message, conversationId: undefined, attachmentRef: undefined } });
    db.writeMaterial = () => assert.fail("Citation preview must not backfill files");
    db.readMaterial = async (_, __, key) => {
      if (key === reference) return files.map(file => ({ ...file, dataUrl: "private", figures: ["private"] }));
      if (cloud) throw Object.assign(new Error("Missing"), { materialIssue: "missing" });
      return null;
    };
    assert.deepEqual(await get(), [{ ...files[1], id: selected, materialId: reference, attachmentIndex: 1 }]);
    db.readMaterial = async () => null;
    assert.deepEqual(await get(), []);
    db.readMaterial = async () => { throw new Error("corrupt"); };
    await assert.rejects(get(), /corrupt/);
  });
}
