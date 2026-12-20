"use strict";
// A course reload can see the saved job before the initial 202 arrives.
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const path = require("node:path");
const { withServer } = require(path.resolve("tests/browser/step03-browser.cjs"));
const engine = process.argv[2], baseline = process.argv.includes("--baseline");

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:1",bypass:"127.0.0.1,localhost"}});
  try {
    const context = await browser.newContext({baseURL,locale:"zh-CN",serviceWorkers:"block",viewport:{width:1440,height:940}});
    const auth = await context.request.post("/api/auth/login?view=workspace", {data:{identifier:"student@example.test",password}});
    assert.equal((await auth.json()).user.id, "student");
    const created = await context.request.post("/api/courses", {data:{name:"Calculus"}});
    assert.equal(created.status(), 201);
    const course = (await created.json()).course.id, prefix = "/api/courses/" + course;
    const id = "task_" + "c".repeat(40), question = "Solve this set again", draft = "回到课程后的新草稿";
    const older = [{role:"user",id:"prior",content:question},{role:"assistant",id:"prior-answer",content:"Independent answer"}];
    const message = {id:"saved-question",role:"user",content:question,studyJobId:id,conversationId:"default"};
    const running = {id,messageId:message.id,assistantId:"saved-answer",conversationId:"default",
      revision:3,completed:5,total:20,status:"running",content:"Saved progress"};
    const finished = {...running,revision:4,completed:20,status:"completed",content:"Finished set"};
    const page = await context.newPage(), blocked = new EventEmitter(), errors = [];
    page.setDefaultTimeout(15000);
    let posts = 0, released = false, finish = false, finalReads = 0;
    page.on("pageerror", e => errors.push(e.name));
    await context.route("**/*", route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname;
      if (url.origin !== baseURL) return route.abort();
      if (req.method() === "GET") {
        if (p === prefix+"/conversations") return route.fulfill({json:{conversations:[
          {id:"default",title:released ? "Acknowledged" : posts ? "Reopened" : "Original",autoTitled:true}
        ]}});
        if (p === prefix+"/messages") return route.fulfill({json:{messages:posts ? [...older,message] : older}});
        if (p === prefix+"/study-jobs") {
          if (finish) finalReads++;
          return route.fulfill({json:{jobs:posts ? [finish ? finished : running] : []}});
        }
      } else if (p === prefix+"/chat" && req.method() === "POST" && ++posts === 1) {
        blocked.emit("chat", route);
        return;
      } else if (/\/(?:chat|study-jobs)(?:\/|$)/.test(p)) {
        errors.push("unexpected submission");
        return route.abort();
      }
      return route.continue();
    });

    const folder = page.locator('.course-folder-name[data-id="'+course+'"]');
    const input = page.locator("#chatInput"), title = page.locator(".course-chat-heading h1");
    const send = page.locator('#workspace[data-course-id="'+course+'"] [data-action="send-chat"]:enabled');
    const rows = page.locator('#messages [data-study-job="'+id+'"]');
    await page.goto("/app?page=study", {waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    await folder.click();
    await send.waitFor();
    await title.filter({hasText:"Original"}).waitFor();
    await input.fill(question);
    const held = once(blocked, "chat", {signal:AbortSignal.timeout(15000)});
    await send.click();
    const [chat] = await held;
    assert.equal(chat.request().postDataJSON().message,question);
    assert.equal(chat.request().postDataJSON().background,true);
    await page.locator('.directory-main-chat[data-id="general"]').click();
    await page.locator('#workspace[data-course-id="general"] [data-action="send-chat"]:enabled').waitFor();
    await folder.click();
    await title.filter({hasText:"Reopened"}).waitFor();
    await rows.locator(".study-task-status").filter({hasText:"5/20"}).first().waitFor();
    await rows.locator(".reply-content").filter({hasText:running.content}).first().waitFor();
    await page.locator('.compose-row [data-action="stop-study-task"]:enabled').waitFor();
    await input.fill(draft);
    await input.evaluate(field => field.setSelectionRange(3,3));
    const probe = await input.elementHandle();
    released = true;
    await chat.fulfill({status:202,json:{message,job:{...running,revision:1,completed:1,content:"Stale acknowledgement"}}});
    await title.filter({hasText:"Acknowledged"}).waitFor();

    async function verify(stage, expected) {
      const snapshot = await page.locator("#messages").evaluate(list => ({
        users:[...list.querySelectorAll(".message.user > div")].map(n=>n.textContent.trim()),
        answers:[...list.querySelectorAll(".message.ai")].map(n=>n.querySelector(".reply-content")?.textContent.trim() || ""),
        pending:list.querySelectorAll('.reply-status,[aria-busy="true"]').length
      }));
      const tasks = await rows.count();
      console.log("SB17A",engine,stage,JSON.stringify({posts,questions:snapshot.users.length,answers:snapshot.answers.length,tasks,pending:snapshot.pending}));
      assert.equal(posts,1);
      assert.deepEqual(errors,[]);
      assert.equal(await input.inputValue(),draft);
      if (baseline) {
        assert.ok(snapshot.users.length > 2 && snapshot.answers.length > 2, "expected the original duplicate pair");
        return;
      }
      assert.deepEqual(snapshot.users,[question,question]);
      assert.deepEqual(snapshot.answers,["Independent answer",expected.content]);
      assert.equal(tasks,1);
      assert.equal(snapshot.pending,0);
      assert.ok((await rows.locator(".study-task-status").textContent()).includes(expected.completed + "/20"));
      assert.ok(await probe.evaluate(field => field === document.activeElement && field.selectionStart === 3 && field.selectionEnd === 3));
      assert.equal(await input.evaluate(field => JSON.parse(sessionStorage.getItem("studybridge.studyDraft.v1."+field.dataset.draftKey)).text),draft);
    }
    await verify("ack",running);
    finish = true;
    await send.waitFor();
    await rows.locator(".study-task-status").filter({hasText:"20/20"}).first().waitFor();
    await verify("complete",finished);
    assert.equal(finalReads,1);

    // The first POST reached the server, but the 202 never reached the tab.
    // An identical manual retry must still identify that finished set.
    const attempts = [], prompt = "Solve the twenty conversion questions";
    await page.route("**" + prefix + "/chat", route => {
      const body = route.request().postDataJSON();
      attempts.push(body.requestId);
      if (attempts.length === 1) return route.abort("failed");
      const copy = attempts.length === 2 ? "saved" : "intentional";
      const job = { ...finished, id: "receipt-" + copy, messageId: "q-" + copy,
        assistantId: "a-" + copy, content: "Answer " + copy };
      return route.fulfill({ status: 202, json: { job, message: {
        ...message, content: prompt, id: job.messageId, studyJobId: job.id
      } } });
    });
    const lost = page.waitForEvent("requestfailed", req =>
      req.method() === "POST" && new URL(req.url()).pathname === prefix + "/chat");
    await input.fill(prompt);
    await send.click();
    await lost;
    await send.waitFor();
    assert.equal(await input.inputValue(), prompt);
    assert.equal(attempts.length, 1);
    await send.click();
    await page.locator("#messages .reply-content").filter({hasText:"Answer saved"}).waitFor();
    assert.ok(attempts[0]);
    assert.equal(attempts[1], attempts[0]);
    await input.fill(prompt);
    await send.click();
    await page.locator("#messages .reply-content").filter({hasText:"Answer intentional"}).waitFor();
    assert.equal(attempts.length, 3);
    assert.ok(attempts[2] && attempts[2] !== attempts[0]);
    assert.deepEqual(errors, []);
    console.log("SB30D", engine, "lost receipt keeps submission ID, deliberate new set changes it");

    // Use the course composer at phone width on WebKit. The POSTs remain local mocks.
    if (engine === "webkit") await page.setViewportSize({width:390,height:844});
    const sent = [], picker = page.locator("#chatFile");
    const pair = ["first page","second page"].map(text => ({
      name:"same.txt", mimeType:"text/plain", buffer:Buffer.from(text)
    }));
    const newDraft = page.locator('[data-action="new-draft-submission"]');
    await page.route("**" + prefix + "/chat", route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      if (sent.length === 1) return route.abort("failed");
      if (sent.length === 2) return route.fulfill({status:409,json:{error:"Synthetic mismatch"}});
      return route.fulfill({status:201,json:{messages:[
        {id:"fresh-q",role:"user",content:prompt}, {id:"fresh-a",role:"assistant",content:"New deliberate reply"}
      ]}});
    });
    await input.fill(prompt);
    await picker.setInputFiles(pair);
    await page.locator(".upload-pill").nth(1).waitFor();
    await send.click();
    await send.waitFor();
    await page.locator("[data-study-unconfirmed]").waitFor();
    assert.equal(sent.length, 1);
    assert.ok(sent[0].requestId);
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    if (!await send.isVisible()) {
      if (engine === "webkit") await page.locator('.mobile-page-bar [data-mobile-action="study-panel"]').click();
      await folder.click();
    }
    await send.waitFor();
    assert.equal(await input.inputValue(), prompt);
    await page.locator('[data-action="dismiss-draft-files"]').click();
    await picker.setInputFiles(pair[0]);
    await page.locator(".upload-pill").first().waitFor();
    await send.click();
    await page.locator(".toast").filter({hasText:/选齐原附件|Select all original attachments/}).waitFor();
    assert.equal(sent.length, 1, "no partial submission after losing a receipt");
    await picker.setInputFiles(pair[1]);
    await page.locator(".upload-pill").nth(1).waitFor();
    await send.click();
    await send.waitFor();
    await page.locator(".toast").filter({hasText:"Synthetic mismatch"}).waitFor();
    assert.equal(sent.length, 2);
    assert.equal(sent[0].retryAttachments,undefined);
    assert.equal(sent[1].retryAttachments,true);
    assert.equal(sent[1].requestId, sent[0].requestId);
    assert.deepEqual(sent[1].attachments, sent[0].attachments);
    page.once("dialog", dialog => dialog.dismiss());
    await newDraft.click();
    await newDraft.waitFor();
    page.once("dialog", dialog => dialog.accept());
    await newDraft.click();
    await newDraft.waitFor({state:"hidden"});
    assert.equal(sent.length, 2, "changing intent must not send");
    assert.equal(await input.inputValue(), prompt);
    assert.equal(await page.locator(".upload-pill").count(), 2);
    await send.click();
    await page.locator("#messages .reply-content").filter({hasText:"New deliberate reply"}).waitFor();
    assert.equal(sent.length, 3);
    assert.equal(sent[2].retryAttachments,undefined);
    assert.notEqual(sent[2].requestId, sent[0].requestId);
    assert.deepEqual(errors, []);
    console.log("SB31A", engine, "receipt preserved after dismissal and incremental reattachment; new draft sends only on request");
  } finally { await browser.close(); }
}
withServer(path.resolve("tests/browser/entry-baseline.cjs"),run).catch(error=>{console.error(error);process.exitCode=1;});
