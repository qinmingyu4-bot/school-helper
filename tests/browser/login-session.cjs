"use strict";
const assert = require("node:assert/strict");

// Only the loopback fixture is allowed. Simulate cookie loss and a second tab
// switching users between the password response and workspace initialization.
async function verifyLogin(browser, baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  for (const scenario of ["normal", "no-cookie", "switched", "blocked-storage"]) {
    const context = await browser.newContext({ baseURL, locale: "zh-CN", serviceWorkers: "block" });
    try {
      if (scenario === "blocked-storage") {
        await context.addInitScript(() => {
          Object.defineProperty(window, "sessionStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
        });
      }
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const errors = [], reads = [], writes = [];
      page.on("pageerror", e => errors.push(e.message));
      let switched = false, sessionReads = 0;
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== baseURL) return route.abort();
        if (url.pathname === "/api/me") sessionReads++;
        if (url.pathname.startsWith("/api/courses")) reads.push(url.pathname);
        if (request.method() === "POST") writes.push(url.pathname);
        if (scenario === "no-cookie" && url.pathname === "/api/auth/login") {
          const result = await route.fetch();
          await context.clearCookies();
          return route.fulfill({ status: result.status(), json: await result.json() });
        }
        if (scenario === "switched" && url.pathname === "/app" && !switched) {
          switched = true;
          const login = await context.request.post("/api/auth/login?view=workspace", {
            data: { identifier: "delegate@example.test", password }
          });
          assert.equal((await login.json()).user.id, "delegate");
        }
        return route.continue();
      });
      await page.goto("/login");
      await page.locator("#authEmail").fill("student@example.test");
      await page.locator("#authPassword").fill(password);
      await page.locator('[data-action="login"]').click();
      if (scenario === "normal" || scenario === "blocked-storage") {
        await page.locator("#workspace #chatInput").waitFor();
        assert.equal(new URL(page.url()).pathname, "/app");
      } else {
        const notice = page.locator(".auth-feedback:visible");
        await notice.waitFor();
        assert.match(await notice.textContent(), scenario === "no-cookie" ? /Cookie/ : /登录状态已变更/);
        assert.equal(await page.locator("#workspace").count(), 0);
        assert.equal(await page.locator('[data-action="login"]').isEnabled(), true);
        assert.deepEqual(reads, []);
        assert.deepEqual(writes, ["/api/auth/login"]);
      }
      assert.equal(sessionReads, scenario === "blocked-storage" ? 2 : 1, scenario);
      assert.equal(writes.filter(p => p === "/api/auth/login").length, 1);
      assert.equal(new URL(page.url()).searchParams.has("confirmLogin"), false);
      if (scenario !== "blocked-storage") {
        assert.equal(await page.evaluate(() => sessionStorage.getItem("studybridge.pending-login")), null);
      }
      assert.deepEqual(errors, []);
      console.log("Login:", scenario, sessionReads, "session reads");
    } finally { await context.close(); }
  }
}

module.exports = { verifyLogin };
if (require.main === module) {
  const { withServer } = require("./step03-browser.cjs");
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  withServer(require.resolve("./step03-browser.cjs"), async (url, password) => {
    const browser = await pw[engine].launch({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1,localhost" } });
    try { await verifyLogin(browser, url, password); }
    finally { await browser.close(); }
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
