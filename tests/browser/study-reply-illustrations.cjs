const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");

test("study replies show an illustrated card, keep text on image failure and fit a phone", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const assets = path.resolve(__dirname, "../../public");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNomdMDRAwQCgAuvgaxtmE5tgAAAABJRU5ErkJggg==", "base64");
  await page.route("https://thumb.wikimedia.org/**", route =>
    route.request().url().includes("Wands11.jpg")
      ? route.fulfill({ contentType: "image/png", body: png })
      : route.abort("failed"));
  await page.setContent('<div class="study-workspace"><main class="reply-content"></main></div>');
  await page.addStyleTag({ path: path.join(assets, "reply-typography.css") });
  for (const script of ["vendor/markdown-it-15.0.3.min.js", "vendor/katex-0.18.2/katex.min.js",
    "math.js", "study-source-links.js", "reply-illustrations.js", "markdown.js"]) {
    await page.addScriptTag({ path: path.join(assets, script) });
  }
  await page.evaluate(() => {
    const source = "解读正文。\n\n![权杖侍从 · 逆位](https://en.wikipedia.org/wiki/Page_of_Wands)\n\n![圣杯侍从](https://en.wikipedia.org/wiki/Page_of_Cups)";
    window.StudyBridgeMarkdown.renderInto(document.querySelector("main"), source, true);
  });
  await page.waitForFunction(() => document.querySelector("img.reversed-tarot")?.naturalWidth > 0);
  const cards = page.locator("sb-reply-image");
  assert.match(await cards.first().locator("a").getAttribute("href"), /File:Wands11\.jpg$/);
  await page.waitForFunction(() => {
    const card = document.querySelectorAll("sb-reply-image")[1];
    return card?.loading === false && !card.querySelector("img") && card.querySelector("a").href.endsWith("/Page_of_Cups");
  });
  assert.match(await page.locator("main").innerText(), /解读正文/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await t.test("Study source visibility applies to existing reply nodes", async () => {
    const href = `/api/courses/demo/study-source/task_${"a".repeat(40)}?ref=1`;
    await page.evaluate(href => {
      const reply = `A conclusion (Source: Course pack, p. 2). [Worksheet](https://example.test/worksheet)\n\n（来源：[原文](${href})）`;
      window.StudyBridgeMarkdown.renderInto(document.querySelector("main"), reply, true);
    }, href);
    const annotation = page.locator(".study-source-annotation");
    const disclosure = page.locator(".study-source-disclosure");
    assert.equal(await annotation.count(), 1);
    assert.equal(await disclosure.count(), 1);
    assert.equal(await annotation.isVisible(), false);
    assert.equal(await disclosure.isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Worksheet" }).isVisible(), true);

    await page.evaluate(() => document.documentElement.dataset.sbReplySources = "show");
    assert.equal(await annotation.isVisible(), true);
    await disclosure.locator("summary").click();
    const original = disclosure.getByRole("link", { name: "原文" });
    assert.equal(await original.getAttribute("href"), href);
    assert.equal(await original.isVisible(), true);

    await page.evaluate(() => delete document.documentElement.dataset.sbReplySources);
    assert.equal(await annotation.isVisible(), false);
    assert.equal(await original.isVisible(), false);
  });
});
