const assert = require("node:assert/strict");
const Model = require("../../public/office-model");

module.exports = async function checkDocsStudy(browser, base, signUp) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  try {
    const user = await signUp(context, base, "Split");
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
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

    let requests = 0;
    await page.route("**/api/courses/general/chat", async route => {
      const payload = route.request().postDataJSON();
      requests++;
      assert.equal(payload.conversationId, "default");
      assert.ok(payload.message.includes("Original statement."));
      const messages = [{ role: "user", id: "q" + requests, content: payload.message },
        { role: "assistant", id: "a" + requests, content: "Revised statement." }];
      await route.fulfill({ json: { messages } });
    });
    async function ask(question) {
      await editor.press("ControlOrMeta+a");
      await page.locator(".ds-cite").click();
      await page.locator(".ds-quote").waitFor();
      assert.equal(await editor.evaluate(el => el.editor.state.selection.empty), true);
      await input.fill(question);
      await send.click();
      await page.waitForFunction(() => document.querySelector(".docs-study form textarea").value === "");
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
    for (const width of [1024, 390, 1600]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction(() => document.querySelector(".docs-study").clientWidth <= innerWidth);
      assert.equal(await input.inputValue(), "Keep my draft");
      assert.equal(await editor.textContent(), "Original statement. Extra");
    }
    await page.locator(".ds-close").click();
    await page.locator('[data-action="office-view-library"]').click();
    // Returning to the library awaits the document save. Reopen the persisted
    // document to verify that only the author's last edit survived.
    const card = page.locator('[data-action="office-library-open"][data-id="office_browser_split"]');
    await card.waitFor();
    assert.equal(await page.locator(".docs-study").count(), 0);
    await card.click();
    await editor.waitFor();
    assert.equal(await editor.textContent(), "Original statement. Extra");
    assert.equal(await page.locator(".docs-study").isVisible(), false);
    await page.locator(".ds-toggle").click();
    await page.locator(".docs-study form textarea:enabled").waitFor();
    assert.equal(await input.inputValue(), "Keep my draft");
    console.log("23G draft restored after returning to the same document");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
};
