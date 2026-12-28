"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { withServer } = require("./step03-browser.cjs");
const engine = process.argv[2];

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({ baseURL, locale:"zh-CN",serviceWorkers:"block",viewport:{width:1366,height:900} });
    const auth = await context.request.post("/api/auth/login?view=workspace", {data:{identifier:"student@example.test",password}});
    assert.equal((await auth.json()).user.id,"student");
    const created = await context.request.post("/api/courses", {data:{name:"Review"}});
    assert.equal(created.status(),201);
    const course = (await created.json()).course.id;
    // Simulate a dev page where randomUUID is unavailable but strong randomness is not.
    await context.addInitScript(() => Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined }));
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors=[], attempts=[];
    page.on("pageerror", error=>errors.push(error.message));
    const frame = (event,data) => "event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n";
    const question="Please explain this exercise";
    await page.route("**/*", route => {
      const req=route.request(), url=new URL(req.url());
      if (url.origin!==baseURL) return route.abort();
      if (!url.pathname.endsWith("/chat")) return route.continue();
      assert.equal(url.pathname,"/api/courses/"+course+"/chat");
      const entry=req.headers()["x-request-id"], body=req.postDataJSON();
      assert.match(entry,/^[a-f0-9-]{36}$/);
      assert.equal(body.message,question);
      assert.notEqual(entry,body.requestId);
      const server = randomUUID();
      attempts.push({entry,receipt:body.requestId,server});
      const headers={"x-request-id":server};
      if (attempts.length===1) return route.abort("failed");
      if (attempts.length===2) return route.fulfill({status:429,headers,json:{reason:"allowance_exceeded",error:"redacted"}});
      if (attempts.length===3) return route.fulfill({status:429,headers,json:{error:"legacy 429"}});
      const message = {role:"user",id:"saved-"+attempts.length,content:question};
      const start = frame("start",{message}) + frame("delta",{text:"Partial answer"});
      const failure = frame("error",{diagnosticStatus:429,reason:"provider_rate_limit",traceId:server});
      return route.fulfill({headers,contentType:"text/event-stream",body:start+(attempts.length===4 ? failure : "")});
    });
    await page.goto("/app?page=study", {waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
    await page.locator('.course-folder-name[data-id="'+course+'"]').click();
    const input=page.locator("#chatInput");
    const send=page.locator('#workspace[data-course-id="'+course+'"] [data-action="send-chat"]:enabled');
    await send.waitFor();
    await input.fill(question);
    for (const [index,expected] of [/连接中断/,/个人可用额度/,/原因尚不明确/,/供应商/,/连接中断/].entries()) {
      if (index===4) await input.fill(question);
      await send.click();
      const banner=page.locator(".feedback-banner").filter({hasText:expected});
      await banner.waitFor();
      await send.waitFor();
      assert.equal(attempts.length,index+1);
      const {entry,server}=attempts[index], id=index===0 ? entry : server;
      if (index<3) assert.equal(await input.inputValue(),question);
      else {
        const bubble=page.locator("#messages .reply-notice").filter({hasText:id});
        await bubble.waitFor();
        assert.match(await bubble.textContent(),expected);
        assert.equal(await input.inputValue(),"");
      }
      await banner.locator("[data-feedback-open]").click();
      const dialog=page.locator(".feedback-dialog");
      assert.equal(await dialog.locator("code").textContent(),id);
      assert.match(await dialog.locator(".feedback-diagnostic").textContent(),expected);
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
      await page.locator("[data-feedback-dismiss]").click();
    }
    assert.equal(new Set(attempts.map(x=>x.entry)).size,5);
    assert.equal(attempts[0].receipt,attempts[1].receipt);
    assert.ok(attempts[0].receipt);
    assert.deepEqual(errors,[]);
    console.log(engine,"5 chat attempts, lost receipt with identical retry, typed and unknown 429, failed SSE, EOF, draft restoration and matching feedback IDs passed");
  } finally {await browser.close();}
}
withServer(require.resolve("./entry-baseline.cjs"),run).catch(error=>{console.error(error);process.exitCode=1;});
