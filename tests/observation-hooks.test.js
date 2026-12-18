"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { performance } = require("node:perf_hooks");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const obs = require("../lib/performance-observation");
const hooks = require("../lib/observation-hooks");
const { LocalStore } = require("../lib/local-store");
const { StudyBridgeDatabase } = require("../lib/database");

function observe(t) {
  const control = obs.start({ sampleRate: 1 });
  t.after(() => control.stop());
  return control;
}

// A test may straddle a wall-clock window boundary, even without any sleeps.
function groups(control, key) {
  return control.snapshot().windows.map(w => w.groups[key]).filter(Boolean);
}
function count(control, key, counter) {
  return groups(control, key).reduce((n, g) => n + g[counter], 0);
}
function measured(control, key, field) {
  return groups(control, key).reduce((n, g) => n + (g.metrics[field]?.n ?? 0), 0);
}
function request(method, url, work = () => {}) {
  const res = new EventEmitter();
  let headers = 0;
  res.setHeader = () => { headers++; };
  res.statusCode = 200;
  return hooks.request({ method, url }, res, async () => {
    const result = await work(res);
    res.writableFinished = true;
    res.emit("finish");
    res.emit("close");
    assert.equal(headers, 0);
    return result;
  });
}
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-observation-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return new LocalStore(path.join(dir, "fixture.json"));
}

const chat = "/api/courses/private-course/chat";
const page = "/api/courses/private-course/notes/private-page?page=2";

test("only exact method and path pairs count, never query strings, identifiers or payloads", async t => {
  const control = observe(t);
  await request("GET", "/api/auth/login");
  await request("POST", "/api/auth/login/extra");
  await request("POST", "/api/unknown?next=/api/auth/login");
  await request("POST", "/api/schedule/private-action");
  await request("POST", chat + "/extra");
  await request("GET", "/api/health");
  assert.ok(control.snapshot().windows.every(w => Object.keys(w.groups).length === 0));
  const job = "task_" + "c".repeat(40);
  await request("POST", "/api/auth/login?view=workspace&token=private-key");
  await request("POST", chat + "?token=private-key", res => {
    res.statusCode = 202;
  });
  await request("POST", chat, () => {
    const provider = hooks.provider();
    provider.received();
    provider.resume();
    provider.end();
    return "private-content";
  });
  await request("GET", "/api/courses/private-course/messages?conversationId=private-id");
  await request("GET", "/api/courses/private-course/study-jobs/" + job);
  for (const key of ["login", "chat.accepted", "chat.send", "chat.history", "chat.poll"]) {
    assert.equal(count(control, key, "total"), 1, key);
  }
  assert.equal(measured(control, "chat.send", "provider"), 1);
  assert.equal(measured(control, "chat.send", "headers"), 1);
  assert.equal(measured(control, "chat.accepted", "provider"), 0);
  const output = JSON.stringify(control.snapshot());
  for (const value of [job, "private-", "/api/", "requestId", "jobId", "costId"]) {
    assert.ok(!output.includes(value), "anonymous aggregate must omit " + value);
  }
});

test("a stream failure, premature close and normal finish each settle exactly once", async t => {
  const control = observe(t);
  await request("POST", chat, () => hooks.outcome(502)); // SSE already sent HTTP 200.
  await request("POST", chat, res => res.emit("close")); // late finish must not count twice.
  await request("POST", chat);
  for (const [key, n] of Object.entries({ total: 3, success: 1, failed: 1, aborted: 1, pending: 0 })) {
    assert.equal(count(control, "chat.send", key), n, key);
  }
  assert.equal(measured(control, "chat.send", "total"), 1);
});

test("local writes distinguish wait, actual save, skipped save and failed draft rollback", async t => {
  const store = await fixture(t);
  const control = observe(t);
  const result = await request("PUT", page, () => store.write(state => {
    state.note = { text: "private-text" };
    return "saved";
  }));
  assert.equal(result, "saved");
  const saved = await fs.readFile(store.file, "utf8");
  await request("POST", "/api/schedule/manage", () => store.write(state => {
    state.note.text = "skipped";
    return false;
  }, { skipSave: value => value === false }));
  await request("POST", "/api/schedule/import", async res => {
    // Real serialization failure, without changing permissions or replacing store methods.
    await assert.rejects(store.write(state => { state.note.text = 1n; }), TypeError);
    res.statusCode = 500;
  });
  assert.equal(await store.read(state => state.note.text), "private-text");
  assert.equal(await fs.readFile(store.file, "utf8"), saved);
  assert.equal(measured(control, "note.save", "queue"), 1);
  assert.equal(measured(control, "note.save", "save"), 1);
  assert.equal(measured(control, "schedule.manage", "queue"), 1);
  assert.equal(measured(control, "schedule.manage", "save"), 0);
  assert.equal(count(control, "schedule.import", "failed"), 1);
  assert.equal(measured(control, "schedule.import", "save"), 0);
  await request("PUT", page, () => store.write(state => { state.note.text = "recovered"; }));
  assert.equal(JSON.parse(await fs.readFile(store.file, "utf8")).note.text, "recovered");
  assert.equal(measured(control, "note.save", "save"), 2);
  assert.doesNotMatch(JSON.stringify(control.snapshot()), /private-|fixture\.json/);
});

test("parallel note and history reads keep real external file reads separate from in-memory queries", async t => {
  const store = await fixture(t);
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = store;
  const args = ["private-user", "private-course", "CHAT#date#private-file"];
  const payload = { text: "private-document" };
  await db.writeMaterial(...args, payload);
  const reference = Object.values((await store.load()).materials)[0].file;
  const control = observe(t);
  const [note, history] = await Promise.all([
    request("GET", page, () => db.readMaterial(...args)),
    request("GET", "/api/courses/private-course/messages", () => store.read(state => state.messages))
  ]);
  assert.deepEqual(note, payload);
  assert.deepEqual(history, {});
  assert.equal(measured(control, "note.read", "file"), 1);
  assert.equal(measured(control, "chat.history", "query"), 1);
  assert.equal(measured(control, "chat.history", "file"), 0);
  assert.equal(measured(control, "note.read", "save"), 0);
  const output = JSON.stringify(control.snapshot());
  assert.doesNotMatch(output, /private-|fixture\.json/);
  assert.ok(!output.includes(reference.digest));
});

test("worker attempts cannot contribute provider or initial queue times to their caller or each other", async t => {
  const control = observe(t);
  const created = "2026-01-01T00:00:00Z", started = "2026-01-01T00:00:01Z";
  await request("POST", chat, async res => {
    res.statusCode = 202;
    await Promise.all([
      hooks.worker("study.plan", async () => {
        await new Promise(resolve => setImmediate(resolve));
        const call = hooks.provider();
        call.received();
        call.resume();
        call.end();
      }, false, created, started),
      hooks.worker("study.batch", async () => {
        await Promise.resolve();
        hooks.outcome(502);
      }, true, created, started),
      hooks.detached(async () => { assert.equal(hooks.provider(), undefined); }),
      hooks.worker("import.worker", async () => {})
    ]);
    hooks.timer("save")();
  });
  assert.equal(measured(control, "chat.accepted", "save"), 1);
  assert.equal(count(control, "chat.batch", "failed"), 1);
  for (const key of ["chat.accepted", "chat.plan", "chat.batch", "note.prepare"]) {
    assert.equal(count(control, key, "total"), 1, key);
    assert.equal(measured(control, key, "jobQueue"), Number(key === "chat.plan"), key);
    assert.equal(measured(control, key, "provider"), Number(key === "chat.plan"), key);
  }
  assert.equal(count(control, "chat.batch", "retries"), 1);
  assert.equal(count(control, "chat.plan", "retries"), 0);
  assert.doesNotMatch(JSON.stringify(control.snapshot()), /task_|import_|batchId|jobId|costId/);
});

test("stopping during a request cannot contaminate a fresh observation", async t => {
  const control = observe(t);
  let next;
  const result = await request("POST", chat, async () => {
    control.stop();
    assert.equal(control.snapshot(), null);
    next = observe(t);
    await request("POST", "/api/auth/login");
    return "intact";
  });
  assert.equal(result, "intact");
  assert.equal(control.snapshot(), null);
  assert.equal(count(next, "chat.send", "total"), 0);
  assert.equal(count(next, "login", "success"), 1);
});

test("diagnostic faults never change the durable commit, published state, attachment or HTTP response", async t => {
  const store = await fixture(t);
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = store;
  const data = ["secret user", "secret course", "CHAT#date#secret id"];
  await db.writeMaterial(...data, { text: "secret document" });
  const add = obs.add;
  for (const stage of ["queue", "save", "query", "file", "finish"]) {
    const control = observe(t);
    const fault = stage === "finish"
      ? t.mock.method(obs, "finish", () => { throw Error("observer failure"); })
      : t.mock.method(obs, "add", (ticket, field, ms) => {
        if (field === stage) throw Error("observer failure");
        return add(ticket, field, ms);
      });
    const result = await request("PUT", page, async () => {
      await store.write(state => { state.sequence = stage; });
      assert.equal(await store.read(state => state.sequence), stage);
      return db.readMaterial(...data);
    });
    fault.mock.restore();
    assert.equal(control.reason, "fault");
    assert.equal(control.snapshot(), null);
    assert.equal(result.text, "secret document");
    assert.equal((await new LocalStore(store.file).load()).sequence, stage);
  }
});

test("first stream output is measured once and receipt storage is not provider time", async t => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  t.mock.method(Date, "now", () => 1800000 + clock);
  const control = observe(t);
  await request("POST", chat, async () => {
    const call = hooks.provider();
    clock += 12;
    call.received();
    clock += 100;
    call.resume();
    clock += 16;
    hooks.firstDelta();
    clock += 4;
    hooks.firstDelta();
    hooks.detached(() => call.end());
    call.end();
  });
  const [row] = groups(control, "chat.send");
  for (const [key, ms] of Object.entries({ provider: 32, headers: 12, firstDelta: 128 })) {
    assert.equal(row.metrics[key].n, 1);
    assert.equal(row.metrics[key].p95, ms);
  }
});

test("observer failure at entry never retries business work or swallows application errors", async t => {
  const control = observe(t);
  t.mock.method(obs, "begin", () => { throw Error("observer failure"); });
  let calls = 0;
  const error = new Error("application failure");
  await assert.rejects(request("POST", chat, () => { calls++; throw error; }), e => e === error);
  assert.equal(calls, 1);
  assert.equal(control.reason, "fault");
  assert.equal(hooks.provider(), undefined);
});
