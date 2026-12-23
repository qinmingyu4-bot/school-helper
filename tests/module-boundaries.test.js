"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const NEXT = require("../lib/routes/next");

test("browser entry registers each feature once and assigns one owner per action", () => {
  const read = file => fs.readFileSync(path.join(__dirname, "../public", file), "utf8");
  const scripts = [...read("index.html").matchAll(/<script\b[^>]*src="\/([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
  const start = scripts.indexOf("core/modules.js"), end = scripts.indexOf("app.js");
  assert.ok(start >= 0 && end > start);
  const window = {};
  const context = vm.createContext({ window });
  vm.runInContext(read(scripts[start]), context);
  const factories = window.StudyBridgeModules;
  const handlers = new Map();
  for (const file of scripts.slice(start + 1, end)) {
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
  const initialized = [...read("app.js").matchAll(/factories\.(\w+)\(shared\)/g)].map(match => match[1]);
  assert.deepEqual(initialized.sort(), Object.keys(factories).sort());
  for (const name of ["login", "logout", "wechat-login", "daily-*", "send-chat", "remove-file-reference",
    "coadmin-upgrade", "confirm-schedule", "send-dm", "community-post", "tool-mode", "mailbox-*"]) {
    assert.ok(handlers.has(name), name);
  }
});

test("a handled grade request stops dispatch even when the responder returns undefined", async () => {
  const errors = [];
  const grades = require("../lib/routes/grades")({
    currentUser: async () => null, sendError: (_, code) => { errors.push(code); }
  });
  const request = async path => grades({ method: "GET", url: path }, {}, new URL(path, "http://localhost"), "GET");
  assert.equal(await request("/api/grade-planner-extra"), NEXT);
  assert.equal(await request("/api/grade-planner"), undefined);
  assert.deepEqual(errors, [401]);
});

test("course routes validate ownership before passing a request to the study handlers", async () => {
  const calls = [];
  const courses = require("../lib/routes/courses")({
    requireUser: async () => ({ id: "alice" }),
    getChatCourse: async (owner, id) => owner === "alice" && id === "math" ? { id } : null,
    sendError: (_, code) => { calls.push(code); },
    routeStudy: async (_req, _res, _url, _method, context) => { calls.push([context.user.id, context.courseId, context.child]); }
  });
  function request(path) {
    return courses({ method: "GET", url: path }, {}, new URL(path, "http://localhost"), "GET");
  }
  assert.equal(await request("/api/unknown"), NEXT);
  assert.equal(await request("/api/courses/other/messages"), undefined);
  assert.equal(await request("/api/courses/math/messages"), undefined);
  assert.deepEqual(calls, [404, ["alice", "math", "messages"]]);
});
