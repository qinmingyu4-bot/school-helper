"use strict";
// Standalone synthetic workload. Run this same file with cwd set to each source tree.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { AsyncLocalStorage } = require("node:async_hooks");
const { StudyBridgeDatabase } = require(path.resolve("lib/database"));
const trace = require(path.resolve("lib/request-trace"));
const { createUsageAnalytics } = require(path.resolve("lib/usage-analytics"));
const scope = new AsyncLocalStorage();
const p95 = values => +[...values].sort((a, b) => a - b)[Math.ceil(.95 * values.length) - 1].toFixed(3);

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-write-control-"));
  const storage = trace.storage;
  try {
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local.file = path.join(dir, "local.json");
    const connection = { id: "c", userIds: ["a", "b"] };
    await db.local.write(s => {
      s.classmates.c = connection;
      s.unrelated = "p".repeat(4 * 1024 * 1024);
    });
    const analytics = createUsageAnalytics(db);
    await analytics.started();
    const save = db.local.save.bind(db.local);
    let saves = 0;
    db.local.save = async next => { await save(next); saves++; };
    trace.storage = (work, queuedAt, kind) => {
      const sample = scope.getStore();
      if (queuedAt !== undefined && sample) sample.ms += performance.now() - queuedAt;
      return storage(work, queuedAt, kind);
    };
    const result = { synthetic: true, mode: db.local.writeMode || "baseline" };
    async function measure(name, work) {
      const wait = [], total = [];
      saves = 0;
      for (let i = 0; i < 4; i++) {
        await Promise.all(Array.from({ length: 8 }, (_, j) => scope.run({ ms: 0 }, async () => {
          const start = performance.now();
          await work(i * 8 + j);
          total.push(performance.now() - start);
          wait.push(scope.getStore().ms);
        })));
      }
      result[name] = { n: wait.length, saves, queueP95: p95(wait), totalP95: p95(total) };
    }
    const message = i => ({ senderId: "a", chatId: "c", content: "m" + i, clientId: "client-" + i });
    const messages = [];
    await measure("message", async i => { messages[i] = await db.sendDirectMessage(message(i), { connection }); });
    await measure("receipt", async i => assert.equal(
      await db.markDirectMessagesRead("c", "b", [messages[i].id], { connection }), 1));
    await measure("replay", async i => assert.equal(
      (await db.sendDirectMessage(message(i), { connection })).id, messages[i].id));
    await measure("usage", i => {
      const res = { headersSent: true, writableEnded: true, statusCode: 201 };
      return analytics.request({ method: "POST", url: "/api/courses" }, res, () => {
        analytics.identify({ id: "user" + i }, res);
        analytics.reached("course");
      });
    });
    await measure("unbatched", () => db.local.write(s => { s.counter = (s.counter || 0) + 1; }));
    const disk = JSON.parse(await fs.readFile(db.local.file, "utf8"));
    assert.equal(disk.counter, 32);
    assert.equal(disk.unrelated.length, 4 * 1024 * 1024);
    assert.equal(Object.keys(disk.directMessages).length, 32);
    assert.ok(Object.values(disk.directMessages).every(m => m.readAt));
    assert.equal(Object.keys(disk.usageSteps).length, 32);
    assert.equal(Object.values(disk.usageDays).flatMap(day => Object.values(day)).reduce((n, r) => n + r.courses, 0), 32);
    console.log(JSON.stringify(result));
  } finally {
    trace.storage = storage;
    await fs.rm(dir, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
