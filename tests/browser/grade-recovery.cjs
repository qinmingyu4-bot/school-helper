"use strict";
// Run from an isolated checkout with the local synthetic student fixture.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));
const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
const asset = "/assets/grade-planner.v1.js";

async function check(browser, baseURL, storageState, scenario) {
  const context = await browser.newContext({baseURL,storageState,locale:"zh-CN",
    viewport:{width:1440,height:940},serviceWorkers:"block"});
  const errors = [], requests = [];
  let reads = 0, release, stale;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === "/api/grade-planner") reads++;
      if (url.pathname !== asset) return route.continue();
      requests.push(url.searchParams.get("asset"));
      if (scenario === "retry" && requests.length === 1) return route.fulfill({status:503,body:""});
      if (scenario === "late") await hold;
      if (scenario === "old") {
        // The tab still uses the previous asset key when the new service answers.
        stale = await route.fetch({url:baseURL+asset+"?asset=old",maxRedirects:0});
        return route.fulfill({response:stale});
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    const openGrades = async () => {
      // Desktop Study shows the course directory first. Use the visible menu like a student.
      await page.locator('[data-action="show-main-menu"]').click();
      await page.locator('.side-nav [data-page="grades"]').click();
    };
    const standalone = scenario === "standalone";
    if (standalone || scenario === "direct") {
      await page.goto(standalone ? "/grades.html" : "/app?page=grades",{waitUntil:"domcontentloaded"});
    } else {
      await page.goto("/app?page=study",{waitUntil:"domcontentloaded"});
      await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
      await page.locator("#chatInput").waitFor();
      assert.deepEqual([requests.length,reads],[0,0]);
      await Promise.all([page.waitForRequest(req=>new URL(req.url()).pathname===asset),openGrades()]);
      if (scenario === "retry") {
        const retry = page.locator("#grade-module [data-grade-retry]");
        await retry.waitFor();
        assert.deepEqual([requests.length,reads],[1,0]);
        await retry.click();
      }
      if (scenario === "late") {
        const host = await page.locator("#grade-module").elementHandle();
        await page.locator('.side-nav [data-page="study"]').click();
        await page.locator("#chatInput").waitFor();
        const response = page.waitForResponse(r=>new URL(r.url()).pathname===asset);
        release();
        assert.equal((await response).status(),200);
        await page.waitForFunction(()=>typeof window.StudyBridgeGradePlanner?.mount === "function");
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
        assert.ok(await host.evaluate(el=>!el.isConnected && !el.shadowRoot));
        assert.equal(await page.locator("#grade-module").count(),0);
        assert.equal(reads,0,"A detached grade page must not read private course data");
        await openGrades();
      }
    }
    await page.locator("#grade-app .gp-shell h1").first().waitFor();
    assert.equal(reads,1);
    assert.equal(requests.length,standalone ? 0 : scenario === "retry" ? 2 : 1);
    for (const hash of requests) assert.match(hash,/^[a-f0-9]{24}$/);
    if (!standalone) {
      assert.ok(await page.locator("#grade-module").evaluate(host=>!!host.shadowRoot?.querySelector("#grade-app")));
      assert.equal(await page.locator("[data-grade-retry]").count(),0);
    }
    if (scenario === "old") {
      assert.equal(stale.status(),200);
      assert.match(stale.headers()["cache-control"],/must-revalidate|no-store|no-cache/);
      assert.equal(createHash("sha256").update(await stale.body()).digest("hex").slice(0,24),requests[0]);
    }
    assert.deepEqual(errors,[]);
  } finally { release(); await context.close(); }
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  const api = await pw.request.newContext({baseURL});
  try {
    const login = await api.post("/api/auth/login?view=workspace",{data:{identifier:"student@example.test",password}});
    assert.equal(login.status(),200);
    assert.equal((await login.json()).user.id,"student");
    assert.equal((await api.post("/api/courses",{data:{name:"Synthetic Calculus"}})).status(),201);
    if (process.argv[2] === "--fixture") {
      const grades = await api.get("/api/grade-planner");
      assert.ok((await grades.json()).courses.some(c=>c.name==="Synthetic Calculus"));
      return console.log("Isolated student and grade course verified. Browser omitted.");
    }
    const storageState = await api.storageState();
    for (const engine of process.argv[2] ? [process.argv[2]] : ["chromium","webkit"]) {
      assert.ok(["chromium","webkit"].includes(engine));
      const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
      try {
        for (const scenario of ["retry","late","old","direct","standalone"]) {
          console.log(engine,scenario);
          await check(browser,baseURL,storageState,scenario);
        }
      } finally { await browser.close(); }
    }
  } finally { await api.dispose(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run)
  .catch(error=>{ console.error(error); process.exitCode=1; });
