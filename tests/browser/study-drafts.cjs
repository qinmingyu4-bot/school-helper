"use strict";
// Step 04C. Only the local fixture handles account actions. Playwright intercepts
// chat submissions before they reach even that server. No real accounts or AI.
const assert = require("node:assert/strict");
const path = require("node:path");
const fixture = path.resolve("tests/browser/step03-browser.cjs");
const { withServer } = require(fixture);
const study = "/app?page=study";
const initial = "草稿 · First line\n第二行 123";
const input = "#chatInput";
const send = '[data-action="send-chat"]:enabled';
const endpoint = "/api/courses/general/chat";

async function signIn(request, password, id = "student") {
  const r = await request.post("/api/auth/login?view=workspace", {
    data:{identifier:id+"@example.test",password}
  });
  assert.equal(r.status(),200);
  assert.equal((await r.json()).user.id,id);
  const me = await request.get("/api/me?view=workspace");
  assert.equal((await me.json()).user.id,id);
}

async function checkDraft(page, expected, reload = true) {
  if (reload) await page.reload({waitUntil:"domcontentloaded"});
  else await page.goto(study,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length > 0);
  await page.locator('#workspace[data-course-id="general"]:not([inert]) '+send).waitFor();
  assert.ok(await page.locator(input).isEditable());
  assert.equal(await page.inputValue(input),expected);
}

async function sendOnce(page, status) {
  const [reply] = await Promise.all([
    page.waitForResponse(r=>r.request().method()==="POST" && new URL(r.url()).pathname===endpoint),
    page.locator(send).click()
  ]);
  assert.equal(reply.status(),status);
  await page.locator(send).waitFor();
}

function response(text) {
  return [
    {id:"draft-question",role:"user",content:text},
    {id:"draft-reply",role:"assistant",content:"Local reply received"}
  ];
}

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const api = await pw.request.newContext({baseURL});
  let storageState;
  try {
    await signIn(api,password);
    storageState = await api.storageState();
    await signIn(api,password,"delegate");
    assert.equal((await api.post("/api/auth/logout")).status(),200);
    assert.equal((await api.get("/api/me")).status(),401);
    assert.equal((await api.get("/api/me",{headers:{cookie:storageState.cookies.map(c=>c.name+"="+c.value).join("; ")}})).status(),200);
  } finally { await api.dispose(); }
  const engine = process.argv[2];
  if (engine==="--fixture") return console.log("04C local accounts, independent sessions and sign-out verified");
  assert.ok(["chromium","webkit"].includes(engine));
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  const mobile = engine==="webkit";
  const device = mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} :
    {viewport:{width:1440,height:940}};
  async function scenario(label, exercise, mockChat, expectedSends=0, expectedFiles=0) {
    const context = await browser.newContext({baseURL,storageState,serviceWorkers:"block",
      locale:"zh-CN",timezoneId:"Asia/Shanghai",...device});
    try {
      const page = await context.newPage();
      const errors = [];
      let sends = 0;
      page.setDefaultTimeout(15000);
      page.on("pageerror",e=>errors.push(e.name));
      await context.route("**/*",async route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.origin!==baseURL) return route.abort();
        if (req.method()==="POST" && url.pathname===endpoint && mockChat && ++sends<=expectedSends) {
          const body=req.postDataJSON();
          if (body.message!==initial || body.attachments?.length!==expectedFiles) {
            errors.push("Unexpected draft submission");
            return route.abort();
          }
          return mockChat(route,sends);
        }
        if (req.method()==="POST" && /\/(chat|study-jobs|documents|attachments|uploads)(\/|$)/.test(url.pathname)) {
          errors.push("Unexpected submission or file transfer");
          return route.abort();
        }
        return route.continue();
      });
      await checkDraft(page,"",false);
      await page.locator(input).fill(initial);
      await checkDraft(page,initial);
      await exercise(page);
      assert.equal(sends,expectedSends);
      assert.deepEqual(errors,[]);
      console.log("04C PASS",engine,label);
    } finally { await context.close(); }
  }
  try {
    await scenario("different account in the same tab",async page=>{
      await signIn(page.request,password,"delegate");
      await checkDraft(page,"");
      const other="A separate owner's draft";
      await page.locator(input).fill(other);
      await checkDraft(page,other);
      await signIn(page.request,password);
      await page.reload({waitUntil:"domcontentloaded"});
      await page.locator(send).waitFor();
      assert.notEqual(await page.inputValue(input),other);
    });

    await scenario("attachment must be selected again",async page=>{
      const file = {name:"synthetic-worksheet.txt",mimeType:"text/plain",buffer:Buffer.from("synthetic attachment body")};
      await page.locator("#chatFile").setInputFiles(file);
      await page.locator('.upload-pill [data-action="remove-chat-file"]').waitFor();
      await checkDraft(page,initial);
      await page.locator("[data-study-draft-files]").first().waitFor();
      assert.equal(await page.locator(".upload-pill").count(),0);
      assert.equal(await page.locator("#chatFile").evaluate(el=>el.files.length),0);
    });

    await scenario("failed send retained, SSE success cleared",async page=>{
      await sendOnce(page,503);
      await page.waitForFunction(text=>document.querySelector("#chatInput")?.value===text,initial);
      await checkDraft(page,initial);
      await sendOnce(page,200);
      await page.locator("#messages .message.ai").filter({hasText:"Local reply received"}).waitFor();
      assert.equal(await page.inputValue(input),"");
      await checkDraft(page,"");
    },(route,n)=>{
      if (n===1) return route.fulfill({status:503,json:{error:"Synthetic service interruption"}});
      const messages=response(initial);
      const event=(name,data)=>"event: "+name+"\ndata: "+JSON.stringify(data)+"\n\n";
      return route.fulfill({status:200,contentType:"text/event-stream",
        body:event("start",{message:messages[0]})+event("done",{messages})});
    },2);

    const failed=Promise.withResolvers();
    await scenario("old attachment never added to a newer draft on failure",async page=>{
      const next="New question without the old attachment";
      await page.locator("#chatFile").setInputFiles({name:"older.txt",mimeType:"text/plain",buffer:Buffer.from("fixture")});
      await page.locator('.upload-pill [data-action="remove-chat-file"]').waitFor();
      try {
        const posted=page.waitForRequest(r=>r.method()==="POST" && new URL(r.url()).pathname===endpoint);
        await page.locator(send).click();
        await posted;
        await page.locator(input).fill(next);
      } finally { failed.resolve(); }
      await page.locator(send).waitFor();
      assert.equal(await page.inputValue(input),next);
      assert.equal(await page.locator(".upload-pill").count(),0);
      await checkDraft(page,next);
      assert.equal(await page.locator("[data-study-draft-files]:visible").count(),0);
    },async route=>{
      await failed.promise;
      await route.fulfill({status:503,json:{error:"Synthetic service interruption"}});
    },1,1);

    await scenario("failed submission restores the original file reference and text",async page=>{
      await page.route(u=>u.pathname.endsWith("/file-library"),route=>route.fulfill({
        json:{files:[{number:7,name:"prior.txt",excerpt:"Synthetic file"}]}
      }));
      await checkDraft(page,initial);
      await page.locator(".chat-file-library summary").click();
      await page.locator('[data-file-number="7"]').click();
      const chip=page.locator('[data-action="remove-file-reference"][data-number="7"]');
      await chip.waitFor();
      await sendOnce(page,503);
      await chip.waitFor();
      assert.equal(await page.inputValue(input),initial);
      await checkDraft(page,initial);
      await page.locator("[data-study-draft-files]").first().waitFor();
      assert.equal(await chip.count(),0);
    },route=>route.fulfill({status:503,json:{error:"Synthetic service interruption"}}),1);

    const gate=Promise.withResolvers();
    await scenario("a newer draft survives an earlier completion",async page=>{
      const next="This is a new question";
      try {
        const posted=page.waitForRequest(r=>r.method()==="POST" && new URL(r.url()).pathname===endpoint);
        await page.locator(send).click();
        await posted;
        await page.locator(input).fill(next);
      } finally { gate.resolve(); }
      await page.locator("#messages .message.ai").filter({hasText:"Local reply received"}).waitFor();
      await page.locator(send).waitFor();
      assert.equal(await page.inputValue(input),next);
      await checkDraft(page,next);
    },async route=>{
      await gate.promise;
      await route.fulfill({status:200,json:{messages:response(initial)}});
    },1);

    // Sign-out invalidates this shared synthetic session, so run it last.
    await scenario("explicit sign-out clears the draft",async page=>{
      if (mobile) {
        await page.locator('[data-mobile-action="study-panel"]:visible').first().click();
        await page.locator('.mobile-study-bar [data-mobile-action="menu"]:visible').first().click();
      }
      await page.locator('[data-action="settings"]:visible').first().click();
      const dialog=page.locator(".settings-dialog[open]");
      await dialog.waitFor();
      if (await dialog.locator(".settings-back").isVisible()) await dialog.locator(".settings-back").click();
      await dialog.locator(".settings-logout").click();
      await page.waitForURL(url=>url.pathname==="/login");
      assert.equal((await page.request.get("/api/me")).status(),401);
      await signIn(page.request,password);
      await checkDraft(page,"",false);
    });
  } finally { await browser.close(); }
}

withServer(fixture,run).catch(error=>{ console.error(error); process.exitCode=1; });
