"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const obs = require("../lib/performance-observation");
const trace = require("../lib/request-trace");
const { LocalStore } = require("../lib/local-store");
const materials = require("../lib/material-files");

function observe(t) {
  // Suppress the application’s existing trace channel for synthetic IDs.
  t.mock.method(console, "log", () => {});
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
  res.setHeader = (name, value) => { if (name === "x-request-id") res.id = value; };
  res.statusCode = 200;
  return trace.request({ method, url }, res, async () => {
    const result = await work(res);
    res.writableFinished = true;
    res.emit("finish");
    res.emit("close");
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
  const job = "task_" + "c".repeat(40), cost = randomUUID();
  const id = await request("POST", "/api/auth/login?view=workspace&token=private-key", res => res.id);
  await request("POST", chat + "?token=private-key", res => {
    trace.link(job, "submit");
    res.statusCode = 202;
  });
  await request("POST", chat, () => {
    const provider = trace.dispatch(cost);
    provider.received();
    provider.resume();
    provider.end("completed", 200);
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
  assert.ok(id);
  for (const value of [id, cost, job, "private-", "/api/", "requestId", "jobId", "costId"]) {
    assert.ok(!output.includes(value), "anonymous aggregate must omit " + value);
  }
});

test("a stream failure, premature close and normal finish each settle exactly once", async t => {
  const control = observe(t);
  await request("POST", chat, () => trace.outcome(502)); // SSE already sent HTTP 200.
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
  const args = [store.file, "private-user", "private-course", "private-file"];
  const payload = { text: "private-document" };
  const reference = await materials.write(...args, payload);
  const control = observe(t);
  const [note, history] = await Promise.all([
    request("GET", page, () => materials.read(...args, reference)),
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
  const id = "task_" + "a".repeat(40);
  const job = { id, createdAt: "2026-01-01T00:00:00Z", startedAt: "2026-01-01T00:00:01Z" };
  await request("POST", chat, async res => {
    trace.link(id, "submit");
    res.statusCode = 202;
    await Promise.all([
      trace.background("study", id, async () => {
        trace.attempt(job, { kind: "initial", batchId: "plan" });
        await new Promise(resolve => setImmediate(resolve));
        const call = trace.dispatch(randomUUID());
        call.received();
        call.resume();
        call.end("completed", 200);
      }),
      trace.background("study", id, async () => {
        trace.attempt(job, { kind: "manual", batchId: "b1" });
        await Promise.resolve();
      }),
      trace.background("study", id, async () => {}), // a scheduler check, no attempt
      trace.background("import", "import_" + "b".repeat(40), async () => {})
    ]);
    assert.equal(trace.id(), res.id);
  });
  for (const key of ["chat.accepted", "chat.plan", "chat.batch", "note.prepare"]) {
    assert.equal(count(control, key, "total"), 1, key);
    assert.equal(measured(control, key, "jobQueue"), Number(key === "chat.plan"), key);
    assert.equal(measured(control, key, "provider"), Number(key === "chat.plan"), key);
  }
  assert.equal(count(control, "chat.batch", "retries"), 1);
  assert.equal(count(control, "chat.plan", "retries"), 0);
  assert.doesNotMatch(JSON.stringify(control.snapshot()), /task_|import_|batchId|jobId|costId/);
});

test("trace opt-out takes precedence, stopping during a request cannot contaminate a fresh observation", async t => {
  const control = observe(t);
  const previous = process.env.STUDY_REQUEST_TRACE;
  try {
    process.env.STUDY_REQUEST_TRACE = "off";
    assert.equal(await request("POST", "/api/auth/login", () => trace.id()), undefined);
    assert.equal(count(control, "login", "total"), 0);
  } finally {
    if (previous === undefined) delete process.env.STUDY_REQUEST_TRACE;
    else process.env.STUDY_REQUEST_TRACE = previous;
  }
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
  const data = ["secret user", "secret course", "secret id"];
  const reference = await materials.write(store.file, ...data, { text: "secret document" });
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
      return materials.read(store.file, ...data, reference);
    });
    fault.mock.restore();
    assert.equal(control.reason, "fault");
    assert.equal(control.snapshot(), null);
    assert.equal(result.text, "secret document");
    assert.equal((await new LocalStore(store.file).load()).sequence, stage);
  }
});

test("a grouped no-op and conflict wait for persistence without claiming a save", async t => {
  const store = await fixture(t);
  const control = observe(t);
  const durable = t.mock.method(store, "waitForCommit");
  const options = { batch: true, tables: ["note"] };
  await Promise.all([
    request("PUT", page, () => store.write(s => { s.note = { n: 1 }; }, options)),
    request("POST", "/api/schedule/manage", () =>
      store.write(s => s.note.n, { ...options, skipSave: value => value === 1 })),
    request("POST", "/api/schedule/import", async res => {
      await assert.rejects(store.write(() => { throw Error("conflict"); }, options), /conflict/);
      res.statusCode = 409;
    }),
    request("PUT", page, () => store.write(s => ++s.note.n, options))
  ]);
  assert.equal(await store.read(s => s.note.n), 2);
  assert.equal(durable.mock.callCount(), 2);
  assert.equal(measured(control, "note.save", "save"), 2);
  assert.equal(measured(control, "schedule.manage", "queue"), 1);
  assert.equal(measured(control, "schedule.manage", "save"), 0);
  // Failed HTTP requests only contribute a failure counter, no latency samples.
  assert.equal(count(control, "schedule.import", "failed"), 1);
});
