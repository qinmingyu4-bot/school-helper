"use strict";
// Run from a clean snapshot. Only the existing loopback fixture may serve requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {withServer} = require("./step03-browser.cjs");
const [engine, label] = process.argv.slice(2);
const candidates = fs.readdirSync("public").filter(s => /(?:fix|patch|router|rescue).*\.(js|css)$/i.test(s));
assert.equal(candidates.length, 54);

async function inspect(baseURL, password) {
  const browser = await require(process.env.OFFICE_PLAYWRIGHT_MODULE)[engine].launch();
  const hits = new Set(), bundles = new Set(), errors = [], visits = [];
  try {
    for (const user of ["student", "delegate"]) {
      const context = await browser.newContext({baseURL, serviceWorkers:"block", locale:"zh-CN", viewport:{width:1440,height:940}});
      await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      await context.routeWebSocket("**/*", ws => ws.close());
      const page = await context.newPage();
      page.setDefaultTimeout(18000);
      page.on("pageerror", e => errors.push(e.name));
      page.on("request", r => {
        const file = path.basename(decodeURIComponent(new URL(r.url()).pathname));
        if (candidates.includes(file)) hits.add(file);
      });
      page.on("response", r => {
        const u = new URL(r.url());
        if (u.origin !== baseURL) return;
        if (r.status() >= 400 && !u.pathname.startsWith("/api/")) errors.push(u.pathname+" "+r.status());
        if (u.pathname.startsWith("/assets/") && r.ok()) bundles.add(u.pathname);
      });
      async function visit(url, selector) {
        assert.equal((await page.goto(url)).status(), 200);
        await page.locator(selector).first().waitFor();
        await page.waitForFunction(() => document.body.innerText.trim().length > 0);
        visits.push(url);
      }
      if (user === "student") {
        for (const url of ["/", "/sample-course", "/privacy.html", "/login"]) await visit(url, "body");
      }
      await visit(user === "student" ? "/app?page=study" : "/app?page=admin", "#authEmail");
      await page.locator("#authEmail").fill(user + "@example.test");
      await page.locator("#authPassword").fill(password);
      await page.locator('[data-action="login"]').click();
      await page.locator("#workspace").waitFor();
      if (user === "delegate") {
        await page.locator('[data-action="coadmin-invite"]').waitFor();
        visits.push("co-admin");
      } else {
        await page.locator("#chatInput").waitFor();
        await visit("/app", "#workspace");
        await visit("/app?page=study", "#chatInput");
        await page.locator('[data-action="show-main-menu"]:visible').first().click();
        for (const name of ["schedule","classmates","community","tools","email","grades","profile","study"]) {
          await page.locator('.sidebar [data-page="'+name+'"]:visible').first().click();
          await page.waitForURL(url => url.searchParams.get("page") === name);
          await page.locator('.sidebar[data-sidebar-page="'+name+'"]').first().waitFor({state:"attached"});
          await page.waitForFunction(() => document.querySelector("#workspace")?.innerText.trim().length > 0);
          visits.push("nav:"+name);
        }
        await visit("/grades.html", "#grade-app");
        await visit("/", "#workspace");
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
    assert.deepEqual([...hits], []);
    assert.equal(bundles.size, 8);
  } finally {
    console.log("LEGACY_AUDIT", JSON.stringify({engine,label,visits,hits:[...hits],bundles:bundles.size,errors}));
    await browser.close();
  }
}

withServer(require.resolve("./step03-browser.cjs"), inspect).catch(error => {
  console.error(error.message, error.stack.split("\n").filter(s=>s.includes("legacy-entries.cjs")));
  process.exitCode = 1;
});
