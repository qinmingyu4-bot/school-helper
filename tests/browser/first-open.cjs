"use strict";
// Cold navigations only. Each side gets its own release HTML and bundles, the
// same loopback API, fresh browser storage and Playwright routing (no HTTP cache).
const assert = require("node:assert/strict");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));
const { release } = require("./release-files.cjs");
const Model = require(path.resolve("public/office-model"));
const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
const engine = process.argv[2] || "chromium";
const office = ["docs","sheets","slides"];
const targets = ["study","grades","notes",...office,"images","cheatsheet"];
const gradeBundle = "/assets/grade-planner.v1.js";
const project = kind => "office_cold_"+kind;

async function seed(baseURL,password) {
  const api = await pw.request.newContext({baseURL});
  try {
    const auth = await api.post("/api/auth/login?view=workspace",{data:{identifier:"student@example.test",password}});
    assert.equal((await auth.json()).user.id,"student");
    const history = await api.get("/api/courses/general/messages?conversationId=default");
    assert.equal((await history.json()).messages.length,20);
    assert.equal((await api.post("/api/courses",{data:{name:"Calculus"}})).status(),201);
    assert.ok((await (await api.get("/api/grade-planner")).json()).courses.length);
    for (const kind of office) {
      const saved = await api.put("/api/office/"+project(kind),{
        data:{ownerId:"student",kind,name:project(kind),version:0,model:Model.fresh(kind)}
      });
      assert.equal(saved.status(),200);
    }
    return await api.storageState();
  } finally { await api.dispose(); }
}

// Measure the first interactive frame on the page clock. Grades mount their
// own shadow tree after the app's initial-page-settled mark.
function observe({target,selector,tool}) {
  if (location.pathname!=="/app" || window!==window.top) return;
  if (tool) localStorage.setItem("studybridge.tool",target);
  function frame() {
    const grades = target==="grades";
    const scope = grades ? document.querySelector("#grade-module")?.shadowRoot : document;
    const el = scope?.querySelector(selector);
    const r = el?.getBoundingClientRect();
    let usable = r?.width && r.height && !el.matches(":disabled") && !el.readOnly &&
      getComputedStyle(el).visibility==="visible" && !document.querySelector("#workspace[inert], #root > .busy");
    if (usable && grades) usable = [...scope.querySelectorAll('link[rel="stylesheet"]')].every(link=>link.sheet);
    if (usable && target==="study") usable = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
    if (usable) window.firstOpenMs = performance.now();
    else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

async function measure(browser,options,files,build,target,round) {
  const editor = office.includes(target);
  const tool = !["study","grades"].includes(target);
  const selector = editor ? '[data-action="office-library-open"][data-id="'+project(target)+'"]' :
    ({study:"#chatInput", grades:'.gp-course-bar [data-action="rules"]', notes:'#courseNotesSlot [data-note="new-blank"]'})[target] || "#creativePrompt";
  const ctx = await browser.newContext(options);
  const errors = [], served = new Set();
  let gradeRequests = 0;
  try {
    await ctx.addInitScript(observe,{target,selector,tool});
    await ctx.route("**/*",route => {
      const req = route.request(), url = new URL(req.url()), name = url.pathname;
      if (url.origin!==options.baseURL) return route.abort();
      if (!["GET","HEAD"].includes(req.method()) && name!=="/api/me/activity") {
        errors.push("unexpected write: "+name);
        return route.abort();
      }
      if (files.has(name)) { served.add(name); return route.fulfill(files.get(name)); }
      if (name===gradeBundle) gradeRequests++;
      return route.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror",e=>errors.push(e.name+": "+e.message));
    page.on("response",r=>{ if (r.status()>=400) errors.push(r.status()+" "+new URL(r.url()).pathname); });
    await page.goto("/app?page="+(tool ? "tools" : target),{waitUntil:"commit"});
    await page.waitForFunction(()=>window.firstOpenMs>0);
    const control = page.locator(selector);
    if (target==="study") await control.fill("试写 · draft");
    await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
    if (tool) assert.equal(await page.locator('.tools-tabs [aria-pressed="true"]').getAttribute("data-tool"),target);
    if (target==="study") {
      await page.locator('.compose-row [data-action="send-chat"]:enabled').waitFor();
      assert.deepEqual(await page.locator("#messages .message.user > div").allTextContents(),
        Array.from({length:20},(_,i)=>"Worksheet item "+i));
      assert.equal(await control.inputValue(),"试写 · draft");
    } else if (editor) {
      await control.click();
      await page.waitForFunction(kind=>performance.getEntriesByName("studybridge:office:"+kind+":mounted").length,target);
      const name = page.locator("#officeHost [data-name]");
      assert.equal(await name.inputValue(),project(target));
      assert.ok(await name.isEditable());
    } else await control.click({trial:true});
    assert.deepEqual(errors,[]);
    assert.equal(served.size,3);
    assert.equal(gradeRequests,build==="candidate" && target==="grades" ? 1 : 0);
    const timing = await page.evaluate(({target,editor})=>{
      const mark = label=>performance.getEntriesByName("studybridge:"+label)[0].startTime;
      const result = {readyMs:Math.round(window.firstOpenMs),settledMs:Math.round(mark("initial-page-settled"))};
      if (editor) {
        const open = stage=>mark("office:"+target+":"+stage);
        result.editorMs = Math.round(open("mounted")-open("selected"));
        result.bundleMs = Math.round(open("bundle-ready")-open("bundle-start"));
      }
      return result;
    },{target,editor});
    if (target==="study") timing.draftRetained = true;
    console.log("SB20 "+JSON.stringify({engine,round,build,target,...timing,gradeRequests}));
  } catch (error) {
    console.error({engine,round,build,target,errors});
    throw error;
  } finally { await ctx.close(); }
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(process.env.SB_BASE);
  const builds = {base:await release(process.env.SB_BASE),candidate:await release(".")};
  const storageState = await seed(baseURL,password);
  if (engine==="--fixture") return console.log("Local history, course, grades, Office files and both entry bundles checked; no browser run.");
  assert.ok(["chromium","webkit"].includes(engine));
  const device = engine==="webkit" ? {viewport:{width:390,height:844},hasTouch:true,isMobile:true} : {viewport:{width:1440,height:940}};
  const options = {baseURL,storageState,locale:"zh-CN",timezoneId:"Asia/Shanghai",serviceWorkers:"block",...device};
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  try {
    for (let round=1;round<=3;round++) for (const target of targets) {
      for (const build of round%2 ? ["base","candidate"] : ["candidate","base"])
        await measure(browser,options,builds[build],build,target,round);
    }
  } finally { await browser.close(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run)
  .catch(error=>{ console.error(error); process.exitCode=1; });
