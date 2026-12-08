const { test } = require("node:test");
const assert = require("node:assert/strict");
const { render, renderBlocks } = require("../public/markdown");
const { subject, lookup } = require("../public/reply-illustrations");

test("reply images accept distinct public subjects, with the same limit while streaming and after reload", () => {
  const image = title => `![示意图](https://en.wikipedia.org/wiki/${title})`;
  const source = ["Page_of_Wands", "Page_of_Wands", "Normal_distribution", "Unit_circle", "Ellipse"].map(image).join("\n\n");
  for (const text of [source, source.slice(0, 74)]) assert.equal(renderBlocks(text, true).join(""), render(text, true));
  assert.equal((render(source, true).match(/<sb-reply-image>/g) || []).length, 3);
  assert.doesNotMatch(render(source), /sb-reply-image/);
  assert.doesNotMatch(render(`[${image("Sun")}](https://example.org)`, true), /sb-reply-image/);
  for (const url of ["https://tracking.example/x.png", "https://en.wikipedia.org.evil.example/wiki/A", "https://en.wikipedia.org/wiki/File:Private", "https://en.wikipedia.org/wiki/A%2FB", "https://en.wikipedia.org/wiki/A?q=private"]) {
    assert.equal(subject(url), null);
    assert.doesNotMatch(render(`![label](${url})`, true), /<img|sb-reply-image/);
  }
  assert.deepEqual(subject("https://zh.wikipedia.org/wiki/正态分布"), { lang: "zh", title: "正态分布" });
});

test("thumbnail lookups share requests, omit credentials, and return only Commons media", async () => {
  const source = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/example.png/500px-example.png";
  const page = { thumbnail: { source, width: 500, height: 260 }, pageimage: "example.png" };
  let calls = 0;
  const resolve = lookup(async (href, options) => {
    calls++;
    const url = new URL(href);
    assert.equal(url.origin, "https://en.wikipedia.org");
    assert.equal(url.searchParams.get("pilicense"), "free");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    return { ok: true, json: async () => ({ query: { pages: [page] } }) };
  });
  const cards = await resolve("en", "Page of Wands (tarot card)");
  assert.match(cards.src, /330px-Wands11.jpg$/);
  assert.equal(calls, 0);
  const first = resolve("en", "Unit circle");
  assert.equal(first, resolve("en", "Unit circle"));
  assert.equal((await first).src, source);
  assert.equal(calls, 1);
  page.pageprops = { disambiguation: "" };
  assert.equal(await resolve("en", "Ambiguous"), null);
  delete page.pageprops;
  page.thumbnail.source = "https://tracking.example/pixel.png";
  assert.equal(await resolve("en", "Unknown"), null);
  const offline = lookup(async () => { throw Error("offline"); });
  assert.equal(await offline("en", "Ellipse"), null);
});
