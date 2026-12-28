"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { transformSync } = require("esbuild");

const read = file => fs.readFileSync(path.resolve(__dirname, "../public", file), "utf8");
const owners = ["workspace-base", "schedule-import", "classmates", "workspace-refinements",
  "creative-tools", "admin", "chat-stream", "study-composer"];
const css = Object.fromEntries(owners.map(name => [name, read(name + ".css")]));
const base = css["workspace-base"];

test("workspace styles parse and both entry points load the composer once after the base", () => {
  for (const [name, source] of Object.entries(css)) {
    const { warnings } = transformSync(source, { loader: "css", sourcefile: name + ".css", logLevel: "silent" });
    assert.deepEqual(warnings.map(w => w.text), [], name);
    assert.doesNotMatch(source, /@import\s/i, name);
  }
  for (const page of ["index.html", "sample-course.html"]) {
    const sheets = [...read(page).matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\/([^"?]+)\.css\b/g)].map(match => match[1]);
    for (const name of page === "index.html" ? owners : ["workspace-base", "study-composer"]) {
      assert.equal(sheets.filter(s => s === name).length, 1, page + " " + name);
    }
    assert.ok(sheets.indexOf("workspace-base") < sheets.indexOf("study-composer"));
  }
});

test("schedule, classmate and admin grids stay in their own responsive styles", () => {
  assert.doesNotMatch(base, /\.(?:schedule-item|classmates-layout|chat-panel|dm-list|dm|status-grid|user-row|invite-row)\b/);
  assert.match(css["schedule-import"], /\.schedule-item\s*\{[^}]*grid-template-columns/);
  assert.match(css.classmates, /\.classmates-workspace\s+\.dm-list\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css.classmates, /\.classmates-sidebar\s+\.mini-row\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.doesNotMatch(css["workspace-refinements"], /\.classmates-sidebar\s+\.mini-row\b/);
  assert.match(css.admin, /@media\s*\(max-width:\s*900px\)\s*\{\s*\.status-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(css.admin, /@container[^{]*\{[\s\S]*?\.admin-management\s+\.user-row\s*\{[^}]*grid-template-columns/);
});

test("tool tabs wrap in the workspace and note tabs still scroll on small screens", () => {
  assert.doesNotMatch(base + css["creative-tools"], /\.tools-tabs\s*\{/);
  assert.match(css["workspace-refinements"], /\.workspace\s+\.tools-tabs\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(read("course-notes.css"), /#courseNotesSlot\)\s*>\s*\.tools-tabs\s*\{[^}]*flex-wrap:\s*nowrap[^}]*overflow-x:\s*auto/);
});

test("study controls use the composer sizes, separate from the shared message stream", () => {
  assert.doesNotMatch(base + css["chat-stream"], /\.study-workspace\s+\.(?:send|attach|compose-row)\b/);
  assert.match(css["study-composer"], /\.composer-light\s+\.send\s*\{[^}]*min-width:/);
  assert.match(css["study-composer"], /\.composer-light\s+:is\(\.attach,\s*\.send\)\s*\{[^}]*min-width:\s*44px/);
});
