const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { StudyBridgeDatabase } = require("../lib/database");
const { createAiUsage } = require("../lib/ai-usage");

test("HTTP allowance is private, meters both chat transports, blocks exhausted accounts and retains spending on upgrade/restart", { timeout: 30000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sb-usage-http-"));
  const file = path.join(directory, "db.json");
  let child, base;
  async function stop() { if (child && child.exitCode === null) { const exit = once(child, "exit"); child.kill(); await exit; } }
  t.after(async () => { await stop(); await fs.rm(directory, { recursive: true, force: true }); });
  async function start() {
    child = spawn(process.execPath, ["--require", "./tests/fixtures/echo-ai.js", "server.js"], { cwd: path.resolve(__dirname, ".."), env: {
      ...process.env, PORT: "0", NODE_ENV: "test", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: file, LOCAL_DB_BACKUP_DISABLED: "true",
      REQUIRE_EMAIL_VERIFICATION: "false", ADMIN_EMAILS: "owner@example.test", OPENAI_API_KEY: "test-fixture", OPENAI_WEB_SEARCH: "false", SESSION_SECRET: "usage-test-session"
    }, stdio: ["ignore", "pipe", "pipe"] });
    base = await new Promise((resolve, reject) => {
      let output = "", errors = "";
      const timer = setTimeout(() => reject(new Error(errors || "Server timed out")), 10000);
      child.stderr.on("data", (chunk) => errors += chunk);
      child.once("exit", () => { clearTimeout(timer); reject(new Error(errors)); });
      child.stdout.on("data", (chunk) => { output += chunk; const match = output.match(/http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); } });
    });
  }
  await start();
  const req = (route, cookie, body, headers = {}) => fetch(base + route, { method: body ? "POST" : "GET", headers: { cookie: cookie || "", "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const register = async (name, inviteCode = "") => {
    const response = await req("/api/auth/register", "", { name, email: `${name}@example.test`, password: "UsageTest2026!", passwordConfirm: "UsageTest2026!", inviteCode });
    assert.equal(response.status, 201);
    return { cookie: response.headers.get("set-cookie").split(";")[0], user: (await response.json()).user };
  };
  const alice = await register("alice"), bob = await register("bob");
  assert.equal((await req("/api/me/ai-usage")).status, 401);
  const initial = await req("/api/me/ai-usage", alice.cookie);
  assert.match(initial.headers.get("cache-control"), /private.*no-store/);
  assert.equal((await initial.json()).usage.canUpgrade, false);
  const course = (await (await req("/api/courses", alice.cookie, { name: "Calculus" })).json()).course;
  const chat = `/api/courses/${course.id}/chat`;
  const first = await req(chat, alice.cookie, { message: "Explain derivatives", mode: "guided" });
  assert.equal(first.status, 201);
  const streaming = await req(chat, alice.cookie, { message: "Explain a second example", mode: "guided", stream: true }, { accept: "text/event-stream" });
  assert.match(await streaming.text(), /event: done/);
  const usage = (await (await req("/api/me/ai-usage", alice.cookie)).json()).usage;
  assert.ok(usage.usedUsd > 0); assert.equal(usage.pendingUsd, 0); assert.equal(usage.estimatedUsd, 0);
  // Stop the test server before editing its private fixture database.
  await stop();
  const db = new StudyBridgeDatabase(); db.local.file = file; db.dynamo = null;
  const service = createAiUsage({ db });
  const interrupted = await service.runOperation(alice.user.id, "interrupted-image", () => service.reserve(alice.user.id, 100000));
  await service.settle(interrupted, 80000);
  await db.saveCreativeJob({ id: "interrupted-image", userId: alice.user.id, kind: "image", allowanceVersion: 1,
    status: "checking", files: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  await start();
  for (let i = 0; i < 2; i++) {
    const recovered = (await (await req("/api/me/ai-usage", alice.cookie)).json()).usage;
    assert.equal(recovered.usedUsd, usage.usedUsd, "refresh refunds only the interrupted job, once");
    assert.equal(recovered.pendingUsd, 0);
  }
  const jobs = (await (await req("/api/creative", alice.cookie)).json()).jobs;
  assert.equal(jobs.find(job => job.id === "interrupted-image").allowanceRefund.status, "refunded");
  assert.equal((await (await req("/api/me/ai-usage", bob.cookie)).json()).usage.usedUsd, 0);
  await stop(); db.local.state = null;
  const ticket = await service.reserve(alice.user.id, Math.round((await service.status(alice.user.id)).remainingUsd * 1e6));
  await service.settle(ticket, ticket.amount);
  await start();
  const blocked = await req(chat, alice.cookie, { message: "Explain limits", mode: "guided" });
  assert.equal(blocked.status, 429); assert.match((await blocked.json()).error, /暂时无法开始新的 AI 请求/);
  const blockedStream = await req(chat, alice.cookie, { message: "Explain limits", mode: "guided", stream: true }, { accept: "text/event-stream" });
  assert.match(await blockedStream.text(), /暂时无法开始新的 AI 请求/);
  assert.equal((await (await req("/api/me/ai-usage", bob.cookie)).json()).usage.usedUsd, 0);
  await stop(); await db.setUserMembership(alice.user.id, "plus", "owner", "standard", ["owner@example.test"]); await start();
  const upgraded = (await (await req("/api/me/ai-usage", alice.cookie)).json()).usage;
  assert.equal(upgraded.limitUsd, 2); assert.equal(upgraded.usedUsd, 0.5); assert.equal(upgraded.remainingUsd, 1.5);
  assert.equal(upgraded.resetsAt, usage.resetsAt);
  assert.equal((await req(chat, alice.cookie, { message: "Explain limits", mode: "guided" })).status, 201);

  const owner = await register("owner");
  const issued = await req("/api/admin/invites", owner.cookie, { role: "co-admin" });
  const coAdmin = await register("coadmin", (await issued.json()).invite.code);
  for (const { user, cookie } of [owner, coAdmin]) {
    const identity = user.role;
    assert.equal(identity, user.id === owner.user.id ? "admin" : "co-admin");
    assert.equal(user.membershipTier, identity);
    const usage = (await (await req("/api/me/ai-usage", cookie)).json()).usage;
    assert.equal(usage.tier, identity);
    assert.equal(usage.unlimited, true);
    const storage = (await (await req("/api/me/storage", cookie)).json()).storage;
    assert.equal(storage.tier, identity);
    assert.equal(storage.unlimited, true);
    assert.equal(storage.limitBytes, null);
    assert.equal(storage.remainingBytes, null);
    const membership = (await (await req("/api/me/membership", cookie)).json()).membership;
    assert.equal(membership.tier, identity);
    const redeem = await req("/api/me/membership/redeem", cookie, { userId: user.id, inviteCode: "unused" }, { "x-csrf-token": membership.csrfToken });
    assert.equal((await redeem.json()).redeemed, false);
    for (const path of ["checkout", "pass-checkout", "alipay/checkout"]) {
      assert.equal((await req("/api/billing/" + path, cookie, { userId: user.id })).status, 403);
    }
  }
  const delegatedCourse = (await (await req("/api/courses", coAdmin.cookie, { name: "Delegated" })).json()).course;
  await stop();
  db.local.state = null;
  for (const { user } of [owner, coAdmin]) {
    const beyondPlus = await service.reserve(user.id, 3000000);
    await service.settle(beyondPlus, beyondPlus.amount);
    assert.equal((await service.status(user.id)).usedUsd, 3);
  }
  await start();

  const cap = async () => (await (await req("/api/me/ai-usage", coAdmin.cookie)).json()).usage;
  const before = await cap();
  assert.equal(before.unlimited, true);
  assert.equal(before.limitUsd, null);
  assert.equal(before.remainingUsd, null);
  assert.equal(before.canUpgrade, false);
  const delegatedChat = `/api/courses/${delegatedCourse.id}/chat`;
  assert.equal((await req(delegatedChat, coAdmin.cookie, { message: "Explain derivatives", mode: "guided" })).status, 201);
  const delegatedStream = await req(delegatedChat, coAdmin.cookie, { message: "Explain derivatives again", mode: "guided", stream: true }, { accept: "text/event-stream" });
  assert.match(await delegatedStream.text(), /event: done/);
  const after = await cap();
  assert.ok(after.usedUsd > before.usedUsd);
  assert.equal(after.pendingUsd, 0);
  const report = await (await req(`/api/admin/users/${coAdmin.user.id}/usage`, owner.cookie)).json();
  assert.ok(report.aiCosts.calculatedUsd > 0);
  assert.equal(report.user.membershipTier, "co-admin");
  await stop();
  db.local.state = null;
  await db.setUserAccess(coAdmin.user.id, "plus", owner.user.id, "co-admin", [owner.user.email]);
  await start();
  const demoted = await cap();
  assert.equal(demoted.tier, "plus");
  assert.equal(demoted.unlimited, false);
  assert.equal(demoted.usedUsd, after.usedUsd);
  assert.equal(demoted.remainingUsd, 0);
  assert.equal((await req(delegatedChat, coAdmin.cookie, { message: "Explain integrals", mode: "guided" })).status, 429);
  assert.equal((await (await req("/api/me/ai-usage", bob.cookie)).json()).usage.unlimited, false);
});
