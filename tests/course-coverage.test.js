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

const numberedDocs = ["Lecture 01", "第二讲", "Lecture 3", "第四讲", "Lecture 10",
  "Chapter 1", "第二章", "Chapter 03", "第四章"].map((title, i) => ({
  title, id: String(i + 1), text: "BEGIN_" + i + " " + ("content" + i + " ").repeat(1600) + "END_" + i
}));
function selectUnits(message, docs = numberedDocs) {
  return requestedStudySources({ ...background, documents: docs, mode: "review", message });
}

test("23F-7 Chinese ranges, shorthand and mixed numerals select every requested unit", () => {
  for (const range of ["第一讲到第三讲", "第1讲到3", "第一至三讲", "第1至第3讲", "第１～３讲", "第3讲至第1讲",
    "第 一 讲 到 第 ３ 讲", "第一讲到3讲", "第一、二、三讲", "Lectures 1–3"]) {
    const result = selectUnits("总结" + range);
    assert.deepEqual(result.documents, numberedDocs.slice(0, 3), range);
    assert.deepEqual(result.missing, [], range);
    assert.deepEqual(result.attachments, [], range);
  }
  for (const range of ["第一章至第三章", "第一到三章", "第1-第三章", "第1章到第3章", "Chapters 1 to 3"]) {
    assert.deepEqual(selectUnits("总结" + range).documents, numberedDocs.slice(5, 8), range);
  }
});

test("23F-7 lists do not imply ranges, mix chapters with lectures or consume question counts", () => {
  for (const [message, ids] of [["第一讲与第三讲", [1, 3]], ["第一、三讲", [1, 3]],
    ["第一讲和第三章", [1, 8]], ["第1讲，第3章", [1, 8]], ["第一讲，3道题", [1]],
    ["第1章和第3讲", [3, 6]], ["总结第十讲", [5]], ["第一讲至第三讲、第三讲", [1, 2, 3]]]) {
    assert.deepEqual(selectUnits(message).documents.map(doc => Number(doc.id)), ids, message);
  }
  const grouped = [{ title: "第九至十一讲.pdf" }, { title: "Chapter 10" }];
  assert.deepEqual(selectUnits("第十讲", grouped).documents, grouped.slice(0, 1));
  const result = selectUnits("第九讲到第十二讲");
  assert.deepEqual(result.missing, ["Lecture 9", "Lecture 11", "Lecture 12"]);
});

test("23F-7 chat and PDF jobs include middle units even when search only finds the first", async () => {
  for (const [message, offset] of [["总结第一讲到第三讲", 0], ["总结第一章至第三章", 5]]) {
    const result = await request(message, "review", {documents: numberedDocs});
    const db = {getCourse: async () => ({name:"Math"}), listDocuments:async () => numberedDocs,
      listMessages:async () => [], listChatAttachments:async () => latest};
    const pdf = await courseContext(db, "student", "math", message + "的公式表", {});
    for (const doc of numberedDocs.slice(offset, offset + 3)) {
      assert.ok(result.materialContext.includes(doc.text), message + " chat " + doc.title);
      assert.ok(pdf.text.includes(doc.text), message + " PDF " + doc.title);
    }
    const documents = numberedDocs.filter(doc => doc !== numberedDocs[offset + 1]);
    const gap = offset ? "Chapter 2" : "Lecture 2";
    assert.ok((await request(message, "review", {documents})).notice.includes(gap));
    const partial = await courseContext({...db, listDocuments:async () => documents}, "student","math",message,{});
    assert.ok(partial.notice.includes(gap));
  }
});

test("23F-8 distinguish counts from lecture and chapter numbers in bilingual prompts", () => {
  for (const [message, ids] of [
    ["Lecture 1，3 道题", [1]], ["Lecture 1, 3 questions", [1]],
    ["Lecture 1 and 2, 5 MCQs", [1, 2]], ["Lecture 1, 2-3 practice problems", [1]],
    ["Chapter 1, 3 pages", [6]], ["Lecture 1, 10 multiple-choice questions", [1]],
    ["Chapter 1, 2页公式表", [6]], ["Lecture 1, 2 and 3", [1, 2, 3]],
    ["Lecture 1 and Lecture 3 questions", [1, 3]],
    ["Lectures 1-3 questions", [1, 2, 3]], ["Chapters 1, 2, and 4", [6, 7, 9]], ["Lectures 1 through 3", [1, 2, 3]],
    ["Lectures 3 through 1", [1, 2, 3]], ["Lecture 1, 2, and 3, 8题", [1, 2, 3]]
  ]) {
    const selected = selectUnits(message);
    assert.deepEqual(selected.documents.map(doc => Number(doc.id)), ids, message);
    assert.deepEqual(selected.missing, [], message);
  }
});

test("23F-8 chat and PDF requests report a missing lecture, never a question count", async () => {
  const documents = numberedDocs.filter(doc => doc.id !== "2");
  const db = {getCourse: async () => ({name:"Math"}), listDocuments: async () => documents,
    listMessages: async () => [], listChatAttachments: async () => latest};
  const message = "Lectures 1 through 3, 8 questions";
  const chat = await request(message, "exam", {documents});
  const pdf = await courseContext(db, "student", "math", message, {});
  for (const [text, notice] of [[chat.materialContext, chat.notice], [pdf.text, pdf.notice]]) {
    for (const i of [0, 2]) assert.ok(text.includes(numberedDocs[i].text));
    assert.match(notice, /Lecture 2/);
    assert.doesNotMatch(notice, /Lecture 8/);
  }
});
