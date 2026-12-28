"use strict";
// Two disposable identities and real loopback responses. Delay a genuine
// inbox snapshot until after the creator has committed a newer status.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { serve, withServer } = require("./step03-browser.cjs");

async function check(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium", "webkit"].includes(engine));
  const browser = await pw[engine].launch({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1,localhost" } });
  async function signIn(id, role) {
    const context = await browser.newContext({ baseURL, locale: "zh-CN", serviceWorkers: "block", viewport: { width: 1440, height: 940 } });
    await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const login = await context.request.post("/api/auth/login?view=workspace", { data: { identifier: id + "@example.test", password } });
    assert.equal((await login.json()).user.role, role);
    return context;
  }
  const release = Promise.withResolvers();
  try {
    const student = await signIn("student", "student");
    const note = "Synthetic report";
    const accepted = await student.request.post("/api/feedback", { data: { userId: "student", note, clientId: randomUUID() } });
    assert.equal(accepted.status(), 201);
    const { id } = await accepted.json();
    const admin = await signIn("delegate", "admin");
    const page = await admin.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    assert.equal((await student.request.get("/api/admin/audience?view=online")).status(), 403);
    await page.goto("/app?page=admin");
    await page.locator(".audience-bars").waitFor();
    assert.equal(await page.locator("[data-bar]").count(), 7);
    assert.equal(await page.locator(".user-row, [data-feedback-inbox], [data-admin-costs]").count(), 0);
    await page.locator('[data-audience-days="30"]').click();
    assert.equal(await page.locator("[data-bar]").count(), 30);
    await page.locator('.audience-metrics [data-admin-section="online"]').click();
    await page.locator(".audience table").waitFor();
    assert.equal(await page.locator(".audience tbody tr").count(), 2);
    assert.equal(new URL(page.url()).searchParams.get("section"), "online");
    await page.goBack();
    await page.locator(".audience-bars").waitFor();
    const toggle = page.locator(".developer-picker");
    const options = page.locator("#developerDirectory .developer-nav");
    for (const width of [629, 375]) {
      await page.setViewportSize({ width, height: 852 });
      // The media-query listener closes an existing directory when entering
      // mobile layout. Wait for that transition before testing raw hit targets.
      await toggle.click({ trial: true });
      const { x, y, height } = await toggle.boundingBox();
      for (const offset of [130, 16, 130]) {
        await page.mouse.click(x + offset, y + height / 2);
        await options.waitFor();
        await page.mouse.click(x + offset, y + height / 2);
        await options.waitFor({ state: "hidden" });
      }
      await toggle.click();
      await options.locator('[aria-current="page"]').click();
      await options.waitFor({ state: "hidden" });
      await toggle.press("Enter");
      await options.waitFor();
      await page.keyboard.press("Escape");
      await options.waitFor({ state: "hidden" });
      await toggle.click();
      await page.mouse.click(5, 5);
      await options.waitFor({ state: "hidden" });
    }
    await toggle.click();
    await options.locator('[data-admin-section="usage"]').click();
    await options.waitFor({ state: "hidden" });
    await page.locator("[data-admin-usage] .admin-usage-metrics").first().waitFor();
    assert.equal(await page.locator("[data-audience], [data-admin-costs]").count(), 0);
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.locator('.sidebar [data-admin-section="monitor"]').click();
    await page.locator(".monitor-row").first().waitFor();
    assert.equal(await page.locator(".monitor-row").count(), 3);
    assert.equal(new URL(page.url()).searchParams.get("section"), "monitor");
    await page.locator('[data-resource="disk"]').click();
    assert.equal(await page.locator('[data-resource="disk"]').getAttribute("aria-pressed"), "true");
    const day = page.waitForResponse(r => r.url().includes("/api/admin/server-monitor?minutes=1440"));
    await page.locator('[data-minutes="1440"]').click();
    assert.equal((await (await day).json()).windowMinutes, 1440);
    await page.locator("[data-monitor-refresh]:enabled").waitFor();
    await page.locator(".monitor-chart").press("Home");
    assert.equal(await page.locator(".monitor-chart").getAttribute("aria-valuenow"), "0");
    await page.locator('.sidebar [data-admin-section="feedback"]').click();
    const issue = page.locator("[data-feedback-issue]");
    assert.equal(await issue.getAttribute("data-feedback-issue"), id);
    await issue.locator("summary").click();
    assert.equal(await issue.locator(".feedback-note p").innerText(), note);
    const old = await admin.request.get("/api/admin/feedback");
    assert.equal((await old.json()).issues[0].status, "new");
    await page.route("**/api/admin/feedback", async route => {
      await release.promise;
      await route.fulfill({ response: old });
    }, { times: 1 });
    await page.locator("[data-feedback-refresh]").click();
    await page.locator('[data-feedback-list][aria-busy="true"]').waitFor();
    await issue.locator('[data-feedback-action="resolve"]').click();
    const reopen = issue.locator('[data-feedback-action="reopen"]');
    await reopen.waitFor();
    release.resolve();
    await page.locator('[data-feedback-list][aria-busy="false"]').waitFor();
    assert.equal(await reopen.isVisible(), true);
    const url = "/api/admin/feedback/" + encodeURIComponent(id);
    assert.equal((await student.request.get(url)).status(), 403);
    assert.equal((await (await admin.request.get(url)).json()).issue.status, "resolved");
    await reopen.click();
    await issue.locator('[data-feedback-action="resolve"]').waitFor();
    assert.equal((await (await admin.request.get(url)).json()).issue.status, "new");
    await page.locator('.sidebar [data-admin-section="users"]').click();
    await page.locator('[data-action="user-usage"][data-id="student"]').click();
    const detail = page.locator("#admin-usage-summary-student");
    await detail.locator('[data-admin-usage-days="30"]').click();
    await detail.locator('[data-admin-usage-content][aria-busy="false"]').waitFor();
    assert.equal(await detail.locator(".admin-usage-metrics").count(), 2);
    assert.equal(await detail.locator('[data-admin-usage-days="30"]').getAttribute("aria-pressed"), "true");
    assert.deepEqual(errors, []);
    console.log(engine, "student report, late list, creator resolve/reopen, scoped access and 30-day summary passed");
  } finally { release.resolve(); await browser.close(); }
}
if (process.argv[2] === "--local-server") process.env.ADMIN_EMAILS = "delegate@example.test";
(process.argv[2] === "--local-server" ? serve() : withServer(__filename, check))
  .catch(error => { console.error(error); process.exitCode = 1; });
