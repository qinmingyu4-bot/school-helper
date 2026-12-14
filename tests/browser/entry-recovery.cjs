"use strict";
// Step 04 diagnostics. Fixed, disposable loopback server with no external credentials.
// No chat is sent, and no page contents, URL parameters, or cookies are logged.
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { withServer } = require("./step03-browser.cjs");
const study = "/app?page=study";
const paths = {
  session:"/api/me", courses:"/api/courses", history:"/api/courses/general/messages",
  jobs:"/api/courses/general/study-jobs", schedule:"/api/schedule/items"
};
const draft = "试写 · Keep this unfinished draft";
const evidence = [];
function record(scenario, data) {
  const row = {scenario,...data};
  evidence.push(row);
  console.log("SB04R "+JSON.stringify(row));
}
async function login(api,password) {
  const r = await api.post("/api/auth/login?view=workspace",
    {data:{identifier:"student@example.test",password}});
  assert.equal(r.status(),200);
  assert.equal((await r.json()).user.id,"student");
  const history = await api.get(paths.history+"?conversationId=default");
  assert.equal(history.status(),200);
  assert.equal((await history.json()).messages.length,20);
}
function inspect() {
  const q = s => document.querySelector(s);
  const shown = el => !!(el?.getClientRects().length && getComputedStyle(el).visibility!=="hidden");
  const at = name => Math.round(performance.getEntriesByName("studybridge:"+name)[0]?.startTime || 0);
  const input = q("#chatInput");
  return {
    ms:Math.round(performance.now()),session:at("session-settled"),mounted:at("workspace-mounted"),
    settled:at("initial-page-settled"),menu:!!q("#workspace[inert]"),
    login:shown(q("#authEmail")), refresh:shown(q('.auth-shell button[onclick*="reload"]')),
    input:shown(input) && !input.disabled && !input.readOnly && !q("#workspace[inert]"),
    history:document.querySelectorAll("#messages .message.user").length,
    pending:shown(q("#messages .course-chat-status")), retry:shown(q('[data-action="retry-study"]')),
    checking:shown(q("[data-study-status]")), statusRetry:shown(q('[data-action="retry-study-status"]')),
    send:shown(q('[data-action="send-chat"]:enabled')) && !q("#workspace[inert]")
  };
}
async function ready(page) {
  await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length &&
    document.querySelector('#workspace[data-course-id="general"]:not([inert]) [data-action="send-chat"]:enabled') &&
    document.querySelectorAll("#messages .message.user").length===20);
  const view = await page.evaluate(inspect);
  assert.ok(view.send && view.input && !view.pending && !view.login);
  assert.deepEqual(await page.locator("#messages .message.user > div").allTextContents(),
    Array.from({length:20},(_,n)=>"Worksheet item "+n));
  return view;
}
async function enter(page) {
  await page.goto(study,{waitUntil:"domcontentloaded"});
  return ready(page);
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const api = await pw.request.newContext({baseURL});
  let storageState;
  try {
    await login(api,password);
    storageState = await api.storageState();
  } finally { await api.dispose(); }
  if (process.argv[2]==="--fixture") return console.log("Isolated account and history checked");
  const engine = process.argv[2];
  assert.ok(["chromium","webkit"].includes(engine));
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  const mobile = engine==="webkit";
  const device = mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} :
    {viewport:{width:1440,height:940}};
  async function isolated(test, options={}) {
    const context = await browser.newContext({baseURL,storageState,locale:"zh-CN",
      timezoneId:"Asia/Shanghai",serviceWorkers:"block",...device,...options});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const docs=[],errors=[],counts={};
      page.on("pageerror",()=>errors.push("script"));
      page.on("request",req=>{
        const url = new URL(req.url());
        if (url.origin!==baseURL && /^https?:$/.test(url.protocol)) errors.push("external");
        if (req.method()==="POST" && /\/(chat|study-jobs)(\/|$)/.test(url.pathname)) errors.push("chat");
        if (req.isNavigationRequest() && req.resourceType()==="document") docs.push(url.pathname);
        for (const [key,path] of Object.entries(paths)) if (url.pathname===path) counts[key]=(counts[key]||0)+1;
      });
      await test(page,docs,counts);
      assert.deepEqual(errors,[]);
    } finally { await context.close(); }
  }

  try {
    await isolated(async (page,docs)=>{
      await page.goto("/");
      await page.locator("#hero-title").waitFor();
      await page.goto(study);
      await page.locator("#authEmail").waitFor();
      assert.equal(new URL(page.url()).pathname,"/login");
      assert.equal(new URL(page.url()).searchParams.get("page"),"study");
      assert.equal(await page.locator("#messages .message").count(),0);
      record("visitor",{engine,docs});
    },{storageState:undefined});

    await isolated(async (page,docs)=>{
      await login(page.request,password);
      assert.equal((await page.request.post("/api/auth/logout")).status(),200);
      await page.goto(study);
      await page.locator("#authEmail").fill("student@example.test");
      await page.locator("#authPassword").fill(password);
      assert.equal(await page.locator("#messages .message").count(),0);
      await page.locator('[data-action="login"]').click();
      await page.locator('#workspace:not([inert]) #chatInput').waitFor();
      await page.waitForFunction(()=>document.querySelectorAll("#messages .message.user").length===20);
      record("sign-in-again",{engine,docs,rows:await page.locator("#messages .message.user").count()});
    },{storageState:undefined});

    if (mobile) for (const [width,height] of [[820,1180],[1180,820]]) {
      await isolated(async(page,docs,counts)=>{
        const view=await enter(page);
        record("tablet-direct",{engine,width,height,docs,counts,view});
      },{viewport:{width,height}});
    }
    // The mobile landing must not open the previous workspace behind its menu.
    if (mobile) for (const route of ["/app",study]) for (let round=1;round<=3;round++) {
      await isolated(async(page,docs,counts)=>{
        const previous=await page.context().newPage();
        await previous.goto("/app?page=schedule");
        await previous.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
        assert.equal(await previous.evaluate(()=>localStorage.getItem("studybridge.page")),"schedule");
        await previous.close();
        await page.goto(route);
        await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
        const before=await page.evaluate(inspect);
        const pre={...counts};
        assert.equal(before.menu,route==="/app");
        if (before.menu) {
          assert.equal(await page.evaluate(()=>localStorage.getItem("studybridge.page")),"schedule");
          assert.equal(await page.locator("#chatInput, #scheduleCalendarView").count(),0);
          assert.deepEqual([pre.courses||0,pre.history||0,pre.jobs||0],[0,0,0]);
          await page.locator('.side-nav [data-page="study"]:visible').first().click();
        }
        const view=await ready(page);
        await page.waitForFunction(()=>performance.getEntriesByType("resource")
          .filter(e=>new URL(e.name).pathname==="/api/schedule/items").length>=1);
        assert.deepEqual([counts.session,counts.courses,counts.history,counts.jobs,counts.schedule],[1,1,1,1,1]);
        assert.deepEqual(docs,["/app"]);
        record("after-schedule",{engine,round,direct:route===study,docs,pre,counts,before,view});
      });
    }

    if (mobile) {
      // Seed only the previous tab's saved destination. Unread indicators and
      // the notification stream remain allowed, full lists and chats do not.
      for (const saved of ["classmates","email","study"]) for (const route of ["/app",study]) {
        await isolated(async(page,docs,counts)=>{
          let lists=0;
          page.on("request",request=>{
            const path=new URL(request.url()).pathname;
            if (path==="/api/classmates" || path==="/api/mailbox" ||
              /^\/api\/classmates\/[^/]+\/messages$/.test(path)) lists++;
          });
          const [preview]=await Promise.all([
            page.waitForResponse(r=>new URL(r.url()).pathname===paths.schedule),
            page.goto(route,{waitUntil:"domcontentloaded"})
          ]);
          assert.equal(preview.request().method(),"GET");
          assert.equal(preview.status(),200);
          await preview.finished();
          await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
          const before=await page.evaluate(inspect);
          const pre={...counts};
          assert.equal(before.menu,route==="/app");
          if (before.menu) {
            assert.equal(await page.evaluate(()=>localStorage.getItem("studybridge.page")),saved);
            assert.equal(await page.locator("#chatInput, #scheduleCalendarView").count(),0);
            assert.equal(new URL(page.url()).searchParams.has("page"),false);
            assert.deepEqual([pre.courses||0,pre.history||0,pre.jobs||0,pre.schedule],[0,0,0,1]);
            await page.locator('.side-nav [data-page="study"]:visible').first().click();
          }
          const view=await ready(page);
          assert.equal(lists,0);
          assert.deepEqual(docs,["/app"]);
          assert.deepEqual([counts.session,counts.courses,counts.history,counts.jobs,counts.schedule],[1,1,1,1,1]);
          record("saved-mobile-entry",{engine,saved,direct:route===study,docs,pre,counts,lists,before,view});
        },{storageState:{...storageState,origins:[{origin:baseURL,
          localStorage:[{name:"studybridge.page",value:saved}]}]}});
      }

      // Hold the first preview until after a tap. A single synthetic deadline
      // proves the next view received the held response, even on a slow network.
      for (const target of ["study","schedule"]) {
        await isolated(async(page,docs,counts)=>{
          let release;
          const gate=new Promise(resolve=>{release=resolve;});
          const title="Mobile preview fixture";
          const item={id:"preview",docId:"preview",courseId:"general",title,kind:"DDL",
            startsAt:new Date(Date.now()+48*3600000).toISOString().slice(0,16)};
          await page.route(u=>u.pathname===paths.schedule,async route=>{
            await gate;
            await route.fulfill({json:{items:[item],courses:[]}});
          },{times:1});
          try {
            const [request]=await Promise.all([
              page.waitForRequest(r=>new URL(r.url()).pathname===paths.schedule),
              page.goto("/app",{waitUntil:"domcontentloaded"})
            ]);
            assert.equal(request.method(),"GET");
            await page.locator('.side-nav [data-page="'+target+'"]:visible').first().click();
            if (target==="study") {
              await ready(page);
              await page.locator("#chatInput").fill(draft);
            } else {
              await page.locator("#workspace:not([inert]) #scheduleCalendarView").waitFor();
            }
            assert.equal(counts.schedule,1);
            release();
            const detail=target==="study" ? ".study-workspace .deadline-banner" : "#scheduleNext";
            await page.locator(detail).filter({hasText:title}).waitFor({state:"attached"});
            if (target==="study") assert.equal(await page.inputValue("#chatInput"),draft);
            else assert.deepEqual([counts.courses||0,counts.history||0,counts.jobs||0],[0,0,0]);
            assert.equal(counts.schedule,1);
            assert.deepEqual(docs,["/app"]);
            record("pending-menu-preview",{engine,target,docs,counts});
          } finally { release(); }
        });
      }
    }

    // Status recovery must only read the current thread. A 200 with invalid
    // data is not proof that the student has no background job.
    await isolated(async(page,docs,counts)=>{
      const input=page.locator("#chatInput");
      const retry=page.locator('[data-action="retry-study-status"]:enabled');
      const send=page.locator('[data-action="send-chat"]');
      const expected=Array.from({length:20},(_,n)=>"Worksheet item "+n);
      const isStatus=req=>new URL(req.url()).pathname===paths.jobs;
      const queries=[];
      let writes=0,release;
      const gate=new Promise(resolve=>{release=resolve;});
      await page.route(u=>u.pathname.startsWith("/api/courses/"),async route=>{
        const req=route.request();
        if (req.method()!=="GET") { writes++; return route.abort(); }
        if (!isStatus(req)) return route.continue();
        queries.push(new URL(req.url()).searchParams.get("conversationId"));
        const n=queries.length;
        if (n===1) return route.fulfill({status:503,json:{error:"Temporary failure"}});
        if (n===2) {
          await gate;
          return route.fulfill({status:200,json:{jobs:{}}});
        }
        return route.fulfill({status:200,json:{jobs:[]}});
      });
      const checkBlocked=async attempts=>{
        await retry.waitFor({state:"visible"});
        assert.ok(await send.isDisabled());
        assert.ok(await input.isEditable());
        assert.deepEqual(await page.locator("#messages .message.user > div").allTextContents(),expected);
        assert.deepEqual([counts.courses,counts.history,counts.jobs,writes],[1,1,attempts,0]);
      };
      try {
        await page.goto(study,{waitUntil:"domcontentloaded"});
        await checkBlocked(1);
        await input.fill(draft);
        await input.press("Enter");
        assert.equal(await input.inputValue(),draft);
        const [second]=await Promise.all([
          page.waitForRequest(isStatus),
          // Two attempts in the same event turn, without a locator auto-wait
          // turning the second click into a separate retry after the failure.
          retry.evaluate(button=>{button.click();button.click();})
        ]);
        assert.equal(second.method(),"GET");
        assert.ok(await send.isDisabled());
        assert.deepEqual([counts.jobs,writes],[2,0]);
        const malformed=page.waitForResponse(r=>r.request()===second);
        release();
        await (await malformed).finished();
        await checkBlocked(2);
        assert.equal(await input.inputValue(),draft);
        await retry.click();
        const view=await ready(page);
        const retained=(await input.inputValue())===draft;
        assert.ok(retained);
        assert.equal(await retry.count(),0);
        assert.deepEqual(queries,["default","default","default"]);
        assert.deepEqual([counts.courses,counts.history,counts.jobs,writes],[1,1,3,0]);
        assert.deepEqual(docs,["/app"]);
        record("status-only-retry",{engine,docs,counts,writes,retained,view});
      } finally { release(); }
    });

    // Hold one read at a time. No blocked request is sent to a provider.
    for (const key of ["session","courses","history","jobs","schedule"]) {
      await isolated(async(page,docs,counts)=>{
        let started,release;
        const intercepted=new Promise(resolve=>{started=resolve;});
        const gate=new Promise(resolve=>{release=resolve;});
        await page.route(url=>url.pathname===paths[key],async route=>{
          started(); await gate; await route.continue().catch(()=>{});
        },{times:1});
        try {
          const request=page.waitForRequest(r=>new URL(r.url()).pathname===paths[key]);
          await Promise.all([request,page.goto(study,{waitUntil:"domcontentloaded"})]);
          await intercepted;
          await delay(2200);
          const early=await page.evaluate(inspect);
          if (["courses","history","jobs"].includes(key)) await page.locator("#chatInput").fill(draft);
          await delay(8500);
          const late=await page.evaluate(inspect);
          release();
          if (key==="session") {
            assert.ok(late.refresh);
            await page.locator('.auth-shell button[onclick*="reload"]').click();
          } else if (key==="courses" || key==="history") {
            assert.ok(late.retry && !late.send && late.input);
            await page.locator('[data-action="retry-study"]').click();
          } else if (key==="jobs") {
            assert.ok(early.checking && !early.statusRetry && early.input && !early.send);
            assert.ok(late.statusRetry && !late.send && !late.retry && late.input && late.history===20);
            await page.locator('[data-action="retry-study-status"]').click();
          } else assert.ok(late.send && late.history===20);
          const recovered=await ready(page);
          const retained=["courses","history","jobs"].includes(key) ? (await page.inputValue("#chatInput"))===draft : null;
          assert.notEqual(retained,false);
          if (key==="jobs") assert.deepEqual([counts.courses,counts.history,counts.jobs],[1,1,2]);
          record("slow-read",{engine,key,early,late,recovered,docs,counts,retained});
        } finally { release(); }
      });
    }
    await isolated(async(page,docs,counts)=>{
      await page.route(u=>u.pathname===paths.history,r=>r.abort("failed"),{times:1});
      await page.goto(study);
      await page.locator('[data-action="retry-study"]').waitFor();
      await page.locator("#chatInput").fill(draft);
      await page.locator('[data-action="retry-study"]').click();
      const view=await ready(page);
      record("history-retry",{engine,docs,counts,view,retained:(await page.inputValue("#chatInput"))===draft});
    });
    await isolated(async(page,docs,counts)=>{
      await enter(page);
      await page.locator("#chatInput").fill(draft);
      await page.context().setOffline(true);
      await page.context().setOffline(false);
      await ready(page);
      record("reconnect",{engine,docs,counts,retained:(await page.inputValue("#chatInput"))===draft});
    });
    // Observe a real back navigation. A new document and BFCache are separate results.
    await isolated(async(page,docs,counts)=>{
      await page.addInitScript(()=>addEventListener("pageshow",e=>{window.restoredFromCache=e.persisted;}));
      await enter(page);
      await page.goto("/landing.html");
      await page.locator("#hero-title").waitFor();
      await page.goBack({waitUntil:"commit"});
      const view=await ready(page);
      record("back",{engine,docs,counts,persisted:await page.evaluate(()=>window.restoredFromCache===true),view});
    });
    // Keep reload last: an absent draft is a release blocker. Recheck within a fixed batch.
    for (let round=1;round<=3;round++) {
      await isolated(async(page,docs,counts)=>{
        await enter(page);
        await page.locator("#chatInput").fill(draft);
        assert.equal(await page.inputValue("#chatInput"),draft);
        if (mobile) {
          await page.locator('[data-mobile-action="study-panel"]:visible').first().click();
          await page.locator('.mobile-study-bar [data-mobile-action="menu"]:visible').first().click();
          await page.locator('.side-nav [data-page="study"]:visible').first().click();
          await ready(page);
        }
        const before=(await page.inputValue("#chatInput"))===draft;
        await page.reload({waitUntil:"domcontentloaded"});
        const view=await ready(page);
        const retained=(await page.inputValue("#chatInput"))===draft;
        record("reload",{engine,round,menuRoundTrip:mobile,before,retained,docs,counts,view});
      });
    }
    const holds = evidence.filter(row=>row.before===false || row.retained===false);
    console.log("SB04_RESULT "+JSON.stringify({engine,observations:evidence.length,blocked:holds.length}));
    assert.equal(holds.length,0,"HOLD: unsent draft not preserved. Stop before any release.");
  } finally { await browser.close(); }
}
withServer(require.resolve("./entry-baseline.cjs"),run).catch(err=>{console.error(err);process.exitCode=1;});
