"use strict";
// Run from the checkout root with SB_BASE pointing at the pre-refactor checkout.
// The backend, user records and Playwright build are the same on both sides.
const assert = require("node:assert/strict");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));
const { createStaticAssets } = require(path.resolve("lib/static-assets.js"));
const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
const engine = process.argv[2] || "chromium";
const sizes = [
  ["desktop",1440,940], ["phone",390,844], ["tablet-landscape",1180,820], ["split",650,820]
];
const controls = {
  study: ["#chatInput", '.compose-row [data-action="send-chat"]', '.compose-row [data-action="pick-chat-file"]',
    "#studyThinkingEffort", '.compose-row [data-action="study-voice"]'],
  schedule: ['.schedule-page-actions [data-action="daily-open"]', "#scheduleManual > summary"],
  classmates: ["#classmateSbId", '[data-action="add-classmate"]'],
  tools: ['.tools-tabs [data-tool="notes"]', '.tools-tabs [data-tool="docs"]'],
  admin: ["#coAdminPlusEmail", '[data-action="coadmin-invite"]', '[data-action="coadmin-upgrade"]']
};

async function baseline() {
  assert.ok(process.env.SB_BASE, "SB_BASE must contain the baseline checkout");
  const assets = createStaticAssets(path.resolve(process.env.SB_BASE,"public"), {
    ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"application/javascript; charset=utf-8"
  });
  await assets.prepare();
  const files = new Map();
  async function add(name) {
    const response = {};
    await assets.send({method:"GET",headers:{}}, {
      writeHead(status,headers) { assert.equal(status,200); response.contentType = headers["content-type"]; },
      end(body) { response.body = body; }
    }, name, new URL(name, "http://localhost"));
    files.set(name === "/index.html" ? "/app" : name, response);
  }
  await add("/index.html");
  for (const bundle of files.get("/app").body.toString().match(/\/assets\/app\.[a-f0-9]{24}\.(?:js|css)/g) || []) await add(bundle);
  assert.equal(files.size,3,"Baseline must contain the HTML and both app bundles");
  return files;
}

async function login(api,id,password) {
  const result = await api.post("/api/auth/login?view=workspace", {data:{identifier:id+"@example.test",password}});
  assert.equal(result.status(),200);
  assert.equal((await result.json()).user.id,id);
}

async function grantLocalPlus(delegate) {
  const {actorId,csrfToken,quota} = await (await delegate.get("/api/admin/invites")).json();
  assert.equal(actorId,"delegate");
  const result = await delegate.post("/api/admin/plus-grants", {
    headers:{"x-csrf-token":csrfToken}, data:{actorId,month:quota.month,email:"student@example.test"}
  });
  assert.equal(result.status(),200);
  assert.equal((await result.json()).changed,true);
}

async function frame(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function inspect(page, area) {
  await frame(page);
  const result = {};
  for (const selector of controls[area]) {
    const locator = page.locator(selector);
    await locator.waitFor();
    // Secondary controls may be below the fold. The composer must already fit.
    if (area !== "study") await locator.click({trial:true});
    const item = await locator.evaluate(node => {
      const r = node.getBoundingClientRect(), style = getComputedStyle(node);
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      return {
        hit:node.contains(document.elementFromPoint(cx,cy)) && !node.closest("[inert]") && !node.matches(":disabled"),
        fits:r.left >= -1 && r.top >= -1 && r.right <= innerWidth+1 && r.bottom <= innerHeight+1,
        box:[r.width,r.height,r.left,r.top],
        style:[style.display,style.fontSize,style.fontWeight,style.padding,style.borderRadius,style.color],
        label:node.getAttribute("aria-label") || node.innerText.trim()
      };
    });
    assert.ok(item.hit, selector+" center is obscured or disabled: "+item.box);
    if (area === "study") assert.ok(item.fits,selector+" clipped: "+item.box);
    result[selector] = item;
  }
  return result;
}

async function capture(browser,config,files) {
  const {baseURL,storageState,name,width,height,locale,mode,tier} = config;
  const context = await browser.newContext({
    baseURL,storageState,locale,viewport:{width,height},hasTouch:name!=="desktop",
    isMobile:name!=="desktop",reducedMotion:"reduce",serviceWorkers:"block",timezoneId:"Asia/Shanghai"
  });
  try {
    const errors = [], snapshots = {}, served = new Set();
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (files?.has(url.pathname)) {
        served.add(url.pathname);
        return route.fulfill(files.get(url.pathname));
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", e => errors.push(e.name+": "+e.message));
    for (const area of tier === "delegate" ? ["admin"] : ["schedule","classmates","tools","study"]) {
      await page.goto("/app?page="+area,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
      if (files) assert.equal(served.size,files.size);
      if (mode==="dark") await page.locator("html[data-sb-mode=dark]").waitFor({state:"attached"});
      assert.equal(await page.locator("html").getAttribute("data-sb-mode"),mode==="dark" ? "dark" : null);
      assert.equal(await page.locator("html").getAttribute("lang"),locale==="zh-CN" ? "zh-CN" : "en");
      if (area==="admin") assert.equal(await page.locator("#inviteRole").count(),0);
      if (area==="study") {
        await page.locator('.compose-row [data-action="send-chat"]:enabled').waitFor();
        assert.equal(await page.locator("#studyThinkingEffort option:disabled").count(),tier==="plus" ? 0 : 2);
        await page.locator("#chatInput").fill("StudyBridge draft");
      }
      snapshots[area] = await inspect(page,area);
      if (area==="study" && name==="phone") {
        // Approximate a keyboard by shrinking the viewport. No real IME is opened.
        await page.setViewportSize({width,height:540});
        snapshots.keyboard = await inspect(page,area);
        assert.equal(await page.locator("#chatInput").inputValue(),"StudyBridge draft");
        assert.equal(await page.evaluate(() => document.activeElement?.id),"chatInput");
      }
    }
    assert.deepEqual(errors,[]);
    return snapshots;
  } finally { await context.close(); }
}

function compare(before,after) {
  for (const [area,items] of Object.entries(before)) {
    for (const [selector,item] of Object.entries(items)) {
      const next = after[area][selector], label = area+" "+selector;
      assert.equal(next.label,item.label,label);
      assert.deepEqual(next.style,item.style,label);
      // Secondary pages can scroll. Compare dimensions there, plus x/y on the composer.
      const count = area==="study" || area==="keyboard" ? 4 : 2;
      assert.ok(item.box.slice(0,count).every((v,i) => Math.abs(next.box[i]-v)<=2),
        label+" geometry changed: "+item.box+" -> "+next.box);
    }
  }
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  const files = await baseline();
  const student = await pw.request.newContext({baseURL});
  const delegate = await pw.request.newContext({baseURL});
  let browser;
  try {
    await login(student,"student",password);
    await login(delegate,"delegate",password);
    if (engine!=="--fixture") {
      assert.ok(["chromium","webkit"].includes(engine));
      browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
    }
    for (const tier of ["standard","plus","delegate"]) {
      if (tier==="plus") await grantLocalPlus(delegate);
      const api = tier==="delegate" ? delegate : student;
      const {user} = await (await api.get("/api/me?view=workspace")).json();
      assert.equal(tier==="delegate" ? user.role : user.membershipTier,tier==="delegate" ? "co-admin" : tier);
      const storageState = await api.storageState();
      for (const [i,[name,width,height]] of sizes.entries()) {
        const locale = (i%2===0) !== (tier==="plus") ? "zh-CN" : "en-US";
        const mode = (i<2) !== (tier==="plus") ? "light" : "dark";
        const appearance = await api.put("/api/me/appearance",{data:{theme:"default",mode}});
        assert.equal(appearance.status(),200);
        assert.equal((await appearance.json()).appearance.mode || "light",mode);
        if (!browser) continue;
        const config = {baseURL,storageState,name,width,height,locale,mode,tier};
        console.log(engine,tier,name,locale,mode);
        const before = await capture(browser,config,files);
        const after = await capture(browser,config,null);
        compare(before,after);
      }
    }
    console.log(browser ? "36 page pairs and two focused phone resize pairs passed" :
      "Baseline bundles and isolated accounts verified; browser was not run");
  } finally {
    await browser?.close();
    await student.dispose();
    await delegate.dispose();
  }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run)
  .catch(error => { console.error(error); process.exitCode=1; });
