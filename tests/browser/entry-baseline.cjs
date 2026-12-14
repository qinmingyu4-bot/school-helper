"use strict";
// Step 04. This harness has no public host option and never sends a chat.
const assert = require("node:assert/strict");
const { serve, withServer } = require("./step03-browser.cjs");
const samples = Array.from({length:20}, (_, i) => ({
  id:"sample-"+i, userId:"student", courseId:"general", conversationId:"default",
  kind:"message", role:"user", content:"Worksheet item "+i,
  createdAt:new Date(Date.UTC(2026,0,1,0,i)).toISOString()
}));
const historyPath = "/api/courses/general/messages";
const expected = samples.map(m => m.content);
async function session(request, baseURL, password) {
  const api = await request.newContext({baseURL});
  try {
    const result = await api.post("/api/auth/login?view=workspace", {
      data:{identifier:"student@example.test",password}
    });
    assert.equal(result.status(),200);
    assert.equal((await result.json()).user.id,"student");
    const history = await api.get(historyPath+"?conversationId=default");
    assert.equal(history.status(),200);
    assert.deepEqual((await history.json()).messages.map(m=>m.content),expected);
    return await api.storageState();
  } finally {
    await api.dispose();
  }
}

// Record on the page clock. The menu may conceal a fully rendered workspace.
function observe(expected) {
  const result = window.entrySample = {};
  document.addEventListener("click", event => {
    if (event.target.closest('.side-nav [data-page="study"]')) result.click = performance.now();
  },true);
  function visible(node) {
    return node && node.getClientRects().length && getComputedStyle(node).visibility === "visible";
  }
  function frame() {
    const menu = document.querySelector('.app-shell[data-mobile-view="menu"] .side-nav [data-page="study"]');
    if (visible(menu) && document.querySelector("#workspace[inert]")) result.menu ??= performance.now();
    const box = document.querySelector('#workspace.study-workspace[data-course-id="general"][data-conversation-id="default"]');
    const input = box?.querySelector("#chatInput");
    const rows = box?.querySelectorAll("#messages .message.user > div");
    if (rows?.length === expected.length && rows[rows.length-1].textContent === expected.at(-1)) {
      result.history ??= performance.now();
      if (!box.inert && visible(input) && !input.disabled && !input.readOnly &&
          visible(box.querySelector('[data-action="send-chat"]:enabled')) &&
          !box.querySelector("#messages .course-chat-status")) {
        result.ready = performance.now();
        return;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

async function measure(context, path, cache, engine, round) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const docs = [], errors = [];
  let sessions = 0, histories = 0;
  page.on("pageerror", () => errors.push("script"));
  page.on("response", r => {
    const url = new URL(r.url());
    if (r.request().resourceType()==="document" && r.frame()===page.mainFrame()) docs.push([url.pathname,r.status()]);
    if (url.pathname==="/api/me") sessions++;
    if (url.pathname===historyPath) histories++;
    if (url.pathname.startsWith("/api/") && r.status()>=400) errors.push(r.status());
  });
  // A user can enter from the menu while history is still in flight.
  // Observe that request concurrently so it never gates the first interaction.
  async function enterStudy() {
    await page.goto(path,{waitUntil:"commit"});
    await page.waitForFunction(()=>window.entrySample?.ready || window.entrySample?.menu);
    if (await page.evaluate(()=>Boolean(window.entrySample.menu))) {
      await page.locator('.side-nav [data-page="study"]:visible').first().click();
    }
  }
  const [response] = await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname===historyPath),
    enterStudy()
  ]);
  assert.equal(response.status(),200);
  await page.waitForFunction(()=>window.entrySample.ready &&
    performance.getEntriesByName("studybridge:initial-page-settled").length);
  assert.deepEqual(await page.locator("#messages .message.user > div").allTextContents(),expected);
  assert.deepEqual(errors,[]);
  assert.equal(docs.at(-1)[0],"/app");
  const times = await page.evaluate(()=>{
    const pick = s=>Math.round(performance.getEntriesByName("studybridge:"+s)[0].startTime);
    const {menu,click,history,ready} = window.entrySample;
    return {boot:pick("boot-start"),session:pick("session-settled"),mounted:pick("workspace-mounted"),
      initial:pick("initial-page-settled"),click:click ? Math.round(click) : null,
      menu:menu ? Math.round(menu) : null, history:Math.round(history),
      clickToReady:click ? Math.round(ready-click) : null, ready:Math.round(ready)};
  });
  console.log("SB04 "+JSON.stringify({engine,path,cache,round,docs,sessions,histories,...times}));
  await page.close();
}

async function run(baseURL,password) {
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const storageState = await session(pw.request,baseURL,password);
  if (process.argv[2]==="--fixture") return console.log("Local account and 20 history rows verified");
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium","webkit"].includes(engine));
  // Use a closed proxy for non-loopback requests. Request routing would disable HTTP caching.
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  const device = engine==="webkit" ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} :
    {viewport:{width:1440,height:940}};
  console.log("SB04 engine",engine,browser.version(),device.viewport);
  try {
    const paths = ["/","/app","/app?page=study"];
    for (let round=1;round<=5;round++) {
      for (let k=0;k<paths.length;k++) {
        const path = paths[(k+round-1)%paths.length];
        const context = await browser.newContext({...device,baseURL,storageState,
          locale:"zh-CN",timezoneId:"Asia/Shanghai",serviceWorkers:"block"});
        try {
          await context.addInitScript(observe,expected);
          await measure(context,path,"fresh",engine,round);
          await measure(context,path,"return",engine,round);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}
(process.argv[2]==="--local-server"
  ? serve(Object.fromEntries(samples.map(m=>[m.id,m])))
  : withServer(__filename,run)).catch(error=>{ console.error(error); process.exitCode=1; });
