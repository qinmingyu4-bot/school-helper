"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { createFeedback } = require("../lib/feedback");
const { memoryDynamo } = require("./helpers/community-dynamo");

async function setup(t, backend) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-reports-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.local.file = path.join(dir, "db.json");
  db.dynamo = backend === "dynamo" ? memoryDynamo().store : null;
  return db;
}

const day = "2026-12-08", previous = "2026-12-07";
const slot = n => day + "T00:00:00.000Z-" + String(n).padStart(24, "0");

async function issues(t, backend, entries) {
  const db = await setup(t, backend);
  for (const [index, stored] of entries) {
    const issue = { id: slot(stored), firstAt: day + "T00:00:00.000Z", revision: 1,
      status: "new", user: { id: "student" }, mail: { state: "unconfigured" } };
    if (db.dynamo) await db.dynamo.put("FEEDBACK", "ISSUE#" + slot(index), "feedbackIssue", issue);
    else await db.local.write(state => { (state.feedbackIssues ||= {})[slot(index)] = issue; });
  }
  return createFeedback({ db, now: () => Date.parse(day) });
}

for (const backend of ["local", "dynamo"]) {
  test(backend + " feedback ignores a displaced issue and refuses to update its actual owner", async t => {
    const service = await issues(t, backend, [[1, 2], [2, 2]]);
    const original = await service.get(slot(2));
    await assert.rejects(service.update(slot(1), "resolve", { id: "owner" }), { statusCode: 404 });
    assert.equal(await service.get(slot(1)), null);
    assert.deepEqual(await service.get(slot(2)), original);
    assert.deepEqual((await service.list()).issues.map(r => r.id), [slot(2)]);
    assert.equal((await service.update(slot(2), "resolve", { id: "owner" })).revision, 2);
  });

  test(backend + " feedback pagination crosses displaced rows and keeps the last valid page", async t => {
    const service = await issues(t, backend, Array.from({ length: 24 }, (_, i) => [i + 1, i >= 21 ? 1 : i + 1]));
    const first = await service.list();
    assert.deepEqual(first.issues.map(r => r.id), Array.from({ length: 20 }, (_, i) => slot(21 - i)));
    assert.equal(first.nextBefore, slot(2));
    assert.deepEqual((await service.list(first.nextBefore)).issues.map(r => r.id), [slot(1)]);
  });

  test(backend + " usage counters and feedback diagnostics must match their account and day slots", async t => {
    const db = await setup(t, backend);
    const row = { day, userId: "alice", completed: 2 };
    const rows = [[day, "alice", row], [day, "bob", { ...row, completed: 20 }],
      [previous, "alice", { ...row, completed: 21 }], [previous, "bob", { ...row, userId: "bob", completed: 22 }]];
    if (db.dynamo) {
      // Emulate the ordinary paged query, rather than the bounded ledger page helper.
      const run = db.dynamo.call;
      db.dynamo.call = (op, args) => run(op, op === "Query" ? { ...args, Limit: 1 } : args);
      for (const [d, id, record] of rows) await db.dynamo.put("USAGE#" + d, id, "usageDay", record);
    } else await db.local.write(state => {
      state.usageDays = {};
      for (const [d, id, record] of rows) (state.usageDays[d] ||= {})[id] = record;
    });
    assert.deepEqual(await db.listUsageDays([day, previous]), [row]);
    assert.deepEqual(await db.listUsageDays([day, previous], "alice"), [row]);
    assert.deepEqual(await db.listUsageDays([day, previous], "bob"), []);
  });
}
