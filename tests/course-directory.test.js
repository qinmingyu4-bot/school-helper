"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { createCourseDirectoryHandler, readCourseDirectory } = require("../lib/course-directory");

test("a directory read never mutates its source or initializes data", async () => {
  const sample = { id: "s", sampleDocumentIds: [] }, regular = { id: "c" };
  const archived = { id: "a", archivedAt: "2026-12-01" };
  const source = Object.freeze([sample, archived, regular].map(Object.freeze));
  const ids = [];
  const list = async id => { ids.push(id); return source; };
  assert.deepEqual(await readCourseDirectory(list, "alice"), [regular, sample]);
  assert.deepEqual(await readCourseDirectory(list, "alice", { archived: true }), [archived]);
  assert.deepEqual(ids, ["alice", "alice"]);
});

test("authentication precedes beta initialization and a single read, archives skip initialization", async () => {
  const calls = [];
  const handler = createCourseDirectoryHandler({
    requireUser: async req => { calls.push("auth"); return req.account; },
    ensureSamples: async id => { await Promise.resolve(); calls.push("seed " + id); },
    listCourses: async id => { calls.push("read " + id); return []; },
    sendJson: (_, code, body) => { calls.push(code); assert.deepEqual(body, { courses: [] }); }
  });
  const url = new URL("http://localhost/api/courses?userId=other");
  await handler({}, {}, url);
  assert.deepEqual(calls.splice(0), ["auth"]);
  const req = { account: { id: "alice" } };
  await handler(req, {}, url);
  assert.deepEqual(calls.splice(0), ["auth", "seed alice", "read alice", 200]);
  url.searchParams.set("archived", "true");
  await handler(req, {}, url);
  assert.deepEqual(calls, ["auth", "read alice", 200]);
});

test("initialization and read errors propagate once without a second read or empty success", async () => {
  for (const failAt of ["seed", "read"]) {
    const error = new Error("fixture");
    const events = [];
    const handler = createCourseDirectoryHandler({
      requireUser: async () => ({ id: "alice" }),
      ensureSamples: async () => { events.push("seed"); if (failAt === "seed") throw error; },
      listCourses: async () => { events.push("read"); throw error; },
      sendJson: () => assert.fail("unexpected success")
    });
    await assert.rejects(handler({}, {}, new URL("http://localhost/api/courses")), e => e === error);
    assert.deepEqual(events, failAt === "seed" ? ["seed"] : ["seed", "read"]);
  }
});

test("one directory query drains DynamoDB pages, omits child rows and preserves storage order within groups", async () => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const { store, calls } = memoryDynamo();
  db.dynamo = store;
  const user = "USER#alice";
  const rows = [
    { id: "01", sampleDocumentIds: ["doc"] }, { id: "01#doc", kind: "document" },
    { id: "02", updatedAt: "2025-01-01" }, { id: "03", archivedAt: "2025-12-01" },
    { id: "04", updatedAt: "2026-01-01" }, { id: "05", sampleDocumentIds: [] }
  ];
  for (const row of rows) await store.put(user, "COURSE#" + row.id, row.kind || "course", row);
  await store.put("USER#bob", "COURSE#foreign", "course", { id: "foreign" });
  calls.length = 0;
  const call = store.call.bind(store);
  // Simulate a storage page boundary without adding HTTP pagination.
  store.call = (operation, body) => call(operation, { ...body, Limit: 2 });
  const courses = await readCourseDirectory(id => db.listCourses(id), "alice");
  assert.deepEqual(courses, [rows[2], rows[4], rows[0], rows[5]]);
  assert.deepEqual(calls.map(c => c.target), ["Query", "Query", "Query"]);
  for (const { body } of calls) {
    assert.equal(body.ConsistentRead, true);
    assert.equal(body.ExpressionAttributeValues[":pk"].S, user);
    assert.equal(body.ExpressionAttributeValues[":prefix"].S, "COURSE#");
  }
  assert.deepEqual(calls.map(c => c.body.ExclusiveStartKey?.sk.S), [undefined, "COURSE#01#doc", "COURSE#03"]);
});
