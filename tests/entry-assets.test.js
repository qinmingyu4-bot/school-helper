"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkEntryAssets } = require("../scripts/check-entry-assets");

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-entries-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), contents);
  }
  return dir;
}

test("discover new pages, resolve navigation and ignore remote URLs, comments and script text", t => {
  const dir = fixture(t, {
    "login.html": '<a href="/login?authMode=register">Login</a><a href="#info">Info</a>',
    "demo/view.html": '<!-- <img src=x> --><img data-src="later" src=../ok.svg><img src="//cdn.invalid/icon">' +
      '<img srcset="data:image/png;base64,AAAA 1x, /ok.svg 2x"><script>const sample = "<img src=demo>"</script>' +
      '<link href="https://cdn.invalid/font"><video poster="./cover%20image.jpg?v=1#p"></video>',
    "ok.svg": "", "demo/cover image.jpg": ""
  });
  assert.deepEqual(checkEntryAssets(dir), { pages: ["demo/view.html", "login.html"], assets: 3 });
});

test("a broken local target identifies both the referring page and missing file", t => {
  for (const markup of ["<script src='./missing.js?v=1'></script>", '<img srcset="/a.png 1x, missing.js 2x">',
    '<style>div { background:url(missing.js) }</style>']) {
    const dir = fixture(t, { "login.html": markup, "a.png": "" });
    assert.throws(() => checkEntryAssets(dir), /public\/login\.html: .*missing\.js.*expected public\/missing\.js/);
  }
});

test("nested styles resolve their own URLs, including imports and fonts", t => {
  const dir = fixture(t, {
    "index.html": '<link href="css/page.css">',
    "css/page.css": '@import url("sub/theme.css?v=2"); /* url(/ignored) */',
    "css/sub/theme.css": '@import "../page.css"; @font-face { src: url(../font.woff2#v) }'
  });
  assert.throws(() => checkEntryAssets(dir), /public\/css\/sub\/theme\.css: .*expected public\/css\/font\.woff2/);
  fs.writeFileSync(path.join(dir, "css/font.woff2"), "font");
  assert.equal(checkEntryAssets(dir).assets, 3);
});
