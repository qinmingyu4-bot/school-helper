"use strict";
// Isolated beta regression. Keep the real login, UI and routing. History,
// task responses, audio input and speech recognition use synthetic fixtures.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const {randomUUID} = require("node:crypto");
const {once} = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
const engine = process.argv[2];
const mobile = engine === "webkit";
const draft = "Existing draft · ";
const voice = "模拟语音";
const messages = Array.from({length:5}, (_,i) => ({
  id:"fixture-"+i, userId:"student", courseId:"general", conversationId:"default",
  role:"user", content:"History row "+i, kind:"message",
  createdAt:new Date(Date.UTC(2026,0,1,0,i)).toISOString(),
  attachments:i===0 ? [{name:"old-lecture.pdf",kind:"file"}] : []
}));

function simulateMic() {
  window.tracksClosed = 0;
  Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{
    getUserMedia:async () => ({getTracks:()=>[{stop(){window.tracksClosed++;}}]})
  }});
  window.MediaRecorder = class {
    static isTypeSupported(type) {return type==="audio/webm";}
    constructor() {this.mimeType="audio/webm";}
    start() {this.state="recording";}
    stop() {
      this.state="inactive";
      this.ondataavailable({data:new Blob(["synthetic-audio"],{type:this.mimeType})});
      this.onstop();
    }
  };
}

async function scenario(browser,baseURL,password,viewport) {
  const context = await browser.newContext({baseURL,viewport,isMobile:mobile,hasTouch:mobile,
    locale:"zh-CN",timezoneId:"Asia/Shanghai",serviceWorkers:"block"});
  const problems=[];
  let histories=0, polls=0, transcriptions=0, completed=false;
  try {
    const login=await context.request.post("/api/auth/login?view=workspace",
      {data:{identifier:"student@example.test",password}});
    assert.equal(login.status(),200);
    assert.equal((await login.json()).user.id,"student");
    await context.addInitScript(simulateMic);
    await context.route("**/*",async route=>{
      const request = route.request(), url = new URL(request.url());
      if (url.origin!==baseURL) return route.abort();
      if(url.pathname==="/api/study/transcribe"){
        const audio=request.postDataJSON();
        if(request.method()!=="POST" || audio.fileType!=="audio/webm" ||
          !audio.fileData.endsWith(Buffer.from("synthetic-audio").toString("base64"))) problems.push("audio");
        transcriptions++;
        return route.fulfill({json:{text:voice}});
      }
      if (url.pathname.endsWith("/chat") || (url.pathname.includes("/study-jobs") && request.method()!=="GET")){
        problems.push("unexpected send or task write");
        return route.abort();
      }
      if (url.pathname==="/api/courses/general/messages" && request.method()==="GET"){
        histories++;
        await new Promise(resolve=>setTimeout(resolve,500));
        return route.fulfill({json:{messages}});
      }
      if (url.pathname==="/api/courses/general/study-jobs") {
        polls++;
        return route.fulfill({json:{jobs:[{
          id:"task_replay", messageId:"fixture-4", assistantId:"answer",conversationId:"default",
          status:completed?"completed":"running", completed:completed?4:1,total:4,
          revision:completed?2:1, content:completed?"Finished worksheet":"First item"
        }]}});
      }
      return route.continue();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(14000);
    page.on("pageerror",()=>problems.push("script error"));
    page.on("response",r=>{if(new URL(r.url()).pathname.startsWith("/api/") && r.status()>=400) problems.push("HTTP "+r.status());});
    const input=page.locator("#workspace:not([inert]) #chatInput");
    const job=page.locator('#messages [data-study-job="task_replay"]');
    const file=page.locator("#messages .chat-file").filter({hasText:"old-lecture.pdf"});
    async function inspect() {
      await file.waitFor();
      const rows=await page.locator("#messages .message.user > div").allTextContents();
      assert.equal(rows.length,messages.length);
      rows.forEach((row,i)=>assert.ok(row.startsWith(messages[i].content)));
      assert.equal(await file.count(),1);
      assert.equal(await job.count(),1);
    }
    await page.goto("/app?page=study",{waitUntil:"domcontentloaded"});
    await input.waitFor();
    await job.locator(".study-task-status").filter({hasText:"1/4"}).waitFor();
    await inspect();
    await input.fill(draft);
    completed=true;
    await job.locator(".study-task-status").filter({hasText:"4/4"}).waitFor();
    assert.match(await job.textContent(),/Finished worksheet/);
    assert.ok(polls>=2);
    assert.equal(await input.inputValue(),draft);
    const mic=page.locator('.study-mic[data-action="study-voice"]');
    await mic.click();
    await page.locator('.study-mic[data-phase="recording"]').click();
    await page.waitForFunction(expected=>document.querySelector("#chatInput")?.value===expected,draft+voice);
    assert.equal(await page.evaluate(()=>window.tracksClosed),1);
    assert.equal(transcriptions,1);
    await page.locator("#chatFile").setInputFiles({name:"pending.txt",mimeType:"text/plain",buffer:Buffer.from("Pending file")});
    const pending=page.locator('[data-action="remove-chat-file"][aria-label*="pending.txt"]');
    await pending.waitFor();
    const side=tab=>page.locator('.side-nav [data-page="'+tab+'"]:visible').first();
    if (!await side("schedule").isVisible()) {
      const wide = page.locator('[data-action="show-main-menu"]:visible');
      if (await wide.isVisible()) {
        await wide.click();
      } else {
        await page.locator('[data-mobile-action="study-panel"]:visible').first().click();
        await page.locator('.mobile-study-bar [data-mobile-action="menu"]:visible').first().click();
      }
    }
    await side("schedule").click();
    await page.locator("#scheduleManual").waitFor({state:"attached"});
    if (!await side("study").isVisible()) await page.locator('.mobile-page-bar [data-mobile-action="menu"]:visible').first().click();
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/courses/general/messages");
    await side("study").click();
    await input.waitFor();
    await (await response).finished();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    await inspect();
    await pending.waitFor();
    assert.equal(await input.inputValue(),draft+voice);
    assert.ok(histories>=2);
    assert.deepEqual(problems,[]);
    console.log("SB10 "+JSON.stringify({engine,viewport,histories,polls,transcriptions,draft:true,files:true}));
  } finally {await context.close();}
}

async function run() {
  assert.ok(["chromium","webkit"].includes(engine));
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"sb-step10-"));
  const password=randomUUID();
  const child=spawn(process.execPath,[require.resolve("./step03-browser.cjs"),"--local-server"],{
    env:{NODE_ENV:"test",PORT:"0",HOME:dir,TMPDIR:dir,LOCAL_DB_FILE:path.join(dir,"db.json"),
      STUDYBRIDGE_DB:"local",LOCAL_DB_BACKUP_DISABLED:"true",SESSION_SECRET:randomUUID(),SAMPLE_PASSWORD:password},
    stdio:["ignore","pipe","inherit"]
  });
  let browser;
  try {
    const baseURL=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Local server timeout")),20000);
      child.once("exit",()=>{clearTimeout(timer);reject(Error("Local server stopped"));});
      child.stdout.on("data",bytes=>{
        const port=String(bytes).match(/http:\/\/localhost:(\d+)/)?.[1];
        if(port){clearTimeout(timer);resolve("http://127.0.0.1:"+port);}
      });
    });
    browser=await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"},
      ...(!mobile && process.env.SB_TEST_CHROME ? {channel:"chrome"}:{})});
    for(const viewport of mobile?[{width:390,height:844},{width:1180,height:820}]:[{width:1440,height:940}])
      await scenario(browser,baseURL,password,viewport);
  } finally {
    await browser?.close();
    if (child.exitCode===null && child.signalCode===null) {
      const exited=once(child,"exit");child.kill();await exited;
    }
    await fs.rm(dir,{recursive:true,force:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
