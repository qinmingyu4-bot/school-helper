"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { transformSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const manual = read("docs/module-map.md");
const [modules, regressions] = manual.split("## 旧故障与回归用例");
const paths = text => [...text.matchAll(/`([^\s`]+\.[\w]+)`/g)].map(match => match[1]);

test("each public page has an owner, a state source and a regression test in the module map", () => {
  for (const file of new Set(paths(manual))) {
    assert.ok(fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(), "Missing module map file: " + file);
  }
  const mapped = new Set();
  for (const row of modules.split("\n").filter(line => /^\| (?!场景与入口|---)/.test(line))) {
    const cells = row.split("|").slice(1, -1).map(cell => cell.trim());
    assert.ok(cells.length === 4 && cells.every(Boolean), row);
    assert.ok(paths(cells[2]).length > 0, "Missing maintenance file: " + row);
    assert.ok(paths(cells[3]).some(file => /^tests\/[^/]+(?:\.test\.js|\.py)$/.test(file)), "Missing test: " + row);
    for (const file of paths(cells[0])) mapped.add(file);
  }
  for (const name of fs.readdirSync(path.join(root, "public"), { recursive: true })) {
    if (/\.html$/i.test(name)) assert.ok(mapped.has("public/" + name.split(path.sep).join("/")), "Unmapped page: " + name);
  }
});

test("registered regressions have active named tests in the standard test suite", () => {
  const ids = new Set();
  const cases = new Map();
  for (const row of regressions.split("\n").filter(line => line.startsWith("| R"))) {
    const [, id, issue, owner, spec, title] = row.split("|").map(cell => cell.trim());
    const [file] = paths(spec);
    assert.ok(!ids.has(id) && issue && paths(owner).length && /^tests\/[^/]+\.test\.js$/.test(file), row);
    ids.add(id);
    if (!cases.has(file)) {
      // Strip comments and normalize formatting without loading or running the test file.
      const { code } = transformSync(read(file), { legalComments: "none" });
      cases.set(file, new Set([...code.matchAll(/^test\("([^"]+)", (?:\{ timeout: \d+(?:e\d+)? \}, )?(?:async )?(?:\(|\w+ =>)/gm)].map(m => m[1])));
    }
    assert.ok(cases.get(file).has(title), "Missing or disabled regression " + id + " " + issue + " in " + file + ": " + title);
  }
  // A missing row must fail too. Checking only the remaining rows hides deletions.
  // R101–104 run as parameterized, private-beta or Python checks.
  const required = [...Array.from({length:100}, (_, i) => i + 1), ...Array.from({length:43}, (_, i) => i + 105)];
  for (const n of required) {
    const id = "R" + String(n).padStart(2, "0");
    assert.ok(ids.has(id), "Missing regression in docs/module-map.md: " + id);
  }
});
