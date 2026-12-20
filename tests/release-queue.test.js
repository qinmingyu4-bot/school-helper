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
  // Match the exact releasable IDs for both inventories. Never offer a
  // private demonstration course as a production update.
  assert.deepEqual((await inspect()).pending.map(row => row.id).sort(),
    catalog.map(row => row.id).filter(id => id !== "beta-sample-courses").sort());
  data = { version: "1.24.0" };
  assert.deepEqual(await inspect(), { unavailable: "production" });
  const unknown = createReleaseQueue({ beta: true, request: async url => url.pathname === "/app.js" ? new Response("unknown build") : new Response(null, {status:404}) });
  assert.deepEqual(await unknown(), { unavailable: "production" });
  assert.deepEqual(await createReleaseQueue({ beta:false, betaCatalogPath:"/nonexistent-beta/release-queue.json" })(), { unavailable:"beta" });
});

test("Co-admin console renders the pending report and rechecks it independently of Plus grants", async () => {
  const source = require("node:fs").readFileSync(require.resolve("../public/app"), "utf8");
  const section = source.slice(source.indexOf("  let releaseQueueView ="), source.indexOf("  function confirmInviteDeletion("));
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
  context.adminPage = require("../public/admin-page")(context).adminPage;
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

test("open review panels refresh quietly and ignore a read started before a local change", async () => {
  const source = require("node:fs").readFileSync(require.resolve("../public/app"), "utf8");
  const section = source.slice(source.indexOf("  let releaseQueueView ="), source.indexOf("  function confirmInviteDeletion("));
  const state = { user: { id: "reviewer" }, mode: "admin" };
  const document = { hidden: false, activeElement: null };
  let rendered = "";
  let paints = 0;
  const panel = {
    contains: () => false, querySelector: () => null,
    set outerHTML(html) { rendered = html; paints++; }
  };
  let accepted = false;
  let hidden = false;
  let starts = 0;
  let resolveSlowRead;
  let slow = false;
  const checked = () => /data-release-acceptance="[^"]+"[^>]* checked/.test(rendered);
  const report = accepted => ({ version: shipped().version, checkedAt: new Date().toISOString(),
    pending: [{ ...catalog[0], accepted, hidden }], csrfToken: "session-token" });
  const vm = require("node:vm");
  const context = vm.createContext({
    state, document, ui: require("../public/i18n"), esc: String, formatDate: String,
    canAccessAdminConsole: () => true, canManageInvites: () => true, $: () => panel,
    api: async (_, options) => {
      if (options?.method === "PUT") {
        if (Object.hasOwn(options.body, "hidden")) {
          hidden = options.body.hidden;
          return { hidden };
        }
        accepted = options.body.accepted;
        return { accepted };
      }
      starts++;
      if (slow) return new Promise(resolve => { resolveSlowRead = resolve; });
      return report(accepted);
    }
  });
  vm.runInContext(section, context);
  await context.refreshReleaseQueue();
  assert.equal(checked(), false);
  accepted = true;
  document.hidden = true;
  await context.syncVisibleReleaseQueue();
  assert.equal(starts, 1);
  document.hidden = false;
  await context.syncVisibleReleaseQueue();
  assert.equal(checked(), true);
  const unchangedPaints = paints;
  await context.syncVisibleReleaseQueue();
  assert.equal(paints, unchangedPaints);

  slow = true;
  const refresh = context.syncVisibleReleaseQueue();
  await context.saveReleaseAcceptance({ dataset: { releaseAcceptance: catalog[0].id }, checked: false });
  resolveSlowRead(report(true));
  await refresh;
  assert.equal(checked(), false);

  slow = false;
  accepted = true;
  await context.syncVisibleReleaseQueue();
  await context.saveReleaseMark(catalog[0].id, "hidden", true);
  assert.match(rendered, /已隐藏 <span>\(1\)<\/span>/);
  assert.doesNotMatch(rendered, /data-release-acceptance/);
  context.toggleHiddenReleases();
  assert.equal(checked(), true);
  assert.match(rendered, /恢复到待发布/);
  await context.refreshReleaseQueue();
  assert.match(rendered, /恢复到待发布/);
  await context.saveReleaseMark(catalog[0].id, "hidden", false);
  assert.match(rendered, /暂无已隐藏的更新/);
  context.toggleHiddenReleases();
  assert.equal(checked(), true);
});

test("DynamoDB legacy import preserves saved marks and cannot overwrite a concurrent uncheck", async () => {
  const { StudyBridgeDatabase } = require("../lib/database");
  const { DynamoStore } = require("../lib/aws-dynamodb");
  const store = Object.create(DynamoStore.prototype);
  const rows = new Map([
    ["old-mark", { revision: "old-mark" }],
    ["cleared", { revision: "cleared", accepted: false }]
  ]);
  store.query = async () => [...rows.values()];
  store.call = async (action, { Item, ConditionExpression }) => {
    assert.equal(action, "PutItem");
    assert.equal(ConditionExpression, "attribute_not_exists(pk)");
    const revision = Item.sk.S;
    if (revision === "raced") {
      rows.set(revision, { revision, accepted: false });
      throw Object.assign(new Error("Concurrent clear"), { code: "ConditionalCheckFailedException" });
    }
    rows.set(revision, JSON.parse(Item.data.S));
  };
  const db = new StudyBridgeDatabase();
  db.dynamo = store;
  const accepted = await db.acceptedReleaseRevisions(["cleared", "raced", "imported"]);
  assert.deepEqual(accepted, ["old-mark", "imported"]);
});

test("hiding by feature ID is durable and independent of acceptance revisions", async t => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { tmpdir } = require("node:os");
  const { StudyBridgeDatabase } = require("../lib/database");
  const { LocalStore } = require("../lib/local-store");
  const root = await fs.mkdtemp(path.join(tmpdir(), "release-visibility-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "db.json");
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = new LocalStore(file);
  assert.deepEqual(await db.hiddenReleaseIds(), []);

  await Promise.all([
    db.setReleaseAcceptance("revision-1", true),
    db.setReleaseHidden("one", true),
    db.setReleaseHidden("two", true)
  ]);
  db.local = new LocalStore(file);
  assert.deepEqual(await db.hiddenReleaseIds(), ["one", "two"]);
  assert.deepEqual(await db.acceptedReleaseRevisions(), ["revision-1"]);
  await db.setReleaseHidden("one", false);
  assert.deepEqual(await db.hiddenReleaseIds(), ["two"]);
  assert.deepEqual(await db.hiddenReleaseIds(["one", "three"]), ["two", "three"]);
  assert.deepEqual(await db.acceptedReleaseRevisions(), ["revision-1"]);
});

test("private beta sample courses are not a pending main-site feature", () => {
  const row = { ...catalog[0], id: "beta-sample-courses" };
  assert.deepEqual(compare([row], { version: "1.29.1", ids: [] }, new Date()).pending, []);
});
