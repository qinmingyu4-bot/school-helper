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
  await page.setContent('<main class="reply-content"></main>');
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
});
