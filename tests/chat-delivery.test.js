"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createChatDelivery } = require("../lib/chat-delivery");

const context = { user: { id: "u" }, course: { id: "c" }, conversationId: "default", mode: "guided" };

async function stream({ save, generate, history = [] }) {
  const packets = [], writes = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead() {}, end() {}, write(chunk) { packets.push(chunk.split("\n")[0]); }
  });
  const db = {
    async createMessage(record, options) {
      assert.equal(options.courseGuard, context.course);
      writes.push(record);
      return save(record);
    },
    async listMessages(userId, courseId, limit, conversationId) {
      assert.deepEqual([userId, courseId, conversationId], ["u", "c", "default"]);
      return history;
    }
  };
  const delivery = createChatDelivery({ db, getChatCourse: async () => context.course,
    studyAnswerContext: async () => ({}), callAi: generate,
    usage: { reached() {}, outcome() {}, failureKind() {} } });
  await delivery.streamCourseChat(null, res, context, { id: "q" });
  return { last: packets.at(-1), writes };
}

test("a lost reply acknowledgment reconciles only the same answer, without inserting an interrupted duplicate", async () => {
  const history = [{ role: "assistant", id: "older", content: "answer" }];
  const { last, writes } = await stream({ history,
    generate: async () => "answer",
    save(record) { history.push(record); throw new Error("lost acknowledgment"); }
  });
  assert.equal(last, "event: done");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].interrupted, undefined);
});

test("a rejected write does not create a fallback row or reuse a different reply with the same text", async () => {
  const { last, writes } = await stream({ history: [{ role: "assistant", id: "older", content: "answer" }],
    generate: async (_, model, stream) => { await stream.onDelta("answer"); return "answer"; },
    save() { throw new Error("write rejected"); }
  });
  assert.equal(last, "event: error");
  assert.equal(writes.length, 1);
});

for (const text of ["", "part"]) test("provider interruption preserves only delivered content of length " + text.length, async () => {
  const { last, writes } = await stream({
    generate: async (_, model, stream) => { if (text) await stream.onDelta(text); throw new Error("offline"); },
    save: record => record
  });
  assert.equal(last, "event: error");
  assert.deepEqual(writes.map(row => [row.content, row.interrupted]), text ? [[text, true]] : []);
});
