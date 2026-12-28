"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { checkModuleCycles } = require("../scripts/check-module-cycles");

function project(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studybridge-modules-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), source);
  }
  return root;
}

test("shared dependencies are safe; ignore examples and external packages without executing sources", t => {
  const root = project(t, {
    "server.js": 'require("./lib/a"); require("./lib/b.cjs"); throw Error("do not run");',
    "lib/a.js": 'require("./shared"); // require("../server")',
    "lib/b.cjs": 'require("./shared"); require("third-party");',
    "lib/shared.js": 'module.exports = "require(\'../server\')";',
    "public/vendor/generated.js": 'require("./generated")',
    "tests/example.js": 'require("./example")'
  });
  const graph = {};
  assert.deepEqual(checkModuleCycles(root, (source, targets) => { graph[source] = targets; }), { modules: 4, edges: 4 });
  assert.deepEqual(graph["server.js"], ["lib/a.js", "lib/b.cjs"]);
  assert.deepEqual(graph["lib/a.js"], ["lib/shared.js"]);
  assert.deepEqual(graph["lib/shared.js"], []);
  assert.deepEqual(fs.readdirSync(root).sort(), ["lib", "public", "server.js", "tests"]);
});

test("the diagnostic identifies a complete local cycle, excluding its caller", t => {
  const root = project(t, {
    "server.js": 'require("./lib/a");',
    "lib/a.js": 'require("./b.cjs");',
    "lib/b.cjs": 'require("./a");'
  });
  assert.throws(() => checkModuleCycles(root), /Circular module dependency: lib\/a\.js -> lib\/b\.cjs -> lib\/a\.js/);
});

test("standalone browser modules and re-exports participate in cycle checks", t => {
  const root = project(t, {
    "client/editor.mjs": 'export { view } from "../public/ui/view.mjs";',
    "public/ui/view.mjs": 'import "../../client/editor.mjs"; export const view = 1;'
  });
  assert.throws(() => checkModuleCycles(root), /client\/editor\.mjs -> public\/ui\/view\.mjs -> client\/editor\.mjs/);
});

test("self-imports fail even outside the main entry graph", t => {
  const root = project(t, { "scripts/tool.js": 'require("./tool");' });
  assert.throws(() => checkModuleCycles(root), /scripts\/tool\.js -> scripts\/tool\.js/);
});

test("browser root URLs and versioned local imports cannot hide a cycle", t => {
  const root = project(t, {
    "public/notes.js": 'import("/export.mjs?v=1");',
    "public/export.mjs": 'import "./notes.js?v=2";'
  });
  assert.throws(() => checkModuleCycles(root), /public\/export\.mjs -> public\/notes\.js -> public\/export\.mjs/);
});

test("a caught import cannot hide a missing browser asset", t => {
  const root = project(t, {
    "public/notes.js": 'async function load(){ try { await import("/export.mjs?v=1"); } catch {} } load();'
  });
  assert.throws(() => checkModuleCycles(root), /Missing browser import in public\/notes\.js: \/export\.mjs\?v=1/);
});

test("an acyclic feature cannot import the application entry or reach through to a server script", t => {
  for (const [source, target, spec] of [
    ["lib/feature.js", "server.js", "../server"],
    ["lib/feature.js", "scripts/tool.js", "../scripts/tool"],
    ["public/view.js", "lib/database.js", "../lib/database"],
    ["public/view.js", "public/app.js", "/app.js?v=3"],
    ["client/view.mjs", "server.js", "../server.js"]
  ]) {
    const root = project(t, { [source]: 'import("' + spec + '");', [target]: 'throw Error("must never run")' });
    assert.throws(() => checkModuleCycles(root), error =>
      error.message.includes(source + " -> " + target), source + " imports " + target);
  }
});
