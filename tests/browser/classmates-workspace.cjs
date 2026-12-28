"use strict";
const assert = require("node:assert/strict");
const { serve, withServer } = require("./step03-browser.cjs");

async function replay(baseURL, password) {
  const engine = process.argv[2] || "chromium";
  const browser = await require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright")[engine].launch();
  try {
    const ctx = await browser.newContext({ baseURL, locale: "zh-CN", serviceWorkers: "block" });
    await ctx.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const login = await ctx.request.post("/api/auth/login?view=workspace", {
      data: { identifier: "student@example.test", password }
    });
    assert.ok(login.ok());
    const page = await ctx.newPage();
    const errors = [], views = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", request => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/classmates") views.push(url.searchParams.get("view"));
    });
    page.setDefaultTimeout(10000);
    const click = action => page.locator('[data-action="' + action + '"]').first().click();
    await page.goto("/app?page=classmates");
    await page.locator(".request-box summary").click();
    await click("friend-accept");
    await page.locator(".friend-row").waitFor();
    await page.fill("#classmateSbId", "draft001");
    // Hold the first history response until the user is typing in the new chat.
    const history = Promise.withResolvers();
    await page.route("**/api/classmates/*/messages", async route => {
      await history.promise;
      await route.continue();
    }, { times: 1 });
    await click("select-classmate");
    await page.fill("#dmInput", "first message");
    const input = await page.locator("#dmInput").elementHandle();
    history.resolve();
    await page.locator('[data-action="send-dm"]:enabled').waitFor();
    assert.ok(await input.evaluate(node => node === document.activeElement && node.isConnected),
      "opening history must not replace the focused composer");
    assert.equal(await page.inputValue("#dmInput"), "first message");
    const release = Promise.withResolvers();
    await page.route("**/api/classmates/*/messages", async route => {
      if (route.request().method() === "POST") await release.promise;
      await route.continue();
    });
    const sent = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/messages"));
    await click("send-dm");
    await sent;
    const afterSubmit = await page.inputValue("#dmInput");
    await page.keyboard.insertText("keep this draft");
    const nextDraft = await page.inputValue("#dmInput");
    release.resolve();
    assert.equal(afterSubmit, "", "a submitted draft must clear before the server responds");
    assert.equal(nextDraft, "keep this draft");
    await page.locator('[data-action="send-dm"][aria-busy="false"]').waitFor();
    assert.equal(await page.inputValue("#dmInput"), "keep this draft");
    assert.equal(await page.locator(".dm-content").count(), 1);
    await click("view-classmate-profile");
    await click("back-classmate-chat");
    assert.equal(await page.inputValue("#dmInput"), "keep this draft");
    await click("back-classmates");
    assert.equal(await page.inputValue("#classmateSbId"), "draft001");
    await click("select-classmate");
    await page.locator(".dm-content").waitFor();
    assert.equal(await page.inputValue("#dmInput"), "keep this draft");
    assert.equal(await page.locator(".dm-content").count(), 1);
    assert.equal(await page.locator(".dm-content").textContent(), "first message");
    const second = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/messages"));
    await page.locator("#dmInput").press("Enter");
    assert.equal((await second).postDataJSON().content, "keep this draft");
    await page.locator('[data-action="send-dm"][aria-busy="false"]').waitFor();
    assert.equal(await page.inputValue("#dmInput"), "");
    assert.deepEqual(await page.locator(".dm-content").allTextContents(), ["first message", "keep this draft"]);
    assert.ok(views.length >= 2 && views.every(view => view === "workspace"));
    assert.deepEqual(errors, []);
    console.log(engine, "passed scoped directory, accept, delayed send, two drafts, profile, back, reopen");
  } finally { await browser.close(); }
}

if (process.argv[2] === "--local-server") {
  serve({}, data => {
    data.classmateRequests = { incoming: { id: "incoming", fromUserId: "delegate", toUserId: "student", status: "pending" } };
  }).catch(error => { console.error(error); process.exitCode = 1; });
} else {
  withServer(__filename, replay).catch(error => { console.error(error); process.exitCode = 1; });
}
