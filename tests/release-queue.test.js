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
  assert.equal((await inspect()).pending.length, catalog.filter(row => row.id !== "beta-sample-courses").length);
  data = { version: "1.24.0" };
  assert.deepEqual(await inspect(), { unavailable: "production" });
  const unknown = createReleaseQueue({ beta: true, request: async url => url.pathname === "/app.js" ? new Response("unknown build") : new Response(null, {status:404}) });
  assert.deepEqual(await unknown(), { unavailable: "production" });
  assert.deepEqual(await createReleaseQueue({ beta:false, betaCatalogPath:"/nonexistent-beta/release-queue.json" })(), { unavailable:"beta" });
});

test("private beta sample courses are not a pending main-site feature", () => {
  const row = { ...catalog[0], id: "beta-sample-courses" };
  assert.deepEqual(compare([row], { version: "1.29.1", ids: [] }, new Date()).pending, []);
});
