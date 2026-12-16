"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { requestedStudySources, prepareStudyInput } = require("../lib/study-input");
const { courseContext } = require("../lib/creative-context");
const { practiceQuestions } = require("../public/markdown");

const documents = [1, 2, 7, 10, 11, 12].map(n => ({
  id: String(n), title: "MAT_Lecture-" + String(n).padStart(2, "0") + "_slides.pdf",
  text: "INTRO_" + n + "\n" + "neutral ".repeat(1200) + "FORMULA_" + n + "\n" + "neutral ".repeat(1200) + "END_" + n
}));
const latest = [{ kind: "text", name: "recent.txt", text: "a recent unrelated note" }];
const background = { documents, attachments: latest, latest };
const request = async (message, mode, extra) => {
  const input = { ...background, message, mode, ...extra };
  return prepareStudyInput({ ...input, requested: requestedStudySources(input),
    retrieve: async () => [{context: "only a hit from lecture 1"}] });
};
function everyChapter(text) {
  for (const doc of documents) assert.ok(text.includes(doc.text), "Missing full " + doc.title);
}

test("23F exam scope includes early, middle and late chapters even with a new upload", async () => {
  everyChapter((await request("请分析期末考试范围", "guided", {currentAttachments: latest})).materialContext);
});

test("23F PDF CheatSheet tool sees formulas and definitions outside the old 50k selection", async () => {
  const course = await courseContext({
    getCourse: async () => ({name: "MAT"}), listDocuments: async () => documents,
    listMessages: async () => [], listChatAttachments: async () => latest
  }, "user", "course", "做一份公式表", {});
  everyChapter(course.text);
});

test("23F mock exam receives every unit without forcing a practice paper to sample one chapter", async () => {
  everyChapter((await request("请根据课程资料出 8 道英文考试练习题", "exam")).materialContext);
});

test("23F full-course review overrides a recent isolated note in both languages", async () => {
  for (const message of ["全课程复习", "Review the entire course"]) {
    everyChapter((await request(message, "review")).materialContext);
  }
});

test("23F lecture identifiers handle padding, exact boundaries, ranges and unresolved titles", async () => {
  for (const [message, ids] of [["讲解 Lecture 1", ["1"]], ["第七讲", ["7"]], ["Lec 10-12", ["10","11","12"]]]) {
    const result = requestedStudySources({...background, message});
    assert.deepEqual(result.documents.map(d => d.id), ids);
    assert.deepEqual(result.attachments, []);
  }
  assert.match((await request("复习 Lecture 9", "review")).notice || "", /9/);
});

test("23F cross-chapter comparison keeps both requested lectures and skips unrelated matches", async () => {
  const result = await request("联系 Lecture 2 和 Lecture 11 的定义", "guided");
  for (const doc of documents) assert.equal(result.materialContext.includes(doc.text), ["2","11"].includes(doc.id));
  everyChapter((await request("帮我梳理跨章节知识关联", "guided")).materialContext);
});

test("23F a single concept still uses focused retrieval without reading the course in full", async () => {
  const result = await request("What is opportunity cost?", "guided", { read: async () => assert.fail("unnecessary model pass") });
  assert.match(result.materialContext, /only a hit/);
  assert.ok(!result.materialContext.includes("FORMULA_12"));
});

test("coverage notice retains interactive question numbering and grading for split stream markers", async () => {
  const { placeNotice } = require("../lib/study-scope");
  const { createChatDelivery } = require("../lib/chat-delivery");
  const practice = require("../lib/practice-exam");
  const { EventEmitter } = require("node:events");
  const paper = ":::exam\n# Midterm\n\n### 1.\nDefine flux.\n\n:::answer 2\n\n### 2.\nFind y.\n\n:::answer 1";
  const notice = "资料已分段处理。";
  const annotated = placeNotice(paper, notice);
  assert.deepEqual(practiceQuestions(annotated).map(item => item.number), ["1","2"]);
  const result = practice.prepare([{ id: "msg_paper", role: "assistant", content: annotated }],
    { paperId: "msg_paper", action: "submit", answers: {1:"flux", 2:"3"} });
  assert.equal(result.attempt.answers[2], "3");
  let saved, streamed = "";
  const delivery = createChatDelivery({
    db: { createMessage: async record => (saved = record) }, getChatCourse: async () => ({}),
    studyAnswerContext: async () => ({notice}), usage: { reached() {}, outcome() {}, failureKind() {} },
    callAi: async (_, model, stream) => { for (const char of paper) await stream.onDelta(char); return paper; }
  });
  const res = Object.assign(new EventEmitter(), { writeHead() {}, end() {}, write(chunk) {
    if (chunk.startsWith("event: delta")) streamed += JSON.parse(chunk.split("data: ")[1]).text;
  }});
  await delivery.streamCourseChat(null, res, {user:{id:"u"},course:{id:"c"},mode:"exam"}, {id:"q"});
  assert.equal(streamed, annotated);
  assert.equal(saved.content, streamed);
});

test("long CheatSheet defers all reading until the job has a signal, keeps sections and reports missing visuals", async () => {
  const doc = {id:"d", title:"slides.pdf", hasSourcePdf:true, text:"a".repeat(120000) + "b".repeat(60000)};
  const input = await courseContext({ getCourse: async () => ({name:"Physics"}), listDocuments:async () => [doc],
    listChatAttachments:async () => [], listMessages:async () => [], readMaterial: async () => null
  }, "student","course","课程公式表",{},true);
  const parts = [];
  const signal = new AbortController().signal;
  const result = await input.prepare(async ([, user], options) => {
    assert.equal(options.signal, signal);
    parts.push(JSON.parse(user.content).source.split("\n").slice(2).join("\n"));
    return "KEEP_UNIT_" + parts.length;
  }, signal);
  assert.ok(parts.join("") === doc.text);
  assert.ok(result.text.includes("KEEP_UNIT_1") && result.text.includes("KEEP_UNIT_2"));
  assert.match(result.notice, /分段/);
  assert.match(result.notice, /原件/);
});

test("chapter comparisons do not substitute lecture numbers or the most recent note", () => {
  const chapters = ["Chapter 02", "Chapter 11", "Chapter 12", "Lecture 2"].map(title => ({title}));
  for (const message of ["对比第二章和第十一章", "Compare Chapter 2 and Chapter 11"]) {
    const result = requestedStudySources({ ...background, documents: chapters, message });
    assert.deepEqual(result.documents, chapters.slice(0, 2));
    assert.deepEqual(result.missing, []);
  }
});

test("over-limit review samples every lecture in a 12-file course and discloses partial coverage", async () => {
  const lectures = Array.from({length:12}, (_, i) => ({
    id:String(i), title:"Lecture " + i, text:"TOPIC_" + i + "_" + "x".repeat(81000)
  }));
  const result = await request("全课程复习", "review", {documents:lectures, read:async () => assert.fail("over budget")});
  assert.match(result.notice, /仅使用部分/);
  for (const doc of lectures) assert.ok(result.materialContext.includes("TOPIC_" + doc.id + "_"));
  assert.ok(result.materialContext.length < 61000);
});

test("a numbered course PDF outranks eight unrelated chat images", async () => {
  const dataUrl = "data:application/pdf;base64," + Buffer.from("%PDF-1.7\n%%EOF").toString("base64");
  const course = await courseContext({
    getCourse: async () => ({name:"MAT"}), listMessages: async () => [],
    listDocuments: async () => [{id:"07", title:"MAT_Lecture07.pdf", text:"Q", hasSourcePdf:true}],
    listChatAttachments: async () => Array.from({length:8}, (_, i) => ({
      kind:"image", name:i+".png", dataUrl:"data:image/png;base64,YQ=="
    })),
    readMaterial: async () => ({kind:"pdf", name:"slides.pdf", dataUrl})
  }, "u", "c", "根据第七讲做公式表", {});
  assert.equal(course.pdfs[0]?.dataUrl, dataUrl);
  assert.equal(course.images.length, 7);
});
