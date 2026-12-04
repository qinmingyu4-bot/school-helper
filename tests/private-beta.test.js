const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { randomBytes } = require("node:crypto");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");

test("private beta protects the complete site and revokes existing access across restarts", { timeout: 30000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-beta-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const origin = "http://127.0.0.1:" + socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const config = path.join(dir, "settings");
  const owner = "beta-owner@example.test";
  const tester = "student@example.test";
  const roleKey = randomBytes(32).toString("hex");
  const main = spawn(process.execPath, [path.resolve(__dirname, "../server.js")], {
    env: { PATH: process.env.PATH, PORT: "0", NODE_ENV: "test", ADMIN_EMAILS: owner,
      LOCAL_DB_FILE: path.join(dir, "main.json"), SESSION_SECRET: "main-test-secret", STUDYBRIDGE_DB: "local",
      REQUIRE_EMAIL_VERIFICATION: "false", BETA_ROLE_KEY: roleKey }, stdio: ["ignore", "pipe", "pipe"]
  });
  const mainExited = once(main, "exit");
  t.after(async () => { main.kill(); await mainExited; });
  const [started] = await once(main.stdout, "data");
  const mainOrigin = "http://127.0.0.1:" + String(started).match(/localhost:(\d+)/)[1];
  const mainApi = (route, body, cookie = "", method = "POST", token = "") => fetch(mainOrigin + route, {
    method, headers: { cookie, "content-type": "application/json", "x-csrf-token": token },
    body: body ? JSON.stringify(body) : undefined
  });
  const registerMain = async email => {
    const response = await mainApi("/api/auth/register", { email, name: "Test user", password: "BetaTest123!", passwordConfirm: "BetaTest123!" });
    assert.equal(response.status, 201);
    return { id: (await response.json()).user.id, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  const creator = await registerMain(owner), student = await registerMain(tester);
  const overview = await (await mainApi("/api/admin/overview", null, creator.cookie, "GET")).json();
  const change = (accessLevel, expectedLevel, target = student, actor = creator) => mainApi(
    `/api/admin/users/${target.id}/membership`, { actorId: actor.id, accessLevel, expectedLevel }, actor.cookie, "PATCH", overview.membershipCsrfToken);
  assert.equal((await mainApi("/api/internal/beta-role", { email: owner })).status, 403);
  assert.equal((await change("co-admin", "standard", creator)).status, 403);
  assert.equal((await change("admin", "standard")).status, 400);
  await fs.writeFile(config, `APP_BASE_URL=${origin}\nBETA_DATA_DIR="${dir}"\nBETA_OWNER_EMAIL=${owner}\nBETA_ROLE_ORIGIN=${mainOrigin}\nBETA_ROLE_KEY=${roleKey}\n`);
  const start = async () => {
    const child = spawn(process.execPath, [path.resolve(__dirname, "../scripts/start-private-beta.js")],
      { env: { ...process.env, BETA_CONFIG_FILE: config, LOCAL_DB_FILE: path.join(dir, "production.json") }, stdio: ["ignore", "pipe", "pipe"] });
    const exited = once(child, "exit");
    const stop = async () => { child.kill(); await exited; };
    t.after(stop);
    await Promise.race([once(child.stdout, "data"), exited.then(() => { throw new Error("Beta server exited before startup"); })]);
    return stop;
  };
  const stop = await start();
  const get = (route, cookie = "", headers = {}) => fetch(origin + route, { headers: { cookie, ...headers }, redirect: "manual" });
  const post = (route, fields, cookie = "", from = origin) => fetch(origin + "/beta/" + route, {
    method: "POST", body: new URLSearchParams(fields), headers: { cookie, origin: from }, redirect: "manual"
  });
  const readCode = async () => (await fs.readFile(path.join(dir, "latest-email.txt"), "utf8")).match(/\b\d{6}\b/)[0];
  const enter = async (email) => {
    assert.equal((await post("code", { email })).status, 200);
    const code = await readCode();
    const verified = await post("enter", { email, code });
    assert.equal(verified.status, 303);
    assert.equal((await post("enter", { email, code })).status, 403);
    return verified.headers.get("set-cookie").split(";")[0];
  };
  for (const route of ["/", "/app", "/sample-course", "/app.js", "/push-worker.js", "/api/health"]) {
    assert.equal((await get(route)).status, 403);
  }
  assert.equal((await get("/app", "", { accept: "text/html" })).headers.get("location"), "/beta");
  const entry = await get("/beta");
  assert.equal(entry.status, 200);
  // Browsers need the same-origin referrer policy for Origin on a form POST.
  assert.equal(entry.headers.get("referrer-policy"), "same-origin");
  assert.equal((await post("code", { email: tester })).status, 200);
  await assert.rejects(readCode, { code: "ENOENT" });
  const admin = await enter(owner);
  assert.equal((await get("/api/health", admin)).status, 200);
  assert.equal((await post("grant", { email: tester }, admin)).status, 403);
  assert.equal((await change("plus", "standard")).status, 200);
  const lastMail = await fs.readFile(path.join(dir, "latest-email.txt"), "utf8");
  await post("code", { email: tester });
  assert.equal(await fs.readFile(path.join(dir, "latest-email.txt"), "utf8"), lastMail);
  assert.equal((await change("co-admin", "standard")).status, 409);
  const promoted = await change("co-admin", "plus");
  assert.equal(promoted.status, 200);
  assert.equal((await promoted.json()).user.role, "co-admin");
  assert.equal((await change("plus", "co-admin", student, student)).status, 403);
  const cookie = await enter(tester);
  assert.equal((await get("/api/health", cookie)).status, 200);
  assert.equal((await get("/app", cookie)).headers.get("location"), "/login");
  assert.equal((await get("/sample-course", cookie)).status, 200);
  assert.match((await get("/app.js", cookie)).headers.get("cache-control"), /no-store/);
  const api = (route, fields, cookies) => fetch(origin + route, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookies }, body: JSON.stringify(fields)
  });
  assert.equal((await api("/api/auth/login", { email: owner, password: "BetaTest123!" }, cookie)).status, 403);
  assert.equal((await api("/api/auth/send-verification", { email: tester }, cookie)).status, 200);
  const registration = await api("/api/auth/register", {
    name: "Tester", email: tester, password: "BetaTest123!", passwordConfirm: "BetaTest123!", emailCode: await readCode()
  }, cookie);
  assert.equal(registration.status, 201);
  const appSession = registration.headers.get("set-cookie").split(";")[0];
  assert.match(appSession, /^sb_beta_session=/);
  const signedIn = cookie + "; " + appSession;
  assert.equal((await get("/app", signedIn)).status, 200);
  assert.equal((await api("/api/courses", { name: "Beta course" }, signedIn)).status, 201);
  await stop();
  await start();
  assert.equal((await get("/api/health", cookie)).status, 200);
  assert.equal((await get("/api/courses", signedIn)).status, 200);
  assert.equal((await change("plus", "co-admin")).status, 200);
  assert.equal((await get("/api/courses", signedIn)).status, 403);
  assert.equal((await get("/api/health", cookie)).status, 403);
  assert.equal((await change("standard", "plus")).status, 200);
  assert.equal((await change("co-admin", "standard")).status, 200);
  assert.equal((await get("/api/health", cookie)).status, 403);
  const fresh = await enter(tester);
  assert.equal((await get("/api/health", fresh)).status, 200);
  const demoted = await change("standard", "co-admin");
  assert.equal((await demoted.json()).user.membershipTier, "standard");
  assert.equal((await get("/api/health", fresh)).status, 403);
  await assert.rejects(fs.access(path.join(dir, "production.json")), { code: "ENOENT" });
});
