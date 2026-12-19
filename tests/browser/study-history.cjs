"use strict";
// Hold one earlier page while switching to a different course.
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const engine = process.argv[2];
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1", bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({baseURL,locale:"zh-CN",serviceWorkers:"block",viewport:{width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace", {data:{identifier:"student@example.test",password}});
    assert.equal((await auth.json()).user.id, "student");
    const created = await context.request.post("/api/courses", {data:{name:"Calculus"}});
    assert.equal(created.status(), 201);
    const course = (await created.json()).course.id;
    const page = await context.newPage(), events = new EventEmitter(), errors = [];
    page.on("pageerror", err => errors.push(err.name));
    page.setDefaultTimeout(15000);
    let reads = 0;
    const row = id => ({ id, userId: "student", courseId: "general", conversationId: "default",
      role: "user", content: id, createdAt: "2026-12-18T04:00:00Z" });
    const recent = Array.from({ length: 40 }, (_, i) => row("current-" + (100 + i)));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname !== "/api/courses/general/messages") return route.continue();
      const before = url.searchParams.get("before");
      if (!before) return route.fulfill({json:{messages: recent, nextBefore:"older1"}});
      reads++;
      if (reads === 1) { events.emit("reselect", route); return; }
      if (before === "older1") return route.fulfill({json:{pageBefore:before, messages:[row("earlier"), recent[0]], nextBefore:"older2"}});
      events.emit("late", route);
    });
    await page.goto("/app?page=study", {waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    const more = page.locator('[data-action="study-older"]');
    const input = page.locator("#chatInput");
    const first = page.locator("#messages .message").filter({hasText:"current-100"});
    await first.waitFor();
    await input.fill("keep draft");
    const reselect = once(events, "reselect", {signal: AbortSignal.timeout(15000)});
    await more.click();
    const [firstRequest] = await reselect;
    await page.locator('.directory-main-chat[data-id="general"]').click();
    await firstRequest.fulfill({status:400,json:{error:"Retry"}});
    await page.waitForFunction(() => /重试|Retry/.test(document.querySelector('[data-action="study-older"]')?.textContent));
    assert.equal(reads, 1);
    const y = (await first.boundingBox()).y;
    await more.evaluate(button => { button.click(); button.click(); });
    await page.locator("#messages .message").filter({hasText:"earlier"}).waitFor();
    assert.equal(reads, 2);
    assert.equal(await first.count(), 1);
    assert.equal(await input.inputValue(), "keep draft");
    assert.ok(Math.abs((await first.boundingBox()).y - y) < 5, "first visible message must stay in place");
    const pending = once(events, "late", {signal: AbortSignal.timeout(15000)});
    await more.click();
    const [held] = await pending;
    await page.locator('.course-folder-name[data-id="'+course+'"]').click();
    await page.locator('#workspace[data-course-id="'+course+'"]:not([inert]) [data-action="send-chat"]:enabled').waitFor();
    await held.fulfill({json:{pageBefore:"older2", messages:[row("delayed-page")]}});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await page.locator("#messages").getByText("delayed-page").count(), 0);
    assert.equal(await more.count(), 0);
    assert.equal(await input.inputValue(), "");
    assert.equal(reads, 3);
    assert.deepEqual(errors, []);
    console.log("SB26", engine, "history retry, anchor, overlap, draft, delayed course switch passed");
  } finally { await browser.close(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run).catch(error=>{console.error(error);process.exitCode=1;});
