"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { serve, withServer } = require("./browser/step03-browser.cjs");
const { hashToken, SESSION_COOKIE } = require("../lib/security");

const identities = [
  ["student", "student", "standard"], ["plus", "student", "plus"],
  ["pro", "student", "pro"], ["delegate", "co-admin", "standard"],
  ["creator", "admin", "standard"]
];

const directory = [
  { id: "sample", updatedAt: "2026-05-04", sampleDocumentIds: [] },
  { id: "archived", updatedAt: "2026-05-03", archivedAt: "2026-05-05" },
  { id: "z", name: "Schedule & Deadlines", updatedAt: "2026-05-02", archivedAt: null, term: "Spring" },
  { id: "a", name: "物理 / Physics", updatedAt: "2026-05-02", extra: { keep: true } },
  { id: "old", name: "Past", updatedAt: "2025-05-02", archivedAt: "" }
].map(course => ({ userId: "pro", ...course }));

async function start() {
  // Only copy the entry script into the disposable directory. No repository .env is loaded.
  const path = require("node:path");
  const fs = require("node:fs/promises");
  const root = path.resolve(__dirname, "..");
  const dir = path.dirname(process.env.LOCAL_DB_FILE);
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.PORT, "0");
  assert.equal(dir, process.env.HOME);
  await fs.copyFile(path.join(root, "server.js"), path.join(dir, "server.js"), require("node:fs").constants.COPYFILE_EXCL);
  for (const name of ["lib", "shared", "public", "node_modules"]) await fs.symlink(path.join(root, name), path.join(dir, name), "junction");
  process.chdir(dir);
  process.env.ADMIN_EMAILS = "creator@example.test";
  await serve({}, ({ users, emailIndex, sessions, courses }) => {
    for (const course of directory) courses[course.id] = course;
    for (const [id, role, membershipTier] of identities) {
      const email = id + "@example.test";
      // The creator is identified by the server allowlist, not a stored admin role.
      users[id] = { ...users.student, id, name: id, email, membershipTier, profile: { sbId: id.padEnd(8, "0") },
        role: role === "admin" ? "student" : role };
      emailIndex[email] = id;
    }
    sessions[hashToken("expired-test-session")] = { userId: "student", expiresAt: Date.now() - 60000 };
  });
}

async function replay(t, base, password) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const cookies = new Map([["expired", SESSION_COOKIE + "=expired-test-session"]]);
  async function call(as, path, status, body, csrf) {
    const headers = {};
    if (as) {
      assert.ok(cookies.has(as), "missing fixture session");
      headers.cookie = cookies.get(as);
    }
    if (csrf) headers["x-csrf-token"] = csrf;
    if (body) headers["content-type"] = "application/json";
    const response = await fetch(base + "/api/" + path, {
      redirect: "error", method: body ? "POST" : "GET", headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, status, String(as) + " " + path + " returned " + response.status);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const data = await response.json();
    if (path.startsWith("auth/login")) {
      const cookie = response.headers.getSetCookie().find(v => v.startsWith(SESSION_COOKIE + "="));
      assert.match(cookie, /HttpOnly/i);
      cookies.set(data.user.id, cookie.split(";")[0]);
    }
    return data;
  }

  await t.test("anonymous and expired sessions keep the expected error and do not create a course", async () => {
    for (const id of [null, "expired"]) {
      assert.deepEqual(await call(id, "admin/server-monitor", 401), { error: "Please log in first." });
      assert.deepEqual(await call(id, "courses?archived=true", 401), { error: "Please log in first." });
      assert.deepEqual(await call(id, "courses", 401, { name: "refused" }), { error: "Please log in first." });
      assert.deepEqual(await call(id, "me?view=workspace", 401), { error: "Please log in first." });
      assert.deepEqual(await call(id, "grade-planner", 401), { error: "登录已过期，请重新登录。" });
    }
  });
  for (const [id, role, storedTier] of identities) {
    const staff = role === "admin" || role === "co-admin";
    const tier = staff ? role : storedTier;
    await t.test("workspace and console compatibility for " + id, async () => {
      const login = await call(null, "auth/login?view=workspace", 200, { identifier: id + "@example.test", password });
      const me = await call(id, "me?view=workspace", 200);
      for (const { user } of [login, me]) {
        assert.deepEqual([user.id, user.role, user.membershipTier], [id, role, tier]);
        assert.equal(user.profile.sbId, id.padEnd(8, "0"));
        assert.equal(typeof user.preferences, "object");
        assert.equal("passwordHash" in user, false);
      }
      const { usage } = await call(id, "me/ai-usage", 200);
      assert.equal(usage.tier, tier);
      assert.equal(usage.usedUsd, 0);
      assert.equal(usage.pendingUsd, 0);
      assert.equal(usage.unlimited, staff);
      const { storage } = await call(id, "me/storage", 200);
      assert.equal(storage.tier, tier);
      assert.equal(storage.unlimited, staff);
      if (staff) {
        assert.equal(storage.limitBytes, null);
        assert.equal(usage.limitUsd, null);
      }
      assert.equal(typeof usage.canUpgrade, "boolean");
      const denied = { error: "Only the StudyBridge creator can open this area." };
      const monitor = await call(id, "admin/server-monitor?minutes=60", role === "admin" ? 200 : 403);
      if (role === "admin") {
        assert.equal(monitor.windowMinutes, 60);
        assert.deepEqual(Object.keys(monitor.metrics), ["cpu", "memory", "disk"]);
        assert.ok(monitor.points.length > 0);
      } else assert.deepEqual(monitor, denied);
      const admin = await call(id, "admin/overview", role === "admin" ? 200 : 403);
      if (role !== "admin") assert.deepEqual(admin, denied);
      else {
        assert.equal(admin.creator.id, id);
        assert.equal(admin.users.length, identities.length);
        assert.ok(admin.membershipCsrfToken && Array.isArray(admin.invites) && Array.isArray(admin.resetRequests));
        assert.ok(admin.users.every(row => row.stats && !("passwordHash" in row)));
      }
      const consoleData = await call(id, "admin/invites", role === "student" ? 403 : 200);
      if (role === "student") assert.deepEqual(consoleData, denied);
      else {
        assert.equal(consoleData.actorId, id);
        assert.ok(consoleData.csrfToken && Array.isArray(consoleData.invites));
        assert.equal("quota" in consoleData, role === "co-admin");
      }
    });
  }
  await t.test("directory keeps all fields and relative order, honors only the first archived flag and uses the session owner", async () => {
    const [sample, archived, z, a, old] = directory;
    for (const suffix of ["", "?archived=True", "?archived=1", "?archived=false&archived=true", "?limit=1&cursor=a&userId=student"]) {
      assert.deepEqual(await call("pro", "courses" + suffix, 200), { courses: [z, a, old, sample] });
    }
    assert.deepEqual(await call("pro", "courses?archived=true&archived=false", 200), { courses: [archived] });
    assert.deepEqual(await call("pro", "courses", 200), { courses: [z, a, old, sample] });
    for (const actor of ["student", "plus", "delegate", "creator"]) {
      assert.deepEqual(await call(actor, "courses?userId=pro", 200), { courses: [] });
      assert.deepEqual(await call(actor, "courses?archived=true&userId=pro", 200), { courses: [] });
    }
  });
  await t.test("empty collections stay arrays, invalid writes leave them empty and courses remain scoped", async () => {
    const list = id => call(id, "courses", 200);
    const empty = { courses: [] };
    assert.deepEqual(await list("student"), empty);
    assert.deepEqual(await call("student", "courses/general/messages?conversationId=default", 200), { messages: [] });
    const jobs = "courses/general/study-jobs";
    assert.deepEqual(await call("student", jobs, 200), { jobs: [] });
    assert.deepEqual(await call("student", jobs + "/missing", 404, { action: "cancel" }), { error: "任务不存在。" });
    assert.deepEqual(await call("student", jobs, 200), { jobs: [] });
    assert.deepEqual(await call("student", "missing-contract-entry", 404), { error: "API route not found." });
    assert.deepEqual(await call("student", "courses", 400, { name: "   " }), { error: "Course name is required." });
    assert.deepEqual(await list("student"), empty);
    const { course } = await call("student", "courses", 201, { name: " Physics ", term: "Winter" });
    assert.equal(course.name, "Physics");
    assert.equal(course.term, "Winter");
    assert.ok(course.id);
    assert.deepEqual((await list("student")).courses.map(c => c.id), [course.id]);
    assert.deepEqual(await list("plus"), empty);
  });
  await t.test("resuming a partial schedule import only appends the missing rows", async () => {
    const items = Array.from({ length: 20 }, (_, index) => ({
      title: "Tutorial " + (index + 1), kind: "TUT", course: "STA437H1",
      startsAt: "2090-12-" + String(index + 1).padStart(2, "0") + "T10:00", timeZone: "America/Toronto"
    }));
    const add = (batch, code = 200) => call("plus", "schedule/import", code, { items: batch });
    const list = async id => (await call(id, "schedule/items", 200)).items;
    const first = await add(items.slice(0, 12));
    assert.equal(first.saved, 12);
    const ids = (await list("plus")).map(row => row.docId).sort();
    assert.equal(ids.length, 12);
    assert.deepEqual(await add([items[12], { ...items[13], startsAt: "invalid" }], 400),
      { error: "请补全有效的日期和时间。" });
    assert.deepEqual((await list("plus")).map(row => row.docId).sort(), ids);
    const resumed = await add(items.slice(10));
    assert.deepEqual([resumed.saved, resumed.duplicates], [8, 2]);
    const replayed = await add(items);
    assert.deepEqual([replayed.saved, replayed.duplicates], [0, 20]);
    const final = await list("plus");
    assert.equal(new Set(final.map(row => row.docId)).size, 20);
    assert.deepEqual(final.map(row => row.title).sort(), items.map(row => row.title).sort());
    assert.ok(ids.every(id => final.some(row => row.docId === id)));
    assert.deepEqual(await list("student"), []);
  });
  await t.test("rejected or replayed requests do not silently spend a second delegated slot", async () => {
    const route = "admin/invites";
    const before = await call("delegate", route, 200);
    assert.equal(before.quota.remaining, 3);
    const body = { actorId: before.actorId, month: before.quota.month, requestId: "test-one", label: "class" };
    const issue = (command, expected) => call("delegate", route, expected, command, before.csrfToken);
    assert.deepEqual(await call("delegate", route, 403, body), { error: "请刷新邀请码页面后再试。" });
    assert.deepEqual(await issue({ ...body, role: "pro" }, 403), { error: "Pro 身份仅可在开发者端手动分配。" });
    assert.deepEqual(await issue({ ...body, actorId: "student" }, 409), { error: "登录账号已变更，请刷新后再试。" });
    assert.deepEqual(await issue({ ...body, requestId: "" }, 400), { error: "操作编号无效。" });
    assert.deepEqual(await call("delegate", route, 200), before);
    const [one, two] = await Promise.all([issue(body, 201), issue(body, 201)]);
    assert.ok(one.invite.id);
    assert.equal(one.invite.id, two.invite.id);
    assert.equal(one.quota.remaining, 2);
    const conflict = await call("delegate", "admin/plus-grants", 409,
      { actorId: body.actorId, month: body.month, requestId: body.requestId, email: "student@example.test" }, before.csrfToken);
    assert.deepEqual(conflict, { error: "操作已变更，请重试。" });
    const after = await call("delegate", route, 200);
    assert.equal(after.quota.remaining, 2);
    assert.deepEqual(after.invites.map(i => i.id), [one.invite.id]);
    assert.equal((await call("student", "me", 200)).user.membershipTier, "standard");
  });
  await t.test("team views filter private data and check delegated access on every request", async () => {
    const route = "admin/team";
    await call(null, route, 401);
    await call("student", route, 403);
    await call("delegate", route+"?scope=permissions", 403);
    const staff = await call("creator", route+"?scope=permissions", 200);
    assert.deepEqual(staff.staff.map(row => row.id), ["delegate"]);
    const { id: rawId } = await call("student", "feedback", 201, {
      userId: "student", clientId: require("node:crypto").randomUUID(),
      note: "confidential raw report", area: "study", action: "ask"
    });
    const view = await call("delegate", route, 200);
    assert.doesNotMatch(JSON.stringify(view), /confidential|@example|requestId|diagnostics|costUsd|costMicros|tokenHash|passwordHash|lastSeenAt|@team/);
    assert(!JSON.stringify(view).includes(rawId));
    assert(view.members.every(row => !row.count || row.count >= 3));
    assert(view.features.every(row => row.users >= 3));
    const issue = view.issues.find(x => x.action === "ask");
    assert(issue && !issue.original);
    const co = (body, status = 200) => call("delegate", route, status, { actorId:"delegate", ...body }, view.csrfToken);
    const admin = (body, status = 200) => call("creator", route, status, { actorId:"creator", ...body }, staff.csrfToken);
    const update = { op:"policy", id:"delegate", rights:["ideas","invites"], revision:0, limit:1 };
    await call("creator", route, 403, { ...update, actorId:"creator" });
    await co(update, 403);
    await admin({ ...update, rights:["triage"] }, 400);
    await admin({ ...update, rights:["costs"] }, 400);
    const mark = { op:"triage", id:issue.id, status:"escalated", priority:"high", category:"bug", note:"reproducible", revision:0 };
    await co(mark);
    await co(mark, 409);
    await co({ op:"suggest", text:"Support class filters" });
    const team = await call("creator",route,200);
    assert.equal(team.issues.find(i => i.original === rawId).note, "reproducible");
    const stage = { op:"stage", id:team.ideas[0].id, status:"planned", revision:0 };
    await co(stage,403);
    await admin(stage);
    await admin(update);
    await admin(update,409);
    const after = await call("delegate",route,200);
    assert.equal(after.ideas[0].status,"planned");
    for (const field of ["staff","audit","issues","health","online","features","overview","members"]) assert(!(field in after));
    await co({ ...mark, revision:1 },403);
    await co({ op:"suggest", text:"denied" },403);
    await call("delegate","admin/release-queue",403);
    const quota = await call("delegate","admin/invites",200);
    assert.equal(quota.quota.remaining,0);
    await call("delegate","admin/invites",409,{ actorId:"delegate",requestId:"denied",label:"over quota" },quota.csrfToken);
    await admin({ ...update, rights:[], revision:1 });
    await call("delegate","admin/invites",403);
    await call("delegate","admin/membership-gifts",403);
    await call("delegate","admin/membership-gifts",403,{},quota.csrfToken);
    await call("delegate","admin/plus-grants",403,{},quota.csrfToken);
    const logs = (await call("creator",route+"?scope=permissions",200)).audit;
    assert.deepEqual(logs.map(e => e.op), ["policy","policy","stage","suggest","triage"]);
    assert(!JSON.stringify(logs).includes("reproducible"));
  });
}

if (process.argv[2] === "--local-server") {
  start().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  test("existing API responses and side effects over loopback HTTP", { timeout: 60000 },
    t => withServer(__filename, (base, password) => replay(t, base, password)));

  test("the route inventory has unique, documented entries and covers literal API paths", () => {
    const read = name => require("node:fs").readFileSync(require("node:path").resolve(__dirname, "..", name), "utf8");
    const routes = new Set(), paths = new Set();
    for (const row of read("docs/api-compatibility.md").split("\n").filter(line => /^\| \d+ \|/.test(line))) {
      const fields = row.split("|").slice(1, -1).map(value => value.trim());
      const [line, route, , , success, failure] = fields;
      assert.ok(fields.length === 7 && fields.every(Boolean), "incomplete entry " + line);
      const parsed = /^`(GET|POST|PUT|PATCH|DELETE|HEAD|ANY) (\/api\/[^\s`]+)`$/.exec(route);
      assert.ok(parsed, route);
      assert.ok(!routes.has(route), "duplicate " + route);
      routes.add(route);
      paths.add(parsed[2]);
      assert.match(success, /\b[23]\d\d\b/, route);
      assert.match(failure, /\b[345]\d\d\b/, route);
    }
    // This is a historical inventory. Dynamic paths and side effects also need manual review.
    assert.ok(routes.size >= 192);
    const source = read("server.js");
    const begin = source.indexOf("async function routeApi(");
    const end = source.indexOf("const server = http.createServer(", begin);
    assert.ok(begin >= 0 && end > begin);
    const routeFiles = require("node:fs").readdirSync(require("node:path").resolve(__dirname, "../lib/routes"))
      .filter(file => file.endsWith(".js")).map(file => read("lib/routes/" + file));
    const handlers = [source.slice(begin, end), ...routeFiles, read("lib/course-api.js"), read("lib/mailbox-api.js"), read("lib/classmates-api.js"),
      read("lib/auth-api.js"), read("lib/creative-api.js"), read("lib/admin-accounts-api.js")];
    for (const [, literal] of handlers.join("\n").matchAll(/["'](\/api\/[a-zA-Z0-9/_-]+)["']/g)) {
      const prefix = literal.replace(/\/$/, "") + "/";
      assert.ok(paths.has(literal) || [...paths].some(p => p.startsWith(prefix)), "document " + literal);
    }
  });
}
