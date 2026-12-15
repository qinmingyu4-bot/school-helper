"use strict";
// Real entry, composer, task polling and rendering with synthetic data on loopback.
// Pass --baseline only when measuring the checkout before the change.
const assert = require("node:assert/strict");
const { EventEmitter, on } = require("node:events");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));
const engine = process.argv[2];
const baseline = process.argv.includes("--baseline");
const mobile = engine === "webkit";
const oldId = "task_" + "a".repeat(40), id = "task_" + "b".repeat(40);
const question = "Solve these 20 questions", draft = "保留草稿，请解释", answer = "我的答题内容";
const paper = [":::exam", "# Sample Paper", "### 1.", "Choose one.", "- A. First\n- B. Second",
  "### 2.", "Explain both points.", ":::answer 2"].join("\n\n");
const history = [
  ...Array.from({length:24}, (_, i) => ({id:"history-"+i, role:"user", content:"Example "+i})),
  {id:"paper", role:"assistant", content:paper},
  {id:"previous", role:"user", content:"Earlier question"}
];
const job = (revision, completed, content) => ({
  id, revision, completed, total:20, content, conversationId:"default",
  status:completed === 20 ? "completed" : "running", messageId:"question", assistantId:"result"
});

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1", bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({baseURL, locale:"zh-CN", serviceWorkers:"block",
      isMobile:mobile, hasTouch:mobile, viewport:mobile ? {width:390,height:844} : {width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace",
      {data:{identifier:"student@example.test", password}});
    assert.equal((await auth.json()).user.id, "student");
    const course = mobile ? "general" :
      (await (await context.request.post("/api/courses", {data:{name:"Calculus"}})).json()).course.id;
    const prefix = "/api/courses/" + course;
    const old = {...job(1,20,"Earlier answer\n\n（来源：[讲义，第 2 页]("+prefix+"/study-source/"+oldId+"?ref=1)）"),
      id:oldId, messageId:"previous", assistantId:"previous-answer"};
    const page = await context.newPage(), events = new EventEmitter(), errors = [];
    page.setDefaultTimeout(15000);
    const routes = on(events, "route", {signal:AbortSignal.timeout(45000)});
    const take = async suffix => {
      const [route] = (await routes.next()).value;
      assert.equal(new URL(route.request().url()).pathname, prefix + suffix);
      return route;
    };
    let reads = 0, posts = 0;
    page.on("pageerror", e => errors.push(e.name));
    await context.route("**/*", route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname;
      if (url.origin !== baseURL) return route.abort();
      if (p === "/api/me/appearance") return route.fulfill({json:{appearance:{theme:"default",showReplySources:true}}});
      if (req.method() === "GET") {
        if (p === prefix+"/messages") return route.fulfill({json:{messages:history}});
        if (p === prefix+"/conversations") return route.fulfill({json:{conversations:[
          {id:"default",title:posts ? "Updated title" : "Original title",autoTitled:true}
        ]}});
        if (p === prefix+"/study-jobs") {
          if (!reads++) return route.fulfill({json:{jobs:[old]}});
          events.emit("route", route);
          return;
        }
      } else if (p === prefix+"/chat" && req.method() === "POST" && ++posts === 1) {
        events.emit("route", route);
        return;
      } else if (/\/(?:chat|study-jobs)(?:\/|$)/.test(p)) {
        errors.push("unexpected submission");
        return route.abort();
      }
      return route.continue();
    });

    await page.goto("/app?page=study", {waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    if (!mobile) await page.locator('.course-folder-name[data-id="'+course+'"]').click();
    const input = page.locator("#chatInput");
    const button = page.locator(".compose-row .send");
    const send = page.locator('#workspace[data-course-id="'+course+'"]:not([inert]) .compose-row [data-action="send-chat"]:enabled');
    const row = page.locator('#messages [data-study-job="'+id+'"]');
    await send.waitFor();
    await page.locator('.study-source-disclosure summary').waitFor();
    await input.fill(question);
    await send.click();
    const chat = await take("/chat");
    assert.equal(chat.request().postDataJSON().message, question);
    assert.equal(chat.request().postDataJSON().background, true);
    assert.equal(await button.getAttribute("data-action"), "stop-chat");

    // Start editing a new draft before the background job acknowledges the prompt.
    await page.locator('.practice-exam input[value="B"]').check();
    await page.locator(".practice-exam-written").fill(answer);
    await page.locator(".study-source-disclosure summary").click();
    await input.fill(draft);
    await page.evaluate(async oldId => {
      await document.fonts.ready;
      const q = s => document.querySelector(s);
      const field = q("#chatInput"), chat = q(".chat-area"), earlier = q('[data-study-job="'+oldId+'"]');
      field.focus({preventScroll:true});
      field.setSelectionRange(4,4);
      field.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
      const data = window.progressProbe = {field, chat, paper:q(".practice-exam"), earlier,
        status:earlier.querySelector(".study-task-status"), source:q(".study-source-disclosure"),
        body:earlier.querySelector(".reply-content").firstElementChild, redraws:0};
      new MutationObserver(records => {
        for (const r of records) for (const node of r.removedNodes) {
          if (node.matches?.(".app-shell")) data.redraws++;
        }
      }).observe(q("#root"), {childList:true});
      chat.scrollTop = 110;
      data.top = chat.scrollTop;
    }, oldId);

    const samples = [];
    async function inspect(done, content, text) {
      await row.locator(".study-task-status").filter({hasText:done+"/20"}).waitFor();
      assert.equal(await row.count(), 1);
      assert.match(await row.locator(".reply-content").textContent(), new RegExp(content));
      assert.equal(await row.locator(".reply-status").count(), 0);
      assert.equal(await row.locator('[data-action="study-task-cancel"]:enabled').count(), done === 20 ? 0 : 1);
      assert.equal(await button.getAttribute("data-action"), done === 20 ? "send-chat" : "stop-study-task");
      assert.ok(await button.isEnabled());
      const sample = await page.evaluate(({text,answer}) => {
        const d = window.progressProbe, q = s => document.querySelector(s);
        const field = q("#chatInput"), chat = q(".chat-area");
        const saved = JSON.parse(sessionStorage.getItem("studybridge.studyDraft.v1."+field.dataset.draftKey));
        return {
          redraws:d.redraws,
          composer:field === d.field && field === document.activeElement,
          caret:field.selectionStart === 4 && field.selectionEnd === 4,
          draft:field.value === text && saved?.text === text,
          ime:field.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true})),
          scroll:d.top > 0 && Math.abs(chat.scrollTop - d.top) <= 1,
          source:q(".study-source-disclosure")?.open === true,
          paper:q(".practice-exam-written")?.value === answer && q('.practice-exam input[value="B"]')?.checked === true,
          stable:chat === d.chat && d.paper.isConnected && d.status.isConnected && d.body.isConnected && d.source.isConnected
        };
      }, {text,answer});
      samples.push(sample);
      console.log("SB17",engine,done,JSON.stringify(sample));
    }
    await chat.fulfill({json:{message:{id:"question",role:"user",content:question,displayText:"Accepted prompt"},
      job:job(1,1,"First answer")}});
    if (!mobile) {
      await page.locator(".course-chat-heading h1").filter({hasText:"Updated title"}).waitFor();
      assert.equal(await page.locator('.course-history-picker option[value="default"]').textContent(), "Updated title");
    }
    const first = await take("/study-jobs");
    await inspect(1,"First answer",draft);
    assert.equal(await page.locator("#messages .message.user").last().locator("div").first().textContent(), "Accepted prompt");
    const edited = draft.slice(0,4)+"中"+draft.slice(4);
    await input.evaluate((field, text) => {
      field.value = text;
      field.setSelectionRange(4,4);
      field.dispatchEvent(new InputEvent("input",{data:"中",inputType:"insertCompositionText",isComposing:true,bubbles:true}));
    }, edited);
    await first.fulfill({json:{jobs:[job(2,5,"Five answers"),old]}});
    const next = await take("/study-jobs");
    await inspect(5,"Five answers",edited);
    await next.fulfill({json:{jobs:[job(3,20,"All answers"),old]}});
    await send.waitFor();
    await inspect(20,"All answers",edited);
    await input.dispatchEvent("compositionend",{data:"中"});
    assert.equal(posts,1);
    assert.equal(reads,3);
    assert.deepEqual(errors,[]);
    if (baseline) assert.ok(samples.at(-1).redraws > 0, "No baseline redraw was observed");
    else for (const {redraws,...preserved} of samples) {
      assert.equal(redraws,0);
      for (const [key,ok] of Object.entries(preserved)) assert.ok(ok,key);
    }
    await routes.return();
  } finally { await browser.close(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"), run).catch(error => { console.error(error); process.exitCode=1; });
