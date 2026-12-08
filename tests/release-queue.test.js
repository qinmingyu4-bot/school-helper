const { test } = require("node:test");
const assert = require("node:assert/strict");
const catalog = require("../releases/beta-updates.json");
const { compare, createReleaseQueue, shipped, validCatalog } = require("../lib/release-queue");

test("beta catalog has distinct stable IDs, bilingual details and ISO deployment dates", () => {
  assert.ok(validCatalog(catalog));
  assert.ok(!validCatalog([...catalog, catalog[0]]));
});

test("selective promotion and rollback depend on delivered IDs, including at Shanghai midnight", () => {
  const rows = catalog.map(row => ({ ...row, betaDate: "2026-12-04" }));
  const now = new Date("2026-12-04T16:00:00Z");
  const production = shipped();
  assert.deepEqual(compare(rows, production, now).pending, []);
  production.ids = production.ids.filter(id => id !== "numbered-chat-files");
  const { pending } = compare(rows, production, now);
  assert.deepEqual(pending.map(row => [row.id, row.days]), [["numbered-chat-files", 1]]);
  assert.equal(compare(rows, production, new Date("2026-12-04T15:59:59Z")).pending[0].days, 0);
});

test("read live deployments on subsequent checks and distinguish missing evidence from empty", async () => {
  let data = shipped();
  const inspect = createReleaseQueue({ beta: true, request: async () => Response.json(data) });
  assert.deepEqual((await inspect()).pending, []);
  data = { version: "1.24.0", ids: [] };
  assert.equal((await inspect()).pending.length, catalog.length);
  data = { version: "1.24.0" };
  assert.deepEqual(await inspect(), { unavailable: "production" });
  const unknown = createReleaseQueue({ beta: true, request: async url => url.pathname === "/app.js" ? new Response("unknown build") : new Response(null, {status:404}) });
  assert.deepEqual(await unknown(), { unavailable: "production" });
  assert.deepEqual(await createReleaseQueue({ beta:false, betaCatalogPath:"/nonexistent-beta/release-queue.json" })(), { unavailable:"beta" });
});

test("Co-admin console renders the pending report and rechecks it independently of Plus grants", async () => {
  const source = require("node:fs").readFileSync(require.resolve("../public/app"), "utf8");
  const section = source.slice(source.indexOf("  function adminInvitesHtml("), source.indexOf("  function confirmInviteDeletion("));
  const state = { user: { id: "delegate", role: "co-admin" }, mode: "admin", admin: { quota: { remaining: 0, limit: 3 } } };
  let pending = [catalog[0]];
  const context = require("node:vm").createContext({
    state, ui: require("../public/i18n"), isAdmin: () => false, canAccessAdminConsole: () => true,
    esc: String, pageHeader: () => "", formatDate: String, $: () => null,
    api: async route => {
      assert.equal(route, "/api/admin/release-queue");
      return { pending, version: shipped().version, checkedAt: new Date().toISOString() };
    }
  });
  require("node:vm").runInContext(section, context);
  await context.refreshReleaseQueue();
  const html = context.adminPage();
  assert.ok(html.includes(catalog[0].title[0]));
  assert.match(html, /data-action="refresh-release-queue"/);
  assert.match(html, /data-action="coadmin-upgrade" disabled/);
  assert.doesNotMatch(html, /id="adminUsersTitle"/);
  pending = [];
  await context.refreshReleaseQueue();
  assert.ok(context.adminPage().includes("测试服中的更新均已发布"));
});

test("private beta sample courses are not a pending main-site feature", () => {
  const row = { ...catalog[0], id: "beta-sample-courses" };
  assert.deepEqual(compare([row], { version: "1.29.1", ids: [] }, new Date()).pending, []);
});
