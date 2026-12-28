"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const read = file => fs.readFileSync(path.join(__dirname, "../public", file), "utf8");
const scripts = [...read("index.html").matchAll(/<script\b[^>]*src="\/([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
const start = scripts.indexOf("core/modules.js"), end = scripts.indexOf("app.js");
const entry = read("app.js");
const modules = scripts.slice(start + 1, end);

test("workspace loads one factory per script and registers each action once", () => {
  assert.ok(start >= 0 && end > start);
  const window = {};
  const context = vm.createContext({ window });
  vm.runInContext(read(scripts[start]), context);
  const factories = window.StudyBridgeModules;
  const handlers = new Map();
  for (const file of modules) {
    const before = Object.keys(factories);
    vm.runInContext(read(file), context, { filename: file });
    const added = Object.keys(factories).filter(key => !before.includes(key));
    assert.equal(added.length, 1, file);
    const [key] = added;
    if (!key.endsWith("Actions")) continue;
    factories[key]({ onAction(names, run) {
      for (const name of [].concat(names)) {
        assert.ok(!handlers.has(name), name);
        assert.equal(typeof run, "function");
        handlers.set(name, key);
      }
    } });
  }
  const initialized = [...entry.matchAll(/modules\.(\w+)\(context\)/g)].map(m => m[1]);
  assert.deepEqual(initialized.sort(), Object.keys(factories).sort());
  for (const name of ["login", "logout", "daily-*", "send-chat", "study-open-docs", "stop-chat",
    "confirm-schedule", "refresh-release-queue", "tool-mode", "mailbox-*"]) assert.ok(handlers.has(name), name);
});

test("workspace peers only use declared context, runtime fields and controller exports", () => {
  const fields = new Set(entry.match(/const runtime = \{([\s\S]*?)\n  \};/)[1].match(/^    \w+(?=:)/gm).map(s => s.trim()));
  const context = new Set(entry.match(/const context = \{([\s\S]*?)\n  \};/)[1].match(/[\w$]+/g));
  const controllers = new Map();
  const sources = modules.map(read);
  for (const source of sources) {
    const [, name, parameters] = source.match(/StudyBridgeModules\.(\w+) = function \(\{([^}]+)\}\)/);
    for (const param of parameters.match(/[\w$]+/g)) assert.ok(context.has(param), name + " needs " + param);
    if (!entry.includes("features." + name + " = modules." + name + "(context)")) continue;
    const exports = source.match(/\n  return \{\n([^}]+)\n  \};\n\};\s*$/);
    assert.ok(exports, name);
    controllers.set(name, new Set(exports[1].match(/[\w$]+/g)));
  }
  for (const source of [entry, ...sources]) {
    for (const [, key] of source.matchAll(/\bruntime\.(\w+)/g)) assert.ok(fields.has(key), key);
    for (const [reference, key, member] of source.matchAll(/\bfeatures\.(\w+)\.(\w+)/g)) {
      assert.ok(controllers.get(key)?.has(member), reference);
    }
  }
});
