const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { [process.env.SB_BROWSER || "chromium"]: engine } = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");

test("Study opens the compact checklist, shares completion with the timeline, and keeps the draft", { timeout: 90000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sb-daily-browser-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, "../.."),
    env: {
      ...process.env, PORT: "0", NODE_ENV: "test", STUDYBRIDGE_DB: "local",
      LOCAL_DB_FILE: path.join(directory, "db.json"), LOCAL_DB_BACKUP_DISABLED: "true",
      REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false",
      SESSION_SECRET: "isolated-daily-browser-test", OPENAI_API_KEY: "", SMTP_HOST: ""
    },
    stdio: ["ignore", "pipe", "inherit"]
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("StudyBridge did not start")), 15000);
    child.once("error", reject);
    child.once("exit", code => { clearTimeout(timer); reject(new Error("StudyBridge exited: " + code)); });
    child.stdout.on("data", data => {
      const match = String(data).match(/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve("http://127.0.0.1:" + match[1]); }
    });
  });

  const browser = await engine.launch({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1,localhost" } });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, timezoneId: "UTC" });
  const password = "Checklist-browser-test-2026!";
  const signup = await context.request.post(base + "/api/auth/register", {
    data: { name: "Checklist", email: "checklist-browser@example.test", password, passwordConfirm: password }
  });
  assert.equal(signup.status(), 201, await signup.text());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/app?page=study");
  const trigger = page.locator('.study-workspace [data-action="daily-study-open"]:visible');
  const chat = page.locator(".study-workspace .chat-area");
  const draft = page.locator("#chatInput");
  await trigger.waitFor();
  await draft.fill("Draft still here");
  const initialRect = await chat.boundingBox();
  const panel = page.locator(".daily-study-panel");
  await trigger.click();
  await panel.locator(".daily-compact").waitFor();
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await chat.boundingBox(), initialRect);
  assert.equal(await page.locator("#studyToolPreview").count(), 0);

  await panel.locator(".daily-add > details:first-child > summary").click();
  await panel.locator("#dailyTitle").fill("Checklist browser goal");
  await panel.locator('[data-action="daily-add"]').click();
  const row = panel.locator(".daily-row").filter({ hasText: "Checklist browser goal" });
  await row.waitFor();
  await row.locator('[data-action="daily-toggle"]').click();
  const completed = panel.locator(".daily-completed[open] .daily-row").filter({ hasText: "Checklist browser goal" });
  await completed.waitFor();
  assert.equal(await row.count(), 1);
  assert.equal(await panel.locator(".daily-checklist > :last-child").getAttribute("data-daily-state"), "completed");
  const response = await context.request.get(base + "/api/schedule/items");
  assert.ok((await response.json()).items.find(item => item.title === "Checklist browser goal")?.completedAt);

  await panel.locator('[data-action="daily-study-full"]').click();
  await page.locator(".daily-study-panel.is-timeline .daily-filters").waitFor();
  await completed.waitFor();
  await completed.locator('[data-action="daily-toggle"]').click();
  await completed.waitFor({ state: "detached" });
  await row.waitFor();
  await panel.locator('[data-action="daily-study-side"]').click();
  await panel.locator(".daily-compact").waitFor();
  await row.waitFor();
  await panel.locator('[data-action="daily-study-close"]').click();
  await panel.waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "Draft still here");
  assert.deepEqual(await chat.boundingBox(), initialRect);

  await page.locator('[data-action="show-main-menu"]').click();
  await page.locator('button[data-page="schedule"]').click();
  await page.locator('.page-header [data-action="daily-open"]').click();
  await page.locator(".daily-filters").waitFor();
  assert.equal(await page.locator(".daily-study-panel").count(), 0);
  await page.locator('[data-action="daily-back"]').click();
  await page.locator("#scheduleCalendarView").waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/app?page=study");
  const mobileStudy = page.locator('button[data-page="study"]:visible').first();
  await page.locator('[data-action="daily-study-open"]:visible, button[data-page="study"]:visible').first().waitFor();
  if (!await trigger.isVisible()) await mobileStudy.click();
  await trigger.click();
  await panel.waitFor();
  const mobileRect = await panel.boundingBox();
  assert.ok(mobileRect.x >= 0 && mobileRect.x + mobileRect.width <= 391);
  await panel.locator('[data-action="daily-study-full"]').click();
  await page.locator(".daily-study-panel.is-timeline .daily-filters").waitFor();
  await panel.locator('[data-action="daily-study-side"]').click();
  await panel.locator('[data-action="daily-study-close"]').click();
  // Direct visits must not depend on opening Study or Calendar first.
  const imported = await context.request.post(base + "/api/schedule/import", {
    data: { timeZone: "UTC", items: [{ title: "Header assignment", kind: "DDL", course: "MAT101",
      startsAt: new Date().toISOString().slice(0, 10) + "T18:00" }] }
  });
  assert.equal((await imported.json()).saved, 1);
  for (const [width, destination] of [[390, "community"], [1024, "grades"], [1360, "tools"]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + "/app?page=" + destination);
    const entry = page.locator(".daily-entry:visible");
    await page.locator(".daily-entry[data-pending-ddl]:visible").waitFor();
    assert.equal(await entry.count(), 1);
    assert.equal(await entry.evaluate(el => getComputedStyle(el, "::after").width), "8px");
    const before = page.url();
    await entry.click();
    const assignment = panel.locator(".daily-row").filter({ hasText: "Header assignment" });
    await assignment.locator(".daily-check").click();
    await panel.locator(".daily-completed[open] .daily-row").filter({ hasText: "Header assignment" }).waitFor();
    assert.equal(await page.locator(".daily-entry[data-pending-ddl]").count(), 0);
    await assignment.locator(".daily-check").click();
    await page.locator(".daily-entry[data-pending-ddl]").first().waitFor({ state: "attached" });
    await panel.locator('[data-action="daily-study-close"]').click();
    assert.equal(page.url(), before);
  }
  // A slow save may finish after closing, reopening and typing a different goal.
  const header = page.locator(".daily-entry[data-pending-ddl]:visible");
  await header.click();
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route("**/api/schedule/manage", async route => {
    await delayed;
    await route.continue();
  }, { times: 1 });
  const pending = page.waitForRequest("**/api/schedule/manage");
  await panel.locator(".daily-row").filter({ hasText: "Header assignment" }).locator(".daily-check").click();
  await pending;
  try {
    await panel.locator('[data-action="daily-study-close"]').click();
    await header.click();
    await panel.locator(".daily-add > details:first-child > summary").click();
    await panel.locator("#dailyTitle").fill("New unsaved goal");
  } finally {
    release();
  }
  await header.waitFor({ state: "detached" });
  assert.equal(await panel.locator("#dailyTitle").inputValue(), "New unsaved goal");
  await panel.locator('[data-action="daily-study-close"]').click();
  assert.deepEqual(errors, []);
});
