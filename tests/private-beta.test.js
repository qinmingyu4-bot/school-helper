const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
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
  await fs.writeFile(config, `APP_BASE_URL=${origin}\nBETA_DATA_DIR="${dir}"\nBETA_OWNER_EMAIL=${owner}\n`);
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
  assert.equal((await get("/beta/access", admin)).status, 200);
  assert.equal((await post("grant", { email: tester }, admin, "https://elsewhere.example")).status, 403);
  assert.equal((await post("grant", { email: tester }, admin)).status, 303);
  const cookie = await enter(tester);
  assert.equal((await get("/beta/access", cookie)).status, 403);
  assert.equal((await post("grant", { email: "another@example.test" }, cookie)).status, 403);
  assert.equal((await get("/api/health", cookie)).status, 200);
  assert.equal((await get("/app", cookie)).headers.get("location"), "/login");
  assert.equal((await get("/sample-course", cookie)).status, 200);
  assert.match((await get("/app.js", cookie)).headers.get("cache-control"), /no-store/);
  const api = (route, fields, cookies) => fetch(origin + route, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookies }, body: JSON.stringify(fields)
  });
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
  assert.equal((await post("revoke", { email: tester }, admin)).status, 303);
  assert.equal((await get("/api/courses", signedIn)).status, 403);
  assert.equal((await get("/api/health", cookie)).status, 403);
  assert.equal((await post("grant", { email: tester }, admin)).status, 303);
  assert.equal((await get("/api/health", cookie)).status, 403);
  await assert.rejects(fs.access(path.join(dir, "production.json")), { code: "ENOENT" });
});
