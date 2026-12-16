"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { root, recoveryRoot } = require("./helpers/rollback-root");
const { prepareStudyInput } = require("../lib/study-input");

// A second checkout is optional for ordinary CI, required for the release rehearsal.
// Each transition starts a fresh store and reopens only synthetic data.
for (const backend of ["local", "memoryDynamo"]) {
  test("30/32 " + backend + ": uploads remain readable and numbered across code switches", async t => {
    const previous = await recoveryRoot();
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-upload-switch-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const scope = ["alice", "general", "default"];
    const files = [], ids = [];
    let rows = new Map();
    for (const [i, version] of [previous, root, previous, root].entries()) {
      const load = name => require(path.join(version, name));
      const db = Object.create(load("lib/database").StudyBridgeDatabase.prototype);
      if (backend === "local") db.local = new (load("lib/local-store").LocalStore)(path.join(dir, "sample.json"));
      else {
        const memory = load("tests/helpers/community-dynamo").memoryDynamo();
        for (const [key, value] of rows) memory.rows.set(key, structuredClone(value));
        rows = memory.rows;
        db.dynamo = memory.store;
        const call = db.dynamo.call;
        db.dynamo.call = (op, body) => call(op, ["Query", "Scan"].includes(op) ? { ...body, Limit: 8 } : body);
      }
      const library = load("lib/chat-file-library");
      if (i < 3) {
        const id = "message-" + i, attachmentRef = "CHAT#" + i + "#" + id;
        const text = "start_" + i + "\n" + "lecture 中文😀\n".repeat(6200) + "end_" + i;
        const file = { name: "same.txt", kind: "text", text, size: Buffer.byteLength(text) };
        await db.createMessage({ id, userId: scope[0], courseId: scope[1], conversationId: scope[2],
          content: "Review", role: "user", attachmentRef }, {
          courseGuard: load("public/chat-spaces").general, attachments: [file]
        });
        ids.push(id);
        files.push(file);
      }
      const history = await db.listMessages(scope[0], scope[1], Infinity, scope[2]);
      assert.deepEqual(history.map(m => m.id).sort(), ids);
      const catalogue = await library.list(db, ...scope);
      assert.deepEqual(catalogue.map(entry => entry.number), files.map((_, j) => j + 1));
      assert.deepEqual(await library.list(db, "bob", scope[1], scope[2]), []);
      for (const [j, expected] of files.entries()) {
        const [file] = await library.resolve(db, ...scope, "文件" + (j + 1));
        assert.ok(file.text === expected.text);
        if (version === root) {
          const input = await prepareStudyInput({ attachments: [file], currentAttachments: [file] });
          assert.ok(input.materialContext.includes(expected.text));
        }
      }
    }
  });
}
