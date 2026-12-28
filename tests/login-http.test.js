const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { test } = require("node:test");
const { hashPassword } = require("../lib/security");

test("HTTP sign-in failure protection preserves valid sessions and independent users", { timeout: 30000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-login-http-"));
  const file = path.join(directory, "db.json"), password = "Existing-Password-2026!";
  const passwordHash = await hashPassword(password), users = {}, emailIndex = {};
  for (const id of ["owner", "other", "burst", "reset", "database", "hash", "session", "google"]) {
    const email = `${id}@example.test`;
    users[id] = { id, email, name: id, passwordHash: id === "google" ? "" : passwordHash, role: "student", profile: { sbId: id } };
    emailIndex[email] = id;
  }
  for (const size of [129, 1024]) {
    const id = "past" + size, email = id + "@example.test";
    users[id] = { id, email, name: id, role: "student", profile: { sbId: id }, passwordHash: await hashPassword("X".repeat(size)) };
    emailIndex[email] = id;
  }
  users.legacy = { id: "legacy", email: "legacy@example.test", name: "Legacy", passwordHash, role: "student", profile: { school: "Kept school" } };
  emailIndex[users.legacy.email] = "legacy";
  await fs.writeFile(file, JSON.stringify({ users, emailIndex, sessions: {}, courses: {}, documents: {}, messages: {} }));
  const child = spawn(process.execPath, ["--require", "./tests/fixtures/login-failures.js", "server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: file,
      LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: "isolated-login-rate-limit-test", OPENAI_API_KEY: "",
      APP_BASE_URL: "http://localhost", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(async () => {
    if (child.exitCode === null) { const done = once(child, "exit"); child.kill(); await done; }
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Login test server startup timed out")), 10000);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Login test server exited ${code}`)); });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
    });
    child.stderr.on("data", () => {});
  });
  const login = (email, value = password, address = "192.0.2.1", headers = {}) => fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json", "x-real-ip": address, ...headers },
    body: JSON.stringify({ email, password: value })
  });
  const initial = await login("owner@example.test"); assert.equal(initial.status, 200);
  const cookie = initial.headers.getSetCookie().find((value) => value.startsWith("sb_session="))?.split(";")[0];
  assert.ok(cookie);

  await t.test("SB ID uses the existing password and matches case exactly", async () => {
    const withId = identifier => fetch(base + "/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier, password })
    });
    const reply = await withId(" other ");
    assert.equal(reply.status, 200);
    assert.equal((await reply.json()).user.id, "other");
    assert.equal((await withId("OTHER")).status, 401);
    assert.equal((await withId("google")).status, 401);
  });

  await t.test("an older account receives a persistent SB ID and can sign in with its replacement", async () => {
    const first = await login("legacy@example.test");
    assert.equal(first.status, 200);
    const { user } = await first.json();
    const legacyCookie = first.headers.getSetCookie().find((value) => value.startsWith("sb_session=")).split(";")[0];
    const defaultId = user.profile.sbId;
    assert.match(defaultId, /^[A-Za-z0-9]{8}$/);
    assert.equal(user.profile.school, "Kept school");
    assert.equal((await (await fetch(`${base}/api/me`, { headers: { cookie: legacyCookie } })).json()).user.profile.sbId, defaultId);
    const updated = await fetch(`${base}/api/me/profile`, { method: "PUT", headers: { cookie: legacyCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: user.name, school: user.profile.school, sbId: "Custom01" }) });
    assert.equal(updated.status, 200);
    assert.equal((await login(defaultId)).status, 401);
    const signedIn = await login("Custom01");
    assert.equal(signedIn.status, 200);
    assert.equal((await signedIn.json()).user.id, user.id);
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).users.legacy.profile.sbId, "Custom01");
  });

  await t.test("old passwords over 128 still work in full for email, SB ID and password changes", async () => {
    for (const size of [129, 1024]) {
      const id = "past" + size, email = users[id].email, currentPassword = "X".repeat(size);
      assert.equal((await login(email, currentPassword)).status, 200);
      assert.equal((await login(id, currentPassword.slice(0, 128))).status, 401);
      const response = await login(id, currentPassword);
      assert.equal(response.status, 200);
      const cookie = response.headers.getSetCookie().find(v => v.startsWith("sb_session=")).split(";")[0];
      const { security } = await (await fetch(base + "/api/me/security", { headers: { cookie } })).json();
      const password = "Changed!";
      const saved = await fetch(base + "/api/me/password", {
        method: "POST", headers: { cookie, "content-type": "application/json", "x-csrf-token": security.csrfToken },
        body: JSON.stringify({ userId: id, currentPassword, password, passwordConfirm: password })
      });
      assert.equal(saved.status, 200);
      assert.equal((await login(email, currentPassword)).status, 401);
      assert.equal((await login(email, password)).status, 200);
    }
  });

  await t.test("ten wrong credentials throttle only that pair, with no cookie or cacheable response", async () => {
    for (let i = 0; i < 10; i++) assert.equal((await login("OWNER@example.test ", "wrong")).status, 401);
    assert.equal((await login("owner")).status, 429);
    const blocked = await login("owner@example.test");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0 && Number(blocked.headers.get("retry-after")) <= 900);
    assert.equal(blocked.headers.get("set-cookie"), null);
    assert.equal(blocked.headers.get("cache-control"), "private, no-store");
    assert.equal((await login("owner@example.test", password, "::ffff:192.0.2.1", { "x-forwarded-for": "198.51.100.1" })).status, 429);
    assert.equal((await login("other@example.test")).status, 200);
    assert.equal((await login("owner@example.test", password, "192.0.2.2")).status, 200);
    assert.equal((await login("owner@example.test")).status, 429);
    assert.equal((await fetch(`${base}/api/me`, { headers: { cookie } })).status, 200);
  });

  await t.test("parallel guesses cannot bypass the limit and unrelated API work stays available", async () => {
    const replies = await Promise.all(Array.from({ length: 16 }, () => login("burst@example.test", "wrong")));
    assert.equal(replies.filter((reply) => reply.status === 401).length, 10);
    assert.equal(replies.filter((reply) => reply.status === 429).length, 6);
    assert.equal((await login("burst@example.test")).status, 429);
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  });

  await t.test("a successful login clears earlier failures for the same pair", async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 9; i++) assert.equal((await login("reset@example.test", "wrong")).status, 401);
      assert.equal((await login("reset@example.test")).status, 200);
    }
  });

  await t.test("unknown and passwordless accounts have the same error and limit policy", async () => {
    for (const email of ["missing@example.test", "google@example.test"]) {
      for (let i = 0; i < 10; i++) {
        const reply = await login(email, { malformed: true });
        assert.equal(reply.status, 401); assert.equal((await reply.json()).error, "邮箱、SB ID 或密码不正确。");
      }
      assert.equal((await login(email)).status, 429);
    }
  });

  await t.test("database, hashing and session outages release attempts without locking out good credentials", async () => {
    for (const id of ["database", "hash", "session"]) {
      for (let i = 0; i < 12; i++) assert.equal((await login(`${id}@example.test`, id === "hash" ? "simulate-hash-overload" : password)).status, 503);
      assert.equal((await login(`${id}@example.test`)).status, 200);
    }
  });

  await t.test("oversized and malformed login payloads fail without consuming a password attempt", async () => {
    assert.equal((await login("other@example.test", "x".repeat(17000))).status, 413);
    const malformed = await fetch(`${base}/api/auth/login`, { method: "POST", body: "null", headers: { "content-type": "application/json" } });
    assert.equal(malformed.status, 400);
    assert.equal((await login({ toString: null })).status, 401);
    assert.equal((await login("other@example.test")).status, 200);
  });
});
