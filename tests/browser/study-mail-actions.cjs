"use strict";
// Step 33. Real loopback document save in the disposable step03 fixture.
// Mailbox and model calls always terminate in Playwright, even on failures.
const assert = require("node:assert/strict");
const fixture = require.resolve("./step03-browser.cjs");
const { withServer } = require(fixture);

async function settled(page, area) {
  await page.goto("/app?page=" + area);
  await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length > 0);
}

async function materialSave(page, id) {
  await settled(page, "study");
  await page.locator('.course-folder-name[data-id="' + id + '"]').click();
  await page.locator('#workspace[data-course-id="' + id + '"]:not([inert]) #chatInput').waitFor();
  await page.locator(".desktop-course-materials").click();
  await page.locator("#courseMaterials [role=status]").waitFor({ state:"hidden" });
  await page.fill("#docTitle", "Synthetic A");
  await page.fill("#docText", "Draft A");
  const path = "/api/courses/" + id + "/documents";
  const pending = Promise.withResolvers(), reads = [], writes = [];
  await page.route("**/api/courses**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === path) {
      writes.push(request.postDataJSON());
      await pending.promise;
    } else if (request.method() === "GET") reads.push(url.pathname + url.search);
    await route.fallback();
  });
  const save = page.locator('[data-action="save-doc"]');
  try {
    await Promise.all([
      page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === path),
      save.click()
    ]);
    await page.locator('[data-action="save-doc"]:disabled').waitFor();
    await page.fill("#docTitle","Synthetic B");
    await page.fill("#docText","Draft B");
  } finally {
    pending.resolve();
  }
  await page.locator(".study-material-open").filter({hasText:"Synthetic A"}).waitFor();
  await page.locator('[data-action="save-doc"]:enabled').waitFor();
  assert.deepEqual(writes, [{ title:"Synthetic A", text:"Draft A", type:"Note" }]);
  assert.deepEqual(reads.filter(url => url.startsWith(path)), [path + "?summary=1"]);
  assert.deepEqual(reads.filter(url => /^\/api\/courses(?:\?|$)|\/(?:messages|conversations|study-jobs)(?:\?|$)/.test(url)), []);
  assert.equal(await page.inputValue("#docTitle"), "Synthetic B");
  assert.equal(await page.inputValue("#docText"), "Draft B");
  console.log("Course material saved once, summary refreshed without reloading chat or courses, later edits retained");
}

async function mailbox(page, pending, requests) {
  await settled(page, "email");
  await page.click("#mailbox-reply-button");
  await page.fill("#emailOriginal", "Synthetic invitation");
  await page.fill("#emailGoal", "Confirm Wednesday");
  const tone = await page.selectOption("#emailTone", { index:2 });
  try {
    await Promise.all([
      page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/api/courses/general/chat"),
      page.click('[data-action="draft-email"]')
    ]);
    await page.locator('[data-action="draft-email"]:disabled').waitFor();
    await page.fill("#emailGoal", "Ask about Thursday");
    await page.click("#mailbox-learning-button");
    await page.locator("#mailbox-learning-panel").waitFor();
  } finally {
    pending.resolve();
  }
  await page.click("#mailbox-reply-button");
  await page.locator('#toolOutput[aria-busy="false"]').filter({hasText:"Synthetic reply"}).waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].mode,"email");
  assert.equal(requests[0].conversationId,"default");
  assert.match(requests[0].message,/Synthetic invitation.*Confirm Wednesday/s);
  assert.equal(await page.inputValue("#emailOriginal"),"Synthetic invitation");
  assert.equal(await page.inputValue("#emailGoal"),"Ask about Thursday");
  assert.equal(await page.inputValue("#emailTone"),tone[0]);
  console.log("Mock reply submitted once, in-flight edits and tone preserved across mailbox views");
}

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium","webkit"].includes(engine));
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({ baseURL, locale:"zh-CN", viewport:{width:1440,height:940}, serviceWorkers:"block" });
    const pending = Promise.withResolvers(), requests = [], errors = [];
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === "/api/mailbox") return route.fulfill({json:{connections:[],drafts:[],nextBefore:null}});
      if (url.pathname.startsWith("/api/mailbox/")) return route.abort();
      if (url.pathname.endsWith("/chat")) {
        if (url.pathname !== "/api/courses/general/chat" || request.method() !== "POST") return route.abort();
        requests.push(request.postDataJSON());
        await pending.promise;
        return route.fulfill({json:{messages:[{role:"assistant",content:"Synthetic reply"}]}});
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    const login = await page.request.post("/api/auth/login?view=workspace",{data:{identifier:"student@example.test",password}});
    assert.equal(login.status(),200);
    const course = await page.request.post("/api/courses",{data:{name:"Synthetic course"}});
    assert.equal(course.status(),201);
    await materialSave(page, (await course.json()).course.id);
    await mailbox(page, pending, requests);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
}
withServer(fixture,run).catch(error=>{ console.error(error); process.exitCode=1; });
