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
  const tester = "google-owner@example.test";
  const roleKey = randomBytes(32).toString("hex");
  const queueRoute = "/api/admin/release-queue";
  const internalReview = "/api/internal/beta-release-review";
  const legacyReleaseReview = path.join(dir, "legacy-release-review");
  const betaCatalog = path.join(dir, "beta-updates.json");
  const common = require("../releases/beta-updates.json")[0];
  const candidates = ["new-mark", "legacy-mark", "cleared-mark"].map(id => ({ ...common, id }));
  await fs.writeFile(betaCatalog, JSON.stringify(candidates));
  const main = spawn(process.execPath, ["--require", path.resolve(__dirname, "fixtures/google-login-transport.js"), path.resolve(__dirname, "../server.js")], {
    env: { PATH: process.env.PATH, PORT: "0", NODE_ENV: "test", ADMIN_EMAILS: owner,
      LOCAL_DB_FILE: path.join(dir, "main.json"), SESSION_SECRET: "main-test-secret", STUDYBRIDGE_DB: "local",
      BETA_RELEASE_CATALOG_FILE: betaCatalog,
      REQUIRE_EMAIL_VERIFICATION: "false", BETA_ROLE_KEY: roleKey, BETA_PREVIEW_ORIGIN: origin, GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test" }, stdio: ["ignore", "pipe", "pipe"]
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
  await fs.writeFile(config, `APP_BASE_URL=${origin}\nBETA_DATA_DIR="${dir}"\nBETA_OWNER_EMAIL=${owner}\nBETA_ROLE_ORIGIN=${mainOrigin}\nBETA_ROLE_KEY=${roleKey}\nGOOGLE_CLIENT_ID=test-client\nGOOGLE_CLIENT_SECRET=test-secret\nOPENAI_API_KEY=test-only\nOPENAI_WEB_SEARCH=false\n`);
  const start = async () => {
    const child = spawn(process.execPath, ["--require", path.resolve(__dirname, "fixtures/beta-providers.js"), path.resolve(__dirname, "../scripts/start-private-beta.js")],
      // The test authority is loopback. Don't initialize Node's proxy agent
      // from the parent shell before the isolated beta launcher loads config.
      { env: { ...process.env, NODE_USE_ENV_PROXY: "0", NODE_ENV: "test", BETA_CONFIG_FILE: config,
        BETA_LEGACY_RELEASE_REVIEW_FILE: legacyReleaseReview, LOCAL_DB_FILE: path.join(dir, "production.json") }, stdio: ["ignore", "pipe", "pipe"] });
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
  const mainGet = (route, cookie = "") => fetch(new URL(route, mainOrigin), { headers: { cookie }, redirect: "manual" });
  async function begin(mainCookie, route = "/beta") {
    const start = await get(route);
    assert.equal(start.status, 303);
    assert.equal(start.headers.get("referrer-policy"), "no-referrer");
    const mainUrl = new URL(start.headers.get("location"));
    assert.equal(mainUrl.origin, mainOrigin);
    const browser = start.headers.getSetCookie()[0].split(";")[0];
    const auth = await mainGet(mainUrl, mainCookie);
    return { browser, auth };
  }
  async function finish({ auth, browser }) {
    const callback = new URL(auth.headers.get("location"));
    assert.equal(callback.origin, origin);
    const result = await get(callback.pathname + callback.search, browser);
    assert.equal(result.headers.get("location"), "/app");
    const cookies = result.headers.getSetCookie().slice(0, 2).map(line => line.split(";")[0]).join("; ");
    assert.equal((await get("/app", cookies)).status, 200);
    assert.equal((await get(callback.pathname + callback.search, browser)).status, 403);
    return cookies;
  }
  const entry = await mainGet("/testing_server");
  assert.equal(entry.headers.get("location"), origin + "/beta");
  assert.equal((await begin("")).auth.headers.get("location"), "/login?continue=testing_server");
  assert.equal((await begin(student.cookie)).auth.status, 403);
  const adminSso = await finish(await begin(creator.cookie, "/login"));
  const adminProfile = (await (await get("/api/me", adminSso)).json()).user;
  assert.equal(adminProfile.role, "admin");
  assert.equal(adminProfile.membershipTier, "admin");
  assert.equal((await (await get("/api/me/ai-usage", adminSso)).json()).usage.unlimited, true);
  assert.equal((await (await get("/api/me/storage", adminSso)).json()).storage.unlimited, true);
  assert.equal(adminProfile.email, owner);
  const listCourses = async cookie => (await (await get("/api/courses", cookie)).json()).courses;
  const [adminCourses, again] = await Promise.all([listCourses(adminSso), listCourses(adminSso)]);
  assert.equal(adminCourses.length, 2);
  assert.deepEqual(again, adminCourses);
  assert.deepEqual((await (await mainApi("/api/courses", null, creator.cookie, "GET")).json()).courses, []);
  const filesIn = async (courseId, session, conversation = "default") => {
    const response = await get(`/api/courses/${courseId}/file-library?conversationId=${conversation}`, session);
    assert.equal(response.status, 200);
    return (await response.json()).files;
  };
  for (const course of adminCourses) {
    const docs = (await (await get(`/api/courses/${course.id}/documents`, adminSso)).json()).documents;
    assert.equal(docs.length, 3);
    assert.ok(docs.every(doc => doc.text.length > 80));
    const files = await filesIn(course.id, adminSso);
    assert.deepEqual(files.map(file => file.name), docs.map(doc => doc.title));
    assert.deepEqual(files.map(file => file.number), [1, 2, 3]);
  }
  const logout = await fetch(origin + "/api/auth/logout", { method: "POST", headers: { cookie: adminSso } });
  assert.equal((await logout.json()).betaSignedOut, true);
  assert.equal(logout.headers.getSetCookie().filter(value => value.includes("Max-Age=0")).length, 2);
  assert.equal((await get("/api/me", adminSso)).status, 401);
  const signedOut = await get("/beta/signed-out");
  assert.equal(signedOut.status, 200);
  assert.match(await signedOut.text(), /href="\/beta"/);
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
  const registered = (await registration.json()).user;
  assert.equal(registered.role, "co-admin");
  assert.equal(registered.membershipTier, "co-admin");
  const appSession = registration.headers.get("set-cookie").split(";")[0];
  assert.match(appSession, /^sb_beta_session=/);
  const signedIn = cookie + "; " + appSession;
  assert.equal((await get("/app", signedIn)).status, 200);
  assert.equal((await api("/api/courses", { name: "Beta course" }, signedIn)).status, 201);
  await listCourses(signedIn);
  const readQueue = async (base, session) => {
    const response = await fetch(base + queueRoute, { headers: { cookie: session } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.json();
  };
  const saveDecision = (base, session, report, id, decision, token = report.csrfToken) => fetch(base + queueRoute, {
    method: "PUT",
    headers: { cookie: session, "content-type": "application/json", "x-csrf-token": token, origin: base },
    body: JSON.stringify({ id, revision: report.pending.find(row => row.id === id).revision, ...decision })
  });
  const saveMark = (base, session, report, id, accepted, token) =>
    saveDecision(base, session, report, id, { accepted }, token);
  const reviewerQueue = await readQueue(origin, signedIn);
  const developerQueue = await readQueue(mainOrigin, creator.cookie);
  assert.equal(reviewerQueue.pending.length, 3);
  assert.notEqual(reviewerQueue.csrfToken, developerQueue.csrfToken);
  const marked = (report, id) => report.pending.find(row => row.id === id).accepted;
  assert.equal((await saveMark(origin, signedIn, reviewerQueue, "new-mark", true, developerQueue.csrfToken)).status, 403);
  assert.equal((await saveMark(origin, signedIn, reviewerQueue, "new-mark", true)).status, 200);
  assert.equal(marked(await readQueue(mainOrigin, creator.cookie), "new-mark"), true);
  const isHidden = (report, id) => report.pending.find(row => row.id === id).hidden;
  const hide = { hidden: true };
  assert.equal(isHidden(reviewerQueue, "new-mark"), false);
  assert.equal((await saveDecision(origin, signedIn, reviewerQueue, "new-mark", hide, developerQueue.csrfToken)).status, 403);
  assert.equal((await saveDecision(mainOrigin, creator.cookie, developerQueue, "new-mark", { hidden: true, accepted: false })).status, 400);
  await fs.writeFile(legacyReleaseReview, "");
  assert.equal((await saveDecision(origin, signedIn, reviewerQueue, "new-mark", hide)).status, 200);
  const betaHidden = await readQueue(origin, signedIn);
  assert.equal(isHidden(betaHidden, "new-mark"), true);
  assert.equal(marked(betaHidden, "new-mark"), true);
  assert.equal(isHidden(await readQueue(mainOrigin, creator.cookie), "new-mark"), false);
  assert.equal((await saveDecision(origin, signedIn, betaHidden, "new-mark", { hidden: false })).status, 200);
  assert.equal(isHidden(await readQueue(origin, signedIn), "new-mark"), false);
  assert.equal((await saveDecision(origin, signedIn, betaHidden, "new-mark", hide)).status, 200);
  await fs.unlink(legacyReleaseReview);
  assert.equal(isHidden(await readQueue(origin, signedIn), "new-mark"), true);
  const afterHide = await readQueue(mainOrigin, creator.cookie);
  assert.equal(isHidden(afterHide, "new-mark"), true);
  assert.equal(marked(afterHide, "new-mark"), true);
  assert.equal((await saveMark(mainOrigin, creator.cookie, developerQueue, "new-mark", false)).status, 200);
  assert.equal(marked(await readQueue(origin, signedIn), "new-mark"), false);
  assert.equal((await saveMark(mainOrigin, creator.cookie, developerQueue, "cleared-mark", false)).status, 200);
  const callInternalReview = (grant, key) => fetch(mainOrigin + internalReview, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ email: tester, grant, mark: { ...developerQueue.pending[0], accepted: true } })
  });
  assert.equal((await mainApi(internalReview, { email: tester }, creator.cookie)).status, 403);
  assert.equal((await callInternalReview("invalid-grant", roleKey)).status, 403);
  await fs.writeFile(betaCatalog, JSON.stringify(candidates.map(row =>
    row.id === "new-mark" ? { ...row, detail: ["新版本", "New revision"] } : row)));
  assert.equal((await saveMark(origin, signedIn, reviewerQueue, "new-mark", true)).status, 409);
  assert.equal((await saveDecision(origin, signedIn, reviewerQueue, "new-mark", { hidden: false })).status, 409);
  assert.equal(isHidden(await readQueue(mainOrigin, creator.cookie), "new-mark"), true);
  await stop();
  // Simulate an account and an open app session created by the previous beta.
  const dbFile = path.join(dir, "beta.json");
  const legacy = JSON.parse(await fs.readFile(dbFile, "utf8"));
  legacy.releaseAcceptance = Object.fromEntries(developerQueue.pending.filter(row =>
    row.id === "legacy-mark" || row.id === "cleared-mark").map(row => [row.revision, true]));
  for (const course of Object.values(legacy.courses)) delete course.sampleDocumentIds;
  Object.assign(legacy.users[registered.id], { role: "student", membershipTier: "standard" });
  await fs.writeFile(dbFile, JSON.stringify(legacy));
  await start();
  const me = async cookies => (await (await get("/api/me", cookies)).json()).user;
  assert.equal((await me(signedIn)).role, "co-admin");
  const afterImport = await readQueue(origin, signedIn);
  assert.equal(isHidden(afterImport, "new-mark"), true);
  const updatedDeveloperQueue = await readQueue(mainOrigin, creator.cookie);
  assert.equal((await saveDecision(mainOrigin, creator.cookie, updatedDeveloperQueue, "new-mark", { hidden: false })).status, 200);
  assert.equal(isHidden(await readQueue(origin, signedIn), "new-mark"), false);
  assert.equal(marked(afterImport, "legacy-mark"), true);
  assert.equal(marked(afterImport, "cleared-mark"), false);
  assert.equal(marked(await readQueue(mainOrigin, creator.cookie), "legacy-mark"), true);
  assert.equal((await saveMark(origin, signedIn, afterImport, "legacy-mark", false)).status, 200);
  assert.equal(marked(await readQueue(origin, signedIn), "legacy-mark"), false);
  assert.equal(marked(await readQueue(mainOrigin, creator.cookie), "legacy-mark"), false);
  async function googleLogin(access, code) {
    const start = await get("/api/auth/google/start", access);
    const google = new URL(start.headers.get("location"));
    assert.equal(google.hostname, "accounts.google.com");
    const state = google.searchParams.get("state");
    const callback = await get("/api/auth/google/callback?" + new URLSearchParams({ code, state }),
      access + "; " + start.headers.getSetCookie()[0].split(";")[0]);
    assert.equal(new URL(callback.headers.get("location")).searchParams.get("googleAuth"), "ok");
    return access + "; " + callback.headers.getSetCookie().find(value => value.startsWith("sb_beta_session=")).split(";")[0];
  }
  const oauth = await mainGet("/api/auth/google/start?continue=testing_server");
  const state = new URL(oauth.headers.get("location")).searchParams.get("state");
  const loggedIn = await mainGet("/api/auth/google/callback?" + new URLSearchParams({ state, code: "good" }),
    oauth.headers.getSetCookie()[0].split(";")[0]);
  assert.equal(loggedIn.headers.get("location"), "/testing_server");
  const mainGoogleSession = loggedIn.headers.getSetCookie().find(line => line.startsWith("sb_session=")).split(";")[0];
  const existingSso = await finish(await begin(mainGoogleSession));
  assert.equal((await me(existingSso)).id, registered.id);
  assert.ok((await (await get("/api/courses", existingSso)).json()).courses.some(course => course.name === "Beta course"));
  const betaCourses = await listCourses(existingSso);
  const samples = betaCourses.filter(course => course.term === "内测示例 · Beta sample");
  assert.equal(samples.length, 2);
  assert.ok(samples.every(course => !adminCourses.some(other => other.id === course.id)));
  assert.equal((await get(`/api/courses/${adminCourses[0].id}/documents`, existingSso)).status, 404);
  for (const course of samples) {
    const current = await filesIn(course.id, existingSso);
    assert.equal(current.length, 3);
    const route = "/api/courses/" + course.id;
    const { conversation } = await (await api(route + "/conversations", { title: "Practice" }, existingSso)).json();
    assert.deepEqual(await filesIn(course.id, existingSso, conversation.id), current);
    const cited = await api(route + "/chat", { conversationId: conversation.id, fileNumbers: [2], message: "总结这份案例。" }, existingSso);
    assert.equal(cited.status, 201);
    assert.deepEqual((await cited.json()).messages[0].fileReferences, [{ number: 2, name: current[1].name }]);
    const docs = (await (await get(route + "/documents", existingSso)).json()).documents;
    const removedDoc = await fetch(origin + route + "/documents/" + docs[0].id, { method: "DELETE", headers: { cookie: existingSso } });
    assert.equal(removedDoc.status, 200);
    assert.deepEqual(await filesIn(course.id, existingSso), current.slice(1));
  }
  const removed = await fetch(origin + "/api/courses/" + samples[0].id, { method: "DELETE", headers: { cookie: existingSso } });
  assert.equal(removed.status, 200);
  assert.equal((await listCourses(existingSso)).length, betaCourses.length - 1);
  const existing = await googleLogin(cookie, "good");
  assert.equal((await me(existing)).id, registered.id);
  const newEmail = "new-google@example.test";
  const second = await registerMain(newEmail);
  assert.equal((await change("co-admin", "standard", second)).status, 200);
  const newSession = await googleLogin(await enter(newEmail), "new-account");
  const third = await registerMain("promoted@example.test");
  assert.equal((await change("co-admin", "standard", third)).status, 200);
  const firstVisit = await finish(await begin(third.cookie));
  for (const session of [existing, newSession, firstVisit]) {
    const user = await me(session);
    assert.equal(user.role, "co-admin");
    assert.equal(user.membershipTier, "co-admin");
    assert.equal((await (await get("/api/me/ai-usage", session)).json()).usage.unlimited, true);
    const inviteList = await (await get("/api/admin/invites", session)).json();
    const invite = await fetch(origin + "/api/admin/invites", { method: "POST", headers: {
      cookie: session, "content-type": "application/json", "x-csrf-token": inviteList.csrfToken
    }, body: JSON.stringify({ actorId: user.id, label: "Study group" }) });
    assert.equal(inviteList.mainGrantUrl, mainOrigin + "/app?page=admin");
    assert.equal(inviteList.quota, undefined);
    assert.equal(invite.status, 403);
    const upgrade = await fetch(origin + "/api/admin/plus-grants", { method: "POST", headers: {
      cookie: session, "content-type": "application/json", "x-csrf-token": inviteList.csrfToken
    }, body: JSON.stringify({ actorId: user.id, email: "student@example.test" }) });
    assert.equal(upgrade.status, 403);
    assert.deepEqual((await (await get("/api/admin/invites", session)).json()).invites, inviteList.invites);
    assert.equal((await get("/api/admin/overview", session)).status, 403);
    const course = (await (await api("/api/courses", { name: "AI practice" }, session)).json()).course;
    const response = await api(`/api/courses/${course.id}/chat`, { message: "What is supply?" }, session);
    const chat = await response.json();
    assert.equal(response.status, 201, JSON.stringify(chat));
    assert.match(chat.messages.at(-1).content, /Beta AI response/);
  }
  const outstanding = await begin(third.cookie);
  assert.equal((await change("plus", "co-admin", third)).status, 200);
  const callback = new URL(outstanding.auth.headers.get("location"));
  assert.equal((await get(callback.pathname + callback.search, outstanding.browser)).status, 403);
  assert.equal((await get("/api/admin/invites", firstVisit)).status, 403);
  assert.equal((await begin(third.cookie)).auth.status, 403);
  assert.equal((await change("standard", "co-admin", second)).status, 200);
  for (const route of ["/api/auth/google/start", "/api/me/ai-usage", "/api/admin/invites", "/app"]) {
    assert.equal((await get(route, newSession)).status, 403);
  }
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

test("beta startup checks roles without rewriting unchanged administrators' legacy tiers", async t => {
  const users = [
    { id: "a", email: "a@example.test", role: "admin", membershipTier: "pro" },
    { id: "b", email: "b@example.test", role: "co-admin", membershipTier: "plus" },
    { id: "c", email: "c@example.test", role: "co-admin", membershipTier: "plus" }
  ];
  const original = process.env.BETA_ROLE_ORIGIN;
  t.after(() => {
    if (original === undefined) delete process.env.BETA_ROLE_ORIGIN;
    else process.env.BETA_ROLE_ORIGIN = original;
  });
  process.env.BETA_ROLE_ORIGIN = "https://main.example.test";
  const checked = [], writes = [];
  t.mock.method(global, "fetch", async (url, options) => {
    const { email } = JSON.parse(options.body);
    const user = users.find(u => u.email === email);
    checked.push(user.id);
    return Response.json(user.id === "c" ? { role: "student", grant: null, membershipTier: "plus" }
      : { role: user.role, grant: "a".repeat(64), membershipTier: user.membershipTier });
  });
  const db = {
    listUsers: async () => users,
    findUserByEmail: async email => users.find(u => u.email === email),
    updateUser: async (id, patch) => writes.push({ id, ...patch })
  };
  const access = require("../lib/services/beta-access")({ db, privateBeta: true, hostedBeta: true });
  await access.refreshBetaAccounts();
  assert.deepEqual(checked, ["a", "b", "c"]);
  assert.deepEqual(writes, [{ id: "c", role: "student", membershipTier: "plus" }]);
  for (const { email, id, role } of users.slice(0, 2)) {
    await access.syncBetaAccount(email, await access.lookupBetaAccess(email));
    assert.deepEqual(writes.at(-1), { id, role, membershipTier: role });
  }
});
