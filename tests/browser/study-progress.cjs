"use strict";
// Only login and history use the disposable loopback service. Every job
// response is synthetic, and chat submissions are blocked before dispatch.
const assert = require("node:assert/strict");
const { EventEmitter, on } = require("node:events");
const { withServer } = require("./step03-browser.cjs");
const list = "/api/courses/general/study-jobs";
const study = "/app?page=study";
const id = "task_progress";
const job = (revision, status, completed, content) => ({
  id, messageId:"sample-19", assistantId:"fixture-reply", conversationId:"default",
  revision, status, completed, total:20, content
});

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const engine = process.argv[2];
  assert.ok(["chromium", "webkit"].includes(engine));
  const mobile = engine === "webkit", locale = mobile ? "zh-CN" : "en-US";
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1", bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({baseURL, locale, serviceWorkers:"block",
      isMobile:mobile, hasTouch:mobile, viewport:mobile ? {width:390,height:844} : {width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace",
      {data:{identifier:"student@example.test", password}});
    assert.equal(auth.status(), 200);
    assert.equal((await auth.json()).user.id, "student");
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [], posts = [], events = new EventEmitter();
    const polls = on(events, "poll", {signal:AbortSignal.timeout(45000)});
    const nextPoll = async () => (await polls.next()).value[0];
    const respond = (route, task) => route.fulfill({json:{jobs:[task]}});
    let initial = job(2,"failed",0,"Initial status"), reads = 0;
    page.on("pageerror", () => errors.push("script"));
    await context.route("**/*", route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === "/api/me/appearance") return route.fulfill({json:{appearance:{
        theme:"default", mode:mobile ? "dark" : "light"
      }}});
      if (url.pathname === list && req.method() === "GET" && url.searchParams.get("conversationId") === "default") {
        reads++;
        if (initial) {
          const first = initial;
          initial = null;
          return respond(route, first);
        }
        // Release each real poll only after inspecting the previous render.
        events.emit("poll", route);
        return;
      }
      if (url.pathname === list+"/"+id && req.method() === "POST") {
        const action = req.postDataJSON().action;
        posts.push(action);
        const result = action === "retry" ? job(3,"queued",0,"Retry queued") : job(7,"canceled",5,"Kept answers");
        return route.fulfill({json:{job:result}});
      }
      if (url.pathname.includes("/study-jobs") || /\/chat$/.test(url.pathname)) {
        errors.push("unexpected request");
        return route.abort();
      }
      return route.continue();
    });
    const row = page.locator('#messages [data-study-job="'+id+'"]');
    const status = row.locator(".study-task-status");
    const retry = status.locator('[data-action="study-task-retry"]:enabled');
    const cancel = status.locator('[data-action="study-task-cancel"]:enabled');
    const send = page.locator('#workspace:not([inert]) .compose-row [data-action="send-chat"]:enabled');
    const input = page.locator("#chatInput");
    const draft = "Unsent draft · 测试";
    await page.goto(study, {waitUntil:"domcontentloaded"});
    await send.waitFor();
    await retry.waitFor();
    if (mobile) await page.locator('html[data-sb-mode="dark"]').waitFor({state:"attached"});
    assert.equal(await page.locator("html").getAttribute("lang"), mobile ? "zh-CN" : "en");
    await input.fill(draft);
    await retry.click();
    await cancel.waitFor();
    const stale = await nextPoll();
    await respond(stale, job(2,"failed",0,"Obsolete failure"));
    const fresh = await nextPoll();
    assert.match(await status.textContent(), /等待处理|Waiting to start/);
    assert.equal(await retry.count(), 0);
    assert.equal(await cancel.count(), 1);
    assert.match(await row.locator(".reply-content").textContent(), /Retry queued/);
    await respond(fresh, job(4,"running",5,"First five answers"));
    const last = await nextPoll();
    assert.match(await status.textContent(), /5\/20/);
    await respond(last, job(5,"completed",20,"All twenty answers"));
    await send.waitFor();
    await status.filter({hasText:/整套题已完成|Problem set completed/}).waitFor();
    assert.match(await status.textContent(), /20\/20/);
    assert.equal(await status.locator("button").count(), 0);
    assert.equal(await row.count(), 1);
    assert.match(await row.locator(".reply-content").textContent(), /All twenty answers/);
    assert.equal(await input.inputValue(), draft);
    assert.deepEqual(posts, ["retry"]);
    assert.equal(reads, 4);

    // Reload with active work. Withhold its poll until cancellation is visible.
    initial = job(6,"running",5,"Kept answers");
    await page.reload({waitUntil:"domcontentloaded"});
    await cancel.waitFor();
    const late = await nextPoll();
    await cancel.click();
    await retry.waitFor();
    await send.waitFor();
    const response = page.waitForResponse(r => r.request() === late.request());
    await respond(late, job(6,"running",5,"Obsolete progress"));
    await (await response).finished();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.match(await status.textContent(), /任务已停止|Task stopped/);
    assert.equal(await cancel.count(), 0);
    assert.equal(await retry.count(), 1);
    assert.match(await row.locator(".reply-content").textContent(), /Kept answers/);
    assert.equal(await input.inputValue(), draft);
    assert.deepEqual(posts, ["retry","cancel"]);
    assert.equal(reads, 6);
    assert.deepEqual(errors, []);
    console.log("SB07 "+JSON.stringify({engine, locale, mobile, reads, posts, completed:20, retained:5, draft:true}));
    await polls.return();
  } finally { await browser.close(); }
}
withServer(require.resolve("./entry-baseline.cjs"),run).catch(error => { console.error(error); process.exitCode=1; });
