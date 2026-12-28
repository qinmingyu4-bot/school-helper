"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { checkModuleCycles } = require("../scripts/check-module-cycles");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");

test("server modules access browser rules through shared contracts only", () => {
  const root = path.resolve(__dirname, "..");
  checkModuleCycles(root, (file, deps) => {
    if (file === "server.js" || file.startsWith("lib/")) {
      assert.deepEqual(deps.filter(name => name.startsWith("public/")), [], file);
    }
    if (file.startsWith("shared/")) {
      assert.ok(deps.every(name => name.startsWith("public/")), file);
    }
  });
});

test("web and server agree on upload limits, course keys and default chats", () => {
  const shared = require("../shared/study");
  for (const [name, globalName, rule] of [
    ["upload-limits", "StudyBridgeUploadLimits", require("../shared/files").uploadLimits],
    ["chat-spaces", "StudyBridgeChatSpaces", shared.chatSpaces],
    ["course-conversations", "StudyBridgeCourseConversations", shared.courseConversations]
  ]) {
    const browser = {};
    vm.runInNewContext(fs.readFileSync(require.resolve("../public/" + name), "utf8"), browser);
    const loaded = browser[globalName];
    assert.ok(loaded);
    assert.deepEqual(JSON.parse(JSON.stringify(loaded)), JSON.parse(JSON.stringify(rule)));
    if (name === "course-conversations") assert.equal(loaded.key("a", "b", "c"), rule.key("a", "b", "c"));
  }
});
