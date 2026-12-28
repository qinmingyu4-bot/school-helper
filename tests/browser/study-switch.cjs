"use strict";
// Step 18A. Delay only delivery of a real loopback creation response, not its write.
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const engine = process.argv[2], baseline = process.argv.includes("--baseline");
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1", bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({baseURL,locale:"zh-CN",serviceWorkers:"block",viewport:{width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace", {data:{identifier:"student@example.test",password}});
    assert.equal((await auth.json()).user.id, "student");
    const created = await context.request.post("/api/courses", {data:{name:"Calculus"}});
    assert.equal(created.status(), 201);
    const course = (await created.json()).course.id;
    const endpoint = "/api/courses/" + course + "/conversations";
    const page = await context.newPage(), events = new EventEmitter(), errors = [];
    let writes = 0, sends = 0, testingFailure = false, failHistory = false;
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.name));
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== baseURL) return route.abort();
      if (testingFailure && req.method() === "POST" && url.pathname === "/api/courses/general/chat" && ++sends === 1) {
        events.emit("question",route);
        return;
      }
      if (failHistory && req.method() === "GET" && url.pathname === "/api/courses/general/messages") {
        return route.fulfill({status:503,json:{error:"History unavailable"}});
      }
      if (req.method() === "POST" && url.pathname === endpoint) {
        if (++writes === 1) {
          const response = await route.fetch({maxRedirects:0});
          events.emit("created",route,response);
          return;
        }
        if (writes === 2) return route.continue();
      }
      if (req.method() !== "GET" && /\/(?:chat|study-jobs|documents|attachments|uploads|conversations)(?:\/|$)/.test(url.pathname)) {
        errors.push("unexpected write");
        return route.abort();
      }
      return route.continue();
    });
    const folder = page.locator('.course-folder-name[data-id="'+course+'"]');
    const main = page.locator('.directory-main-chat[data-id="general"]');
    const add = page.locator('.directory-add-chat[data-id="'+course+'"]');
    const row = id => page.locator('.course-chat-title[data-id="'+course+'"][data-conversation="'+id+'"]');
    const input = page.locator("#chatInput");
    const files = page.locator("#workspace .upload-pill b");
    async function check(owner,id,tag) {
      const scope = '#workspace[data-course-id="'+owner+'"][data-conversation-id="'+id+'"]:not([inert])';
      await page.locator(scope+' .compose-row [data-action="send-chat"]:enabled').waitFor();
      assert.equal(await input.inputValue(), tag ? "草稿 " + tag : "");
      assert.deepEqual(await files.allTextContents(), tag ? [tag+".txt"] : []);
      assert.deepEqual(errors,[]);
    }
    async function edit(tag) {
      await input.fill("草稿 " + tag);
      await page.locator("#chatFile").setInputFiles({name:tag+".txt",mimeType:"text/plain",buffer:Buffer.from(tag)});
      await files.filter({hasText:tag+".txt"}).waitFor();
    }

    await page.goto("/app?page=study",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    await folder.click();
    await check(course,"default");
    await edit("original");
    const held = once(events,"created",{signal:AbortSignal.timeout(15000)});
    const clicked = await add.elementHandle();
    await clicked.click();
    const [route,response] = await held;
    assert.equal(response.status(),201);
    const late = (await response.json()).conversation.id;
    assert.ok(late && late !== "default");
    assert.ok(await clicked.evaluate(button => button.disabled));

    await main.click();
    await check("general","default");
    await edit("main");
    await input.focus();
    await input.evaluate(field => field.setSelectionRange(1,1));
    const current = await input.elementHandle();
    await route.fulfill({response});
    // The click handler re-enables its original button in finally, even if detached.
    await page.waitForFunction(button => !button.disabled,clicked);
    const stayed = await page.locator("#workspace").getAttribute("data-course-id") === "general";
    console.log("SB18A",engine,JSON.stringify({stayed,writes}));
    if (baseline) {
      assert.equal(stayed,false);
      await check(course,late);
      return;
    }
    assert.ok(stayed, "The delayed creation moved the user out of main chat");
    await check("general","default","main");
    assert.ok(await current.evaluate(field => document.activeElement === field && field.selectionStart === 1 && field.selectionEnd === 1));

    await folder.click();
    await check(course,"default","original");
    await row(late).click();
    await check(course,late);
    await edit("delayed");
    const received = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === endpoint);
    await add.click();
    const second = await received;
    assert.equal(second.status(),201);
    const fresh = (await second.json()).conversation.id;
    assert.ok(fresh && fresh !== late && fresh !== "default");
    await check(course,fresh);
    await edit("fresh");
    for (const [id,tag] of [["default","original"],[late,"delayed"],[fresh,"fresh"]]) {
      await row(id).click();
      await check(course,id,tag);
    }
    await main.click();
    await check("general","default","main");
    const list = (await (await context.request.get(endpoint)).json()).conversations;
    assert.deepEqual(list.map(item => item.id).sort(),["default",late,fresh].sort());
    assert.equal(writes,2);
    console.log("SB18A",engine,JSON.stringify({writes,defaultAndCreated:list.length,draftsAndAttachments:4,errors}));

    // Step 18B. Intercept the only submission. Deny the history refresh too,
    // so a successful GET cannot hide stale placeholders from the cached chat.
    testingFailure = true;
    const captured = once(events,"question",{signal:AbortSignal.timeout(15000)});
    await page.locator('.compose-row [data-action="send-chat"]').click();
    const [pending] = await captured;
    assert.equal(pending.request().postDataJSON().attachments.length,1);
    await row(fresh).click();
    await check(course,fresh,"fresh");
    await pending.fulfill({status:503,json:{error:"Synthetic interruption"}});
    await page.waitForFunction(() => Object.keys(sessionStorage).some(key => {
      if (!key.startsWith("studybridge.studyDraft.v1.")) return false;
      const draft = JSON.parse(sessionStorage.getItem(key));
      return draft.text === "草稿 main" && draft.files && draft.sending === false;
    }));
    await check(course,fresh,"fresh");
    failHistory = true;
    await main.click();
    await page.locator('#workspace [data-action="retry-study"]').waitFor();
    assert.equal(await page.locator("#messages [data-reply-id]").count(),0);
    assert.equal(await input.inputValue(),"草稿 main");
    assert.deepEqual(await files.allTextContents(),["main.txt"]);
    failHistory = false;
    await page.locator('#workspace [data-action="retry-study"]').click();
    await check("general","default","main");
    assert.equal(sends,1);
    console.log("SB18B",engine,JSON.stringify({sends,retainedDraft:true,retainedFiles:1,placeholders:0,errors}));

    // Step 18C. Hold a real poll across a round trip through Profile. A stale
    // response arrives first, while the new visit still has no fresh history.
    await row(fresh).click();
    await check(course,fresh,"fresh");
    const job = { id:"task_visit",conversationId:"default",messageId:"q",assistantId:"a",
      status:"running",revision:2,completed:2,total:20,content:"Two answers" };
    const history = {messages:[{id:"q",role:"user",content:"Questions"}]};
    let reads = 0, histories = 0;
    await page.route(/\/api\/courses\/general\/(messages|study-jobs)\?/, r => {
      const url = new URL(r.request().url());
      if (url.origin !== baseURL || r.request().method() !== "GET") return r.fallback();
      if (url.pathname.endsWith("/messages")) {
        if (++histories === 1) return r.fulfill({json:history});
        events.emit("history",r);
      } else {
        if (++reads === 1) return r.fulfill({json:{jobs:[job]}});
        events.emit(reads === 2 ? "oldPoll" : "returnRead",r);
      }
    });
    const wait = name => once(events,name,{signal:AbortSignal.timeout(15000)});
    const dispatched = wait("oldPoll");
    await main.click();
    const status = page.locator('#messages [data-study-job="task_visit"] .study-task-status');
    await status.filter({hasText:"2/20"}).waitFor();
    const [oldPoll] = await dispatched;
    await page.locator('[data-action="show-main-menu"]').click();
    await page.locator("button.profile-card").click();
    await page.locator('.sidebar[data-sidebar-page="profile"]').waitFor();
    const heldHistory = wait("history"), newRead = wait("returnRead");
    await page.locator('.side-nav [data-page="study"]').click();
    const [[historyRoute],[currentRead]] = await Promise.all([heldHistory,newRead]);
    const obsolete = page.waitForResponse(r => r.request() === oldPoll.request());
    await oldPoll.fulfill({json:{jobs:[{...job,revision:3,completed:3,content:"Obsolete progress"}]}});
    await (await obsolete).finished();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.doesNotMatch(await page.locator("#messages").textContent(),/Obsolete progress|3\/20/);
    await currentRead.fulfill({json:{jobs:[{...job,revision:4,status:"completed",completed:20,content:"All answers"}]}});
    await historyRoute.fulfill({json:history});
    await status.filter({hasText:"20/20"}).waitFor();
    await check("general","default","main");
    assert.equal(reads,3);
    assert.equal(histories,2);
    assert.equal(sends,1);
    console.log("SB18C",engine,JSON.stringify({returnReads:reads-2,extraSubmissions:sends-1,completed:20,errors}));

    // The cached card must still send a manual stop if a fresh GET fails.
    await row(fresh).click();
    await check(course,fresh,"fresh");
    const active = {...job,id:"task_stop",messageId:"q2",assistantId:"a2"};
    let unavailable = false, stops = 0;
    await page.route(/\/api\/courses\/general\/(messages|study-jobs)(\?|\/)/, r => {
      const request = r.request(), url = new URL(request.url());
      if (url.origin !== baseURL) return r.abort();
      if (request.method() === "POST" && url.pathname === "/api/courses/general/study-jobs/task_stop"
          && request.postDataJSON().action === "cancel" && ++stops === 1) {
        return r.fulfill({json:{job:{...active,revision:3,status:"canceled"}}});
      }
      if (request.method() !== "GET") return r.fallback();
      if (url.pathname.endsWith("/messages")) {
        if (unavailable) return r.fulfill({status:503,json:{error:"History unavailable"}});
        return r.fulfill({json:{messages:[{id:"q2",role:"user",content:"Second set"}]}});
      }
      return r.fulfill({json:{jobs:[active]}});
    });
    await main.click();
    const card = page.locator('#messages [data-study-job="task_stop"]');
    const cancel = card.locator('[data-action="study-task-cancel"]:enabled');
    await cancel.waitFor();
    await page.locator('[data-action="show-main-menu"]').click();
    await page.locator("button.profile-card").click();
    await page.locator('.sidebar[data-sidebar-page="profile"]').waitFor();
    unavailable = true;
    await page.locator('.side-nav [data-page="study"]').click();
    await page.locator('#workspace [data-action="retry-study"]:enabled').waitFor();
    await cancel.click();
    await card.locator(".study-task-status").filter({hasText:/任务已停止|Task stopped/}).waitFor();
    assert.equal(stops,1);
    assert.equal(sends,1);
    assert.equal(await page.locator('.compose-row [data-action="send-chat"]').isDisabled(),true);
    assert.equal(await input.inputValue(),"草稿 main");
    assert.deepEqual(await files.allTextContents(),["main.txt"]);
    assert.deepEqual(errors,[]);
    console.log("SB18C",engine,"stop",JSON.stringify({stops,blocked:true,extraSubmissions:sends-1,errors}));
  } finally { await browser.close(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run).catch(error=>{console.error(error);process.exitCode=1;});
