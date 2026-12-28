"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const read = name => fs.readFileSync(require.resolve("../../public/" + name), "utf8");
const entry = read("app");
const names = [...entry.matchAll(/features\.(\w+) = modules\./g)].map(m => m[1]);

// Unit tests inject live doubles for the peers of the controller under test.
// Full browser tests exercise the real controller graph and startup order.
function context(values) {
  const sandbox = vm.createContext(values);
  sandbox.features = Object.fromEntries(names.map(name => [name, sandbox]));
  sandbox.runtime = sandbox;
  sandbox.releaseQueueView ??= {};
  return sandbox;
}

function source(...files) {
  return files.map(name => {
    if (name === "app") return entry;
    const text = read(name);
    const begin = text.indexOf("\n}) {\n");
    const end = text.lastIndexOf("\n  return {\n");
    assert.ok(begin > 0, name);
    return text.slice(begin + 6, end > begin ? end : text.lastIndexOf("\n};"));
  }).join("\n");
}

function section(file, from, to) {
  const code = source(file);
  const start = code.indexOf(from);
  const end = to ? code.indexOf(to, start + from.length) : code.length;
  assert.ok(start >= 0 && end > start, file + " / " + from);
  return code.slice(start, end);
}

function actions(...files) {
  return [section("app", "  const handlers =", "  async function selectSidebarPage("), source(...files)].join("\n");
}

module.exports = { context, source, section, actions };
