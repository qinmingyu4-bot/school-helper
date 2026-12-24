"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");

test("homepage footer links to the public production status site in both languages", () => {
  const page = readFileSync(path.join(__dirname, "../public/landing.html"), "utf8");
  const footer = page.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1] || "";
  assert.ok(footer.includes('<a href="https://status.studybridge.ink/">服务状态</a>'));
  assert.equal(require("../public/i18n-en.js")["服务状态"], "Service status");
  assert.equal(page.split("status.studybridge.ink").length, 2);
});
