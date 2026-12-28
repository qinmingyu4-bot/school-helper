"use strict";
const assert = require("node:assert/strict");

function frame(locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.borderColor, style.boxShadow, style.outlineStyle];
  });
}

async function check(browser, engine, baseURL, password) {
assert.ok(["chromium", "webkit"].includes(engine));

  const mobile = engine === "webkit";
  const page = await browser.newPage({baseURL, serviceWorkers:"block", locale:"zh-CN",
    ...(mobile ? {viewport:{width:390,height:844}, hasTouch:true, isMobile:true} : {})});
  page.setDefaultTimeout(10000);
  await page.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const activate = target => mobile ? target.tap() : target.click();
  await page.goto("/login");
  const email = page.locator("#authEmail");
  const normal = await frame(email);
  await activate(email);
  await page.keyboard.type("student");
  assert.equal(await email.inputValue(), "student");
  assert.deepEqual(await frame(email), normal);
  await page.keyboard.press("Tab");
  assert.notEqual((await frame(page.locator("#authPassword")))[2], "none");

  const login = await page.request.post("/api/auth/login", {data:{email:"student@example.test",password}});
  assert.equal(login.status(), 200);
  await page.goto("/app?page=study");
  await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
  const input = page.locator("#chatInput");
  const row = page.locator(".composer-light .compose-row");
  const baseline = await frame(row);
  await activate(input);
  await page.keyboard.insertText("继续输入");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("x");
  assert.equal(await input.inputValue(), "继续输x入");
  assert.deepEqual(await frame(row), baseline);
  assert.equal((await frame(input))[2], "none");
  if (!mobile) {
    await page.keyboard.press("Tab");
    assert.notEqual((await frame(page.locator(".compose-row :focus")))[2], "none");
    await page.keyboard.press("Shift+Tab");
    assert.notDeepEqual(await frame(row), baseline);
    await activate(input);
    assert.deepEqual(await frame(row), baseline);
  }
  const quick = page.locator(".quick-prompts button:visible").first();
  if (await quick.isVisible()) {
    await activate(quick);
    assert.deepEqual(await frame(row), baseline);
    assert.equal((await frame(quick))[2], "none");
  }
  console.log(engine, "login, editing and keyboard focus verified");
}
require("./release-browser.cjs").withBrowser(process.argv[2], check).catch(error => { console.error(error); process.exitCode = 1; });
