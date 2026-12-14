"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { normalizeBatch, storedItems } = require("../lib/schedule-batch");
const calendar = require("../public/schedule-calendar");
const daily = require("../public/daily-checklist");

const today = "2026-12-14";
const timeZone = "Asia/Shanghai";
const now = Date.parse(today + "T08:00:00+08:00");
const accounts = { alice: "math-a", bob: "math-b" };

function schedule(courseId) {
  // Identical names and times deliberately exercise the scope of deduplication.
  const course = "Calculus";
  return normalizeBatch({ timeZone, items: [
    { courseId, course, kind: "LEC", title: "Limits", startsAt: today + "T10:00", endsAt: today + "T11:00" },
    { courseId, course, kind: "DDL", title: "Worksheet", startsAt: today + "T18:00" },
    { courseId, course, kind: "EVENT", title: "Review cards", startsAt: today + "T23:59",
      checklist: true, untimed: true, plannedDate: today, goalTarget: 10, goalProgress: 0 }
  ] });
}

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-regression-schedule-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  // Always select the temporary local store, independent of deployment settings.
  const reopen = () => Object.assign(Object.create(StudyBridgeDatabase.prototype), {
    mode: "local", local: new LocalStore(path.join(dir, "state.json")), dynamo: null
  });
  const db = reopen();
  for (const [id, courseId] of Object.entries(accounts)) {
    await db.createUser({ id, name: id, email: id + "@example.invalid", profile: { sbId: "sb03" + id } });
    await db.createCourse({ id: courseId, userId: id, name: "Calculus" });
    const result = await db.importScheduleBatch(id, schedule(courseId));
    assert.equal(result.saved, 3);
  }
  return { db, reopen };
}

async function read(db, userId) {
  const courses = await db.listCourses(userId);
  assert.deepEqual(courses.map(course => course.id), [accounts[userId]]);
  const documents = await db.listDocuments(userId, accounts[userId]);
  const items = storedItems(courses, documents, userId);
  const agenda = calendar.buildModel({ items, timeZone, now });
  return { items, agenda, list: daily.model(items, today, now) };
}

test("03 schedule: independent retries and mixed-owner batch rejection survive reopening", async t => {
  const { db, reopen } = await fixture(t);
  for (const [id, courseId] of Object.entries(accounts)) {
    const retry = await db.importScheduleBatch(id, schedule(courseId));
    assert.equal(retry.saved, 0);
    assert.equal(retry.duplicates, 3);
  }
  const alice = await read(db, "alice"), bob = await read(db, "bob");
  assert.deepEqual(await db.listDocuments("bob", accounts.alice), []);
  await assert.rejects(db.importScheduleBatch("bob", schedule(accounts.alice)), { statusCode: 404 });
  const items = [bob, alice].map(({ list }) => {
    const { courseId, docId } = list.tasks.find(item => item.checklist);
    return { courseId, docId };
  });
  assert.notEqual(items[0].docId, items[1].docId);
  await assert.rejects(db.manageScheduleItems("bob", { operation: "edit", items, patch: { completed: true } }), { statusCode: 404 });
  await assert.rejects(db.manageScheduleItems("bob", { operation: "delete", items }), { statusCode: 404 });
  const restarted = reopen();
  assert.deepEqual((await read(restarted, "alice")).items, alice.items);
  assert.deepEqual((await read(restarted, "bob")).items, bob.items);
});

test("03 daily checklist: toggling one goal updates the same calendar record only for its owner", async t => {
  const { db, reopen } = await fixture(t);
  const alice = await read(db, "alice"), bob = await read(db, "bob");
  assert.deepEqual(alice.list.events.map(item => item.title), ["Limits"]);
  assert.deepEqual(alice.list.tasks.map(item => item.title).sort(), ["Review cards", "Worksheet"]);
  assert.equal(alice.list.done, 0);
  const goal = alice.list.tasks.find(item => item.checklist);
  const button = { dataset: { action: "daily-toggle", course: goal.courseId, doc: goal.docId } };
  let refreshed;
  // Pass the actual UI request to the local database without opening an HTTP listener.
  await daily.handle(button, {
    state: { scheduleItems: alice.items },
    api(endpoint, { method, body }) {
      assert.equal(endpoint, "/api/schedule/manage");
      assert.equal(method, "POST");
      return db.manageScheduleItems("alice", body);
    },
    isCurrent: () => true,
    reload: async () => { refreshed = await read(db, "alice"); },
    renderPage: () => {}
  });
  assert.equal(button.disabled, false);
  assert.equal(refreshed.list.done, 1);
  const restarted = reopen();
  const saved = await read(restarted, "alice");
  assert.deepEqual(saved.items, refreshed.items);
  assert.deepEqual(saved.agenda.completed.map(item => item.docId), [goal.docId]);
  assert.equal(saved.list.tasks.find(item => item.docId === goal.docId).goalProgress, 10);
  assert.deepEqual(saved.agenda.upcoming.map(item => item.title), ["Limits", "Worksheet"]);
  const other = await read(restarted, "bob");
  assert.deepEqual(other.items, bob.items);
  assert.equal(other.list.done, 0);
  assert.equal(other.agenda.completed.length, 0);
});
