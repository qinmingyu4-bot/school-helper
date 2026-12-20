const assert = require("node:assert/strict");
const Model = require("../../public/office-model");

module.exports = async function checkDocsStudy(browser, base, signUp) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  try {
    const user = await signUp(context, base, "Split");
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push({ width: page.viewportSize().width, message: e.message }));
    const model = Model.fresh("docs");
    model.content = { type: "doc", content: [{ type: "paragraph", content: [
      { type: "text", text: "Original statement." }
    ] }] };
    const saved = await context.request.put(base + "/api/office/office_browser_split", {
      data: { ownerId: user.id, kind: "docs", name: "Paper", version: 0, model }
    });
    assert.equal(saved.status(), 200, await saved.text());
    await page.goto(base + "/app?page=study");
    await page.locator('[data-action="study-open-docs"]').waitFor({ state: "attached" });
    const launch = page.locator('[data-action="study-open-docs"]');
    if (!await launch.isVisible()) await page.locator(".study-actions-toggle").click();
    await launch.click();
    await page.locator('[data-action="office-library-open"][data-id="office_browser_split"]').click();
    const editor = page.locator("#officeHost .ProseMirror");
    const input = page.locator(".docs-study form textarea");
    const send = page.locator(".ds-send");
    await editor.waitFor();
    await page.waitForFunction(() => document.querySelector(".docs-study form textarea")?.disabled === false);
    const box = () => page.locator(".docs-study").boundingBox();
    const before = await box(), paper = await editor.boundingBox();
    assert.ok(paper.x + paper.width <= before.x && before.width >= 300);
    await page.locator(".ds-resize").press("ArrowLeft");
    assert.ok((await box()).width > before.width);
    await input.fill("Draft question");
    await page.locator(".ds-close").click();
    await page.locator(".ds-toggle").click();
    assert.equal(await input.inputValue(), "Draft question");

    const path = "**/api/courses/general/messages**";
    let olderRequests = 0;
    const row = id => ({ role: "user", content: id, id, userId: user.id, courseId: "general", conversationId: "default" });
    const historyRoute = route => {
      if (new URL(route.request().url()).searchParams.get("before") === "older") {
        olderRequests++;
        return route.fulfill({json:{pageBefore:"older", messages:[row("Earlier question"), row("Recent question")]}});
      }
      return route.fulfill({json:{messages:[row("Recent question")], nextBefore:"older"}});
    };
    await page.route(path, historyRoute);
    await page.locator(".ds-refresh").click();
    await page.locator(".ds-older").click();
    await page.locator(".ds-question").filter({hasText:"Earlier question"}).waitFor();
    assert.equal(await page.locator(".ds-question").count(), 2);
    assert.ok((await page.locator(".ds-question").first().textContent()).includes("Earlier question"));
    assert.equal(await page.locator(".ds-older").count(), 0);
    assert.equal(olderRequests, 1);
    assert.equal(await input.inputValue(), "Draft question");
    await page.unroute(path, historyRoute);
    await page.locator(".ds-refresh").click();
    await page.waitForFunction(() => document.querySelectorAll(".ds-question").length === 0 && !document.querySelector(".ds-refresh").disabled);

    let requests = 0;
    await page.route("**/api/courses/general/chat", async route => {
      const payload = route.request().postDataJSON();
      requests++;
      assert.equal(payload.conversationId, "default");
      assert.ok(payload.message.includes("Original statement."));
      const messages = [{ role: "user", id: "q" + requests, content: payload.message },
        { role: "assistant", id: "a" + requests, content: "Revised statement." }];
      assert.equal(payload.docsQuestionLength, payload.message.indexOf("\n\n"));
      assert.ok(payload.stream && payload.background && payload.requestId);
      if (requests === 2) return route.fulfill({ json: { messages } });
      const frame = (event, data) => "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n";
      const body = frame("start", { message: messages[0] }) + frame("delta", { text: "Temporary partial" });
      await route.fulfill({ contentType: "text/event-stream", body: requests === 1 ? body + frame("done", { messages }) : body });
    });
    async function ask(question) {
      await editor.press("ControlOrMeta+a");
      await page.locator(".ds-cite").click();
      await page.locator(".ds-quote").waitFor();
      assert.equal(await editor.evaluate(el => el.editor.state.selection.empty), true);
      await input.fill(question);
      await send.click();
      await page.waitForFunction(() => document.querySelector(".docs-study form textarea:enabled")?.value === "");
    }
    await ask("Rewrite");
    assert.equal(await editor.textContent(), "Original statement.");
    await page.locator(".ds-answer button").first().click();
    await page.locator(".ds-apply").click();
    assert.equal(await editor.textContent(), "Revised statement.");
    await page.locator('[data-office="undo"]').click();
    assert.equal(await editor.textContent(), "Original statement.");
    await ask("Check evidence");
    await editor.focus();
    await editor.pressSequentially(" Extra");
    assert.equal(await editor.textContent(), "Original statement. Extra");
    await page.locator(".ds-answer").last().locator("button").first().click();
    assert.equal(await page.locator(".docs-study dialog").isVisible(), false);
    assert.equal(await editor.textContent(), "Original statement. Extra");
    assert.equal(requests, 2);
    await input.fill("Keep my draft");
    for (const width of [1024, 390, 1600, 999, 1000, 1600]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction(() => document.querySelector(".docs-study").clientWidth <= innerWidth);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      assert.equal(await input.inputValue(), "Keep my draft");
      assert.equal(await editor.textContent(), "Original statement. Extra");
    }
    await page.locator(".ds-close").click();
    await page.locator('[data-action="office-view-library"]').click();
    // Returning to the library awaits the document save. Reopen the persisted
    // document to verify that only the author's last edit survived.
    const card = page.locator('[data-action="office-library-open"][data-id="office_browser_split"]');
    // The first visible card may belong to the pre-save library cache. Wait
    // for the refresh triggered by office-view-library and check the saved
    // server copy independently before reopening through the real UI.
    await card.waitFor();
    await page.locator('#officeLibraryHost[aria-busy="false"] [data-library-refresh]:enabled').waitFor();
    assert.equal(await page.locator("#officeLibraryHost .office-library-error").count(), 0);
    const persisted = await context.request.get(base + "/api/office/office_browser_split");
    assert.equal(persisted.status(), 200);
    const { project } = await persisted.json();
    assert.equal(project.id, "office_browser_split");
    assert.equal(project.model.content.content[0].content.map(item => item.text).join(""), "Original statement. Extra");
    assert.equal(await page.locator(".docs-study").count(), 0);
    await card.click();
    await editor.waitFor();
    assert.equal(await editor.textContent(), "Original statement. Extra");
    assert.equal(await page.locator(".docs-study").isVisible(), false);
    await page.locator(".ds-toggle").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(await input.inputValue(), "Keep my draft");
    console.log("23G draft restored after returning to the same document");
    // Only a start receipt and a transient fragment arrive. A refresh is
    // required, and the accepted question is no longer an unsent draft.
    await editor.press("ControlOrMeta+a");
    await page.locator(".ds-cite").click();
    await input.fill("Interrupted request");
    await send.click();
    await page.locator(".ds-notice").filter({ hasText: /问题已保存|Question saved/ }).waitFor();
    assert.ok(await send.isDisabled() && await input.isDisabled());
    assert.equal(await input.inputValue(), "");
    assert.equal(await page.locator(".ds-answer").count(), 0);
    assert.equal(await editor.textContent(), "Original statement. Extra");
    await page.locator(".ds-refresh").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(requests, 3);
    console.log("23G SSE, JSON, interrupted receipt, failed insertion and refresh passed");

    const created = await context.request.post(base + "/api/courses", { data: { name: "Research" } });
    const id = (await created.json()).course.id, prefix = "/api/courses/" + id;
    const added = await context.request.post(base + prefix + "/conversations", { data: { title: "Sources" } });
    const threadId = (await added.json()).conversation.id;
    const course = page.locator(".ds-course"), thread = page.locator(".ds-thread");
    await input.fill("Main only");
    await page.locator(".ds-refresh").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    let release, started;
    const delayed = new Promise(resolve => { started = resolve; });
    const resume = new Promise(resolve => { release = resolve; });
    await page.route("**" + prefix + "/messages?*", async route => {
      started();
      await resume;
      await route.fulfill({ json: { messages: [{ id: "late", role: "user", content: "Old course" }] } });
    }, { times: 1 });
    await course.selectOption(id);
    await delayed;
    await course.selectOption("general");
    await page.locator(".docs-study form textarea:enabled").waitFor();
    const late = page.waitForResponse(r => r.url().includes(prefix + "/messages?"));
    release();
    await (await late).finished();
    assert.equal(await input.inputValue(), "Main only");
    assert.equal(await page.locator(".ds-question").count(), 0);
    await course.selectOption(id);
    await page.locator(".docs-study form textarea:enabled").waitFor();
    if (await thread.inputValue() !== threadId) {
      await thread.selectOption(threadId);
      await page.locator(".docs-study form textarea:enabled").waitFor();
    }
    assert.equal(await input.inputValue(), "");
    await input.fill("Course only");
    const job = { id: "jobDocs", messageId: "courseQ", assistantId: "courseA", status: "running", revision: 1, conversationId: threadId };
    let taskRead, releaseTask;
    const waiting = new Promise(resolve => { taskRead = resolve; });
    const taskGate = new Promise(resolve => { releaseTask = resolve; });
    let jobReads = 0;
    await page.route("**" + prefix + "/study-jobs?*", async r => {
      if (++jobReads === 1) { taskRead(); await taskGate; }
      await r.fulfill({ json: { jobs: stops && !submissions ? [] : [job] } });
    });
    let broken = false, stops = 0, submissions = 0;
    await page.route("**" + prefix + "/messages?*", r => broken
      ? r.fulfill({ status: 503, json: { error: "History offline" } })
      : r.fulfill({ json: { messages: [{ role: "user", id: job.messageId, content: "Course task" }] } }));
    await page.route("**" + prefix + "/study-jobs/" + job.id, r => {
      assert.equal(r.request().postDataJSON().action, "cancel");
      stops++;
      return r.fulfill({ json: { job: { ...job, revision: 2, status: "canceled" } } });
    });
    await page.locator(".ds-refresh").click();
    await waiting;
    await page.locator(".ds-close").click();
    const hiddenReply = page.waitForResponse(r => r.url().includes(prefix + "/study-jobs?"));
    releaseTask();
    await (await hiddenReply).finished();
    await page.locator(".ds-toggle").click();
    await page.locator(".ds-question").filter({ hasText: "Course task" }).waitFor();
    assert.ok(jobReads >= 2, "reopen must check the task that arrived while hidden");
    assert.equal(await send.textContent(), "■");
    await page.route("**" + prefix + "/conversations", r =>
      r.fulfill({ status: 503, json: { error: "Conversations offline" } }), { times: 1 });
    await page.locator(".ds-refresh").click();
    await page.locator(".ds-notice").filter({ hasText: "Conversations offline" }).waitFor();
    assert.equal(await thread.inputValue(), threadId);
    await page.locator(".ds-refresh").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(await thread.inputValue(), threadId);
    assert.equal(await input.inputValue(), "Course only");
    console.log("23G hidden task snapshot and conversation retry restored the original thread");
    assert.equal(await send.textContent(), "■");
    broken = true;
    await page.locator(".ds-refresh").click();
    await page.locator(".ds-notice").filter({ hasText: "History offline" }).waitFor();
    assert.ok(await input.isDisabled() && await send.isEnabled());
    await send.click();
    await page.waitForFunction(() => document.querySelector(".ds-send").textContent === "↑");
    assert.ok(await send.isDisabled());
    assert.equal(stops, 1);
    assert.equal(requests, 3);
    assert.equal(await input.inputValue(), "Course only");
    await course.selectOption("general");
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(await input.inputValue(), "Main only");
    console.log("23G late history ignored, drafts isolated, failed refresh allows one stop without resending");
    // Reopening during an in-flight background acknowledgement must not
    // replay the question. The GET after the acknowledgement resumes polling.
    broken = false;
    await course.selectOption(id);
    await page.locator(".docs-study form textarea:enabled").waitFor();
    if (await thread.inputValue() !== threadId) {
      await thread.selectOption(threadId);
      await page.locator(".docs-study form textarea:enabled").waitFor();
    }
    // The history read already includes this question. The lost receipt
    // must neither start another set nor duplicate its row after refresh.
    const attempts = [];
    await page.route("**" + prefix + "/chat", r => {
      attempts.push(r.request().postDataJSON().requestId);
      if (attempts.length === 1) return r.abort("failed");
      return r.fulfill({ status: 202, json: {
        job: { ...job, status: "completed", revision: 3, content: "Prior set completed" },
        message: { role: "user", id: job.messageId, content: "Course task" }
      } });
    }, { times: 2 });
    const lost = page.waitForEvent("requestfailed", req =>
      req.method() === "POST" && new URL(req.url()).pathname === prefix + "/chat");
    await input.fill("Course task");
    await send.click();
    await lost;
    await page.locator(".docs-study form textarea:enabled").waitFor();
    await page.locator(".ds-refresh").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(await input.inputValue(), "Course task");
    assert.equal(attempts.length, 1);
    await send.click();
    await page.locator(".ds-answer").filter({ hasText: "Prior set completed" }).waitFor();
    assert.ok(attempts[0]);
    assert.equal(attempts[1], attempts[0]);
    assert.equal(await page.locator(".ds-question").count(), 1);
    await page.locator(".ds-refresh").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    console.log("SB30D Docs lost receipt retains request ID and one historical question");

    let acknowledge, posted, newId;
    const accepted = new Promise(resolve => { posted = resolve; });
    const hold = new Promise(resolve => { acknowledge = resolve; });
    await page.route("**" + prefix + "/chat", async r => {
      submissions++;
      newId = r.request().postDataJSON().requestId;
      assert.equal(r.request().postDataJSON().conversationId, threadId);
      posted();
      await hold;
      await r.fulfill({ status: 202, json: { job, message: { role: "user", id: job.messageId, content: "Course task" } } });
    });
    await input.fill("Course task");
    await send.click();
    await accepted;
    await page.locator(".ds-close").click();
    await page.locator(".ds-toggle").click();
    const refreshed = page.waitForResponse(r => r.url().includes(prefix + "/study-jobs?"), { timeout: 10000 });
    acknowledge();
    await refreshed;
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(submissions, 1);
    assert.ok(newId && newId !== attempts[0]);
    assert.equal(await send.textContent(), "■");
    assert.equal(await page.locator(".ds-question").count(), 1);
    console.log("23G one background submission across collapse, progress rechecked on acknowledgement");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
};
