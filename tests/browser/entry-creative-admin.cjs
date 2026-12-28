"use strict";
// Step 33. The step03 fixture provides disposable local users. Playwright
// answers all creator probes and creative jobs without a provider connection.
const assert = require("node:assert/strict");
const { serve, withServer } = require("./step03-browser.cjs");

const settled = page => page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length > 0);

async function notification(page, password) {
  const target = "/app?page=schedule&scheduleItem=synthetic-event";
  const reads = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/schedule/items") reads.push(request.method());
  });
  await page.goto(target);
  await page.fill("#authEmail","student@example.test");
  await page.fill("#authPassword",password);
  await page.click('[data-action="login"]');
  await page.locator("#scheduleManual").waitFor({state:"attached"});
  await page.waitForLoadState("networkidle");
  const signedIn = reads.splice(0);
  await page.goto(target);
  await settled(page);
  await page.waitForLoadState("networkidle");
  assert.deepEqual({signedIn, resumed:reads}, {signedIn:["GET"],resumed:["GET"]});
  console.log("Schedule notification read once after password entry and once on session resume");
}

async function creative(page) {
  const pending = Promise.withResolvers(), writes = [];
  await page.route("**/api/creative**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/creative/capabilities") return route.fulfill({json:{configured:true,video:false}});
    if (path !== "/api/creative") return route.abort();
    if (request.method() === "GET") return route.fulfill({json:{jobs:[]}});
    if (request.method() !== "POST") return route.abort();
    const {prompt,kind,attachments} = request.postDataJSON();
    writes.push({prompt,kind,files:attachments.map(file=>file.fileName)});
    await pending.promise;
    return route.fulfill({json:{job:{id:"local-image",kind,format:"png",prompt,status:"ready",files:[]}}});
  });
  await page.addInitScript(()=>localStorage.setItem("studybridge.tool","images"));
  await page.goto("/app?page=tools");
  await settled(page);
  const upload = name => page.setInputFiles("#creativeFiles",{name,mimeType:"image/png",buffer:Buffer.from("synthetic")});
  await page.fill("#creativePrompt","First image");
  await upload("first.png");
  try {
    await Promise.all([page.waitForRequest(r=>r.method()==="POST" && new URL(r.url()).pathname==="/api/creative"),
      page.click('[data-action="creative-generate"]')]);
    assert.ok(await page.locator('[data-action="creative-generate"]').isDisabled());
    await upload("next.png");
    await page.fill("#creativePrompt","Next image");
  } finally {
    pending.resolve();
  }
  await page.locator('.creative-history-item[data-id="local-image"]').waitFor();
  assert.deepEqual(writes,[{prompt:"First image",kind:"image",files:["first.png"]}]);
  assert.equal(await page.inputValue("#creativePrompt"),"Next image");
  assert.ok(await page.locator(".creative-input").getByText("next.png",{exact:false}).count());
  assert.ok(await page.locator('[data-action="creative-generate"]').isEnabled());
  console.log("One synthetic generation, newer prompt and attachment retained");
}

async function creativeNotes(page) {
  const reads = { notes: 0, jobs: 0, capabilities: 0 }, unexpected = [];
  const image = {id:"still-running",kind:"image",format:"png",prompt:"Background image",files:[]};
  await page.route("**/api/creative**",route=>{
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET" || !["/api/creative", "/api/creative/capabilities"].includes(path)) {
      unexpected.push([route.request().method(), path]);
      return route.abort();
    }
    if (path === "/api/creative/capabilities") {
      reads.capabilities++;
      return route.fulfill({json:{configured:true,video:false}});
    }
    // Initial open and return both show work in progress. A subsequent poll
    // must publish the completed result, without another generation.
    const status = ["generating","checking","ready"][reads.jobs++];
    return route.fulfill({json:{jobs:[{...image,status}]}});
  });
  await page.route("**/api/note-imports",route=>{
    const name = "Visit-" + ++reads.notes + ".pdf";
    return route.fulfill({json:{imports:[{id:"import",name,state:"ready",courseId:"synthetic"}]}});
  });
  const tab = tool=>page.locator('.tools-tabs [data-tool="'+tool+'"]');
  const note = visit=>page.locator("#courseNotesSlot [data-imports]").getByText("Visit-"+visit+".pdf").waitFor();
  const progress = page.locator(".creative-result-status");
  await page.addInitScript(()=>localStorage.setItem("studybridge.tool","notes"));
  await page.goto("/app?page=tools");
  await settled(page);
  await note(1);
  assert.deepEqual(reads,{ notes:1, jobs:0, capabilities:0 });
  await tab("images").click();
  await progress.filter({hasText:/生成中|Generating/}).waitFor();
  await page.fill("#creativePrompt","Keep this draft");
  await tab("notes").click();
  await note(2);
  // Let an already scheduled 2.5s poll expire on the notes tab.
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,3000)));
  assert.deepEqual(reads,{ notes:2, jobs:1, capabilities:1 });
  await tab("images").click();
  await progress.filter({hasText:/检查文件中|Checking files/}).waitFor();
  await page.locator('[data-action="creative-revise"][data-id="still-running"]').waitFor();
  assert.deepEqual(reads,{ notes:2, jobs:3, capabilities:3 });
  assert.deepEqual(unexpected,[]);
  assert.equal(await page.inputValue("#creativePrompt"),"Keep this draft");
  assert.equal(await page.locator('.creative-history-item[data-id="still-running"]').count(),1);
  console.log("Notes one read per visit, hidden creative polls 0, generating → checking → ready with draft intact", reads);
}

async function profile(page) {
  await page.goto("/app?page=profile");
  await settled(page);
  const replies = [];
  await page.route("**/api/me/profile**", async route => {
    const result = await route.fetch();
    const gate = replies.shift();
    gate.accept.resolve();
    await gate.release.promise;
    return route.fulfill({response:result});
  });
  async function submit(name, whileWaiting) {
    const gate = {accept:Promise.withResolvers(),release:Promise.withResolvers()};
    replies.push(gate);
    await page.fill("#profileName",name);
    const saved = page.waitForResponse(r=>new URL(r.url()).pathname==="/api/me/profile");
    const button = await page.waitForSelector('[data-action="save-profile"]');
    await button.click();
    await gate.accept.promise;
    try { await whileWaiting(); }
    finally { gate.release.resolve(); }
    assert.equal((await saved).status(),200);
    await page.waitForFunction(control=>!control.disabled,button);
    await button.dispose();
  }
  await submit("Saved",()=>page.fill("#profileName","Edited later"));
  const name = await page.inputValue("#profileName");
  await submit("Saved again",async()=>{
    await page.click('.side-nav [data-page="schedule"]');
    await page.locator("#scheduleManual").waitFor({state:"attached"});
  });
  assert.deepEqual({name, page:new URL(page.url()).searchParams.get("page")},{name:"Edited later", page:"schedule"});
  console.log("Slow local profile saves preserve the next edit and leave the new page selected");
}

async function admin(page, password) {
  const login = await page.request.post("/api/auth/login?view=workspace",{data:{identifier:"delegate@example.test",password}});
  assert.equal(login.status(),200);
  assert.equal((await login.json()).user.role,"admin");
  const status = [];
  await page.route("**/api/admin/system-status**",route=>{
    const search = new URL(route.request().url()).search;
    status.push(search);
    return route.fulfill({json:{ai:{detail:search ? "Synthetic probe" : "Synthetic overview"}}});
  });
  await page.goto("/app?page=admin&section=system");
  await settled(page);
  assert.deepEqual(status,[""]);
  await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==="/api/admin/system-status"),
    page.click('[data-action="admin-refresh"]')]);
  await page.locator(".busy").waitFor({state:"hidden"});
  assert.deepEqual(status,["","?probe=1"]);
  await page.locator(".status-grid").getByText(/Synthetic probe/).waitFor();
  console.log("Creator refresh uses probe result and never reads status twice");
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium","webkit"].includes(engine));
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  try {
    const errors = [];
    for (const check of [notification, creative, creativeNotes, profile, admin]) {
      const context = await browser.newContext({baseURL,locale:"zh-CN",serviceWorkers:"block",viewport:{width:1440,height:940}});
      await context.route("**/*",route=>{
        const url = new URL(route.request().url());
        if (url.origin !== baseURL || /^\/api\/(creative|admin\/system-status|mailbox)/.test(url.pathname)) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror",error=>errors.push(error));
      try {
        if (check === creative || check === creativeNotes || check === profile) {
          const login = await page.request.post("/api/auth/login?view=workspace",{data:{identifier:"student@example.test",password}});
          assert.equal(login.status(),200);
        }
        await check(page,password);
      } catch (error) { errors.push(error); }
      finally { await context.close(); }
    }
    if (errors.length) throw new AggregateError(errors,"Local browser regression");
  } finally { await browser.close(); }
}

if (process.argv[2] === "--local-server") {
  process.env.ADMIN_EMAILS = "delegate@example.test";
  serve().catch(error=>{ console.error(error); process.exitCode=1; });
} else {
  withServer(__filename,run).catch(error=>{ console.error(error); process.exitCode=1; });
}
