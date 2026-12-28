"use strict";
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {withServer} = require("./step03-browser.cjs");
const engine = process.argv[2];

async function run(baseURL,password) {
  assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(["chromium","webkit"].includes(engine));
  const browser = await require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright")[engine].launch();
  try {
    const context = await browser.newContext({baseURL,locale:"zh-CN",serviceWorkers:"block",viewport:{width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace",{data:{identifier:"student@example.test",password}});
    assert.equal(auth.status(),200);
    const created = await context.request.post("/api/courses",{data:{name:"Reading"}});
    const course = (await created.json()).course.id;
    const page = await context.newPage(), faults=[], sent=[];
    page.setDefaultTimeout(13000);
    page.on("pageerror",err=>faults.push(err.message));
    await page.route("**/*", route => {
      const req=route.request(), url=new URL(req.url());
      if (url.origin!==baseURL) return route.abort();
      if (url.pathname.endsWith("/learning-loop") && req.method()==="GET") {
        return route.fulfill({json:{learning:{topics:[],recent:[],documents:[{id:"d",name:"Readings",readable:true}]}}});
      }
      if (url.pathname.endsWith("/chat")) {
        assert.equal(url.pathname,"/api/courses/"+course+"/chat");
        sent.push(req.postDataJSON());
        return route.fulfill({status:429,headers:{"x-request-id":randomUUID()},json:{reason:"allowance_exceeded"}});
      }
      return route.continue();
    });
    await page.goto("/app?page=study",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length);
    await page.locator('.course-folder-name[data-id="'+course+'"]').click();
    const input=page.locator("#chatInput"), prompt=page.locator(".learning-prompt");
    const send=page.locator('#workspace[data-course-id="'+course+'"] [data-action="send-chat"]:enabled');
    await send.waitFor();
    const text="草稿 · Reading";
    await input.fill(text);
    await prompt.waitFor();
    for (const [width,height] of [[1440,940],[390,844],[1024,720]]) {
      await page.setViewportSize({width,height});
      await send.waitFor();
      await prompt.waitFor();
      assert.equal(await input.inputValue(),text);
      const geometry=await page.evaluate(()=>{
        const read=selector=>document.querySelector(selector).getBoundingClientRect();
        const suggest=read(".learning-prompt"), field=read("#chatInput"), submit=read('.compose-row .send');
        const hits=box=>document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest("#chatInput, [data-action]")?.id ||
          document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest("[data-action]")?.dataset.action;
        return {suggestBottom:Math.round(suggest.bottom),inputTop:Math.round(field.top),sendTop:Math.round(submit.top),inputHit:hits(field),sendHit:hits(submit)};
      });
      console.log(engine,width,height,JSON.stringify(geometry));
      assert.equal(geometry.sendHit,"send-chat");
      assert.equal(geometry.inputHit,"chatInput");
      assert.ok(geometry.suggestBottom<=geometry.inputTop);
      await input.click();
      const toast=page.locator(".toast"), feedback=page.locator("[data-feedback-open]");
      let id;
      for (let attempt=0;attempt<2;attempt++) {
        const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/chat")),send.click()]);
        assert.equal(response.status(),429);
        const next=response.headers()["x-request-id"];
        assert.ok(next && next!==id);
        id=next;
        await toast.filter({hasText:id}).waitFor();
        await send.waitFor();
        assert.equal(sent.at(-1).message,text);
        assert.equal(await input.inputValue(),text);
        assert.ok(await prompt.isVisible());
        const hit=await toast.evaluate(el=>{
          const box=el.getBoundingClientRect();
          const atCenter=node=>{
            const r=node.getBoundingClientRect();
            return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          };
          return {toast:atCenter(el) && box.top>=0 && box.bottom<=innerHeight,
            input:atCenter(document.querySelector("#chatInput")),
            send:atCenter(document.querySelector(".compose-row .send")),
            feedback:atCenter(document.querySelector("[data-feedback-open]"))};
        });
        console.log(engine,width,"during notice",JSON.stringify(hit));
        assert.deepEqual(hit,{toast:true,input:true,send:true,feedback:true});
      }
      await feedback.click();
      const code=page.locator(".feedback-dialog code");
      await code.selectText();
      assert.equal(await page.evaluate(()=>getSelection().toString()),id);
      await page.keyboard.press("Escape");
      await page.locator(".feedback-dialog").waitFor({state:"detached"});
    }
    assert.equal(sent.length,6);
    await prompt.locator('[data-prompt="open"]').focus();
    await page.keyboard.press("Enter");
    await page.locator(".learning-dialog[open]").waitFor();
    await page.locator(".learning-dialog [data-learning=close]").click();
    assert.equal(await input.inputValue(),text);
    assert.deepEqual(faults,[]);
    console.log(engine,"6 sends including immediate retries, feedback ID selectable, no suggestion dismissal, draft retained, suggestion opens via keyboard");
  } finally {await browser.close();}
}
withServer(require.resolve("./entry-baseline.cjs"),run).catch(error=>{console.error(error);process.exitCode=1;});
