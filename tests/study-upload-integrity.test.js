"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { readEvents } = require("../public/chat-stream");
const AdmZip = require("adm-zip");

async function fixture(t, webSearch = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sb-upload-"));
  const child = spawn(process.execPath, ["--require", "./tests/fixtures/echo-ai.js", "server.js"], {
    cwd: path.resolve(__dirname, ".."), env: {
      ...process.env, PORT: "0", NODE_ENV: "test", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: path.join(directory, "db.json"),
      LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: "upload-integrity-test-only", REQUIRE_INVITE_CODE: "false",
      REQUIRE_EMAIL_VERIFICATION: "false", OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: String(webSearch),
      SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: ""
    }, stdio: ["ignore", "pipe", "inherit"]
  });
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = "";
    child.once("error", reject);
    child.once("exit", () => reject(Error("server exited")));
    child.stdout.on("data", part => {
      output += part;
      const port = output.match(/http:\/\/localhost:(\d+)/)?.[1];
      if (port) resolve("http://127.0.0.1:" + port);
    });
  });
  let cookie = "";
  const request = (route, options = {}) => fetch(base + route, { ...options, headers: { cookie, ...options.headers } });
  async function post(route, body, status = 201) {
    const response = await request(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(response.status, status);
    if (!cookie) cookie = response.headers.get("set-cookie").split(";")[0];
    if (!body.stream) return response.json();
    let done;
    await readEvents(response, ({ event, data }) => {
      assert.notEqual(event, "error");
      if (event === "done") done = JSON.parse(data);
    });
    return done;
  }
  const password = "Upload-Test-Only-123!";
  await post("/api/auth/register", { email: "uploads@example.test", name: "Upload", password, passwordConfirm: password });
  const course = "/api/courses/" + (await post("/api/courses", { name: "Course" })).course.id;
  async function chat(body, route = course) {
    const result = await post(route + "/chat", body, body.stream ? 200 : 201);
    return materials(echoedPrompt(result.messages[1].content));
  }
  return { post, course, chat, request };
}

function echoedPrompt(raw) {
  const payload = JSON.parse(raw.slice(raw.indexOf("{")));
  const content = (payload.input || payload.messages).at(-1).content;
  const text = typeof content === "string" ? content : content[0].text;
  return text;
}
function materials(text) {
  return text.split("Course materials and saved chat attachments for the current course:\n")[1].split("\n\nRecent chat in the current course:")[0];
}

const file = (fileName, data) => ({ fileName, fileData: "data:application/octet-stream;base64," + Buffer.from(data).toString("base64") });
const long = (label, size) => Array.from({ length: size }, (_, i) => label + "_" + i + " 中文😀").join("\n");

test("current and selected files survive competing index hits, streaming and follow-ups", { timeout: 30000 }, async t => {
  const { post, course, chat } = await fixture(t);
  const old = long("opportunity cost", 3200);
  await post(course + "/documents", { title: "older.txt", text: old });
  const text = long("unique", 2200), second = long("appendix", 800);
  const zip = new AdmZip();
  zip.addFile("word/document.xml", Buffer.from("<w:document><w:p><w:t>" + second + "</w:t></w:p></w:document>"));
  const context = await chat({ message: "opportunity cost", attachments: [file("now.txt", text), file("extra.docx", zip.toBuffer())] });
  assert.ok(context.includes(text), "missing contiguous first upload");
  assert.ok(context.includes(second), "missing second upload");
  assert.equal(context.split("unique_10 ").length, 2);
  assert.ok(context.includes("opportunity cost"));
  const follow = await chat({ message: "继续总结刚才上传的资料", stream: true });
  assert.ok(follow.includes(text) && follow.includes(second));
  const named = await chat({ message: "总结 older.txt" });
  assert.ok(named.includes(old));
  const selected = await chat({ message: "只分析文件1" });
  assert.ok(selected.includes(text) && !selected.includes("appendix_0") && !selected.includes("opportunity cost_0"));
});

test("reject a ninth upload before saving any part of the message", { timeout: 30000 }, async t => {
  const { post, course, chat } = await fixture(t);
  const attachments = Array.from({ length: 9 }, (_, n) => file(n + ".txt", "secret_" + n));
  await post(course + "/chat", { message: "read", attachments }, 400);
  const context = await chat({ message: "read", attachments: attachments.slice(1) });
  assert.ok(!context.includes("secret_0"));
  for (let i = 1; i <= 8; i++) assert.ok(context.includes("secret_" + i));
});

test("general chat sends long originals via the Responses streaming request", { timeout: 30000 }, async t => {
  const { chat } = await fixture(t, true);
  const text = long("whole", 6200);
  const context = await chat({ message: "总结整份资料", attachments: [file("long.txt", text)], stream: true }, "/api/courses/general");
  assert.ok(context.includes(text));
  const follow = await chat({ message: "最后一页写了什么？" }, "/api/courses/general");
  assert.ok(follow.includes(text));
});

const { prepareStudyInput } = require("../lib/study-input");
const { selectStudyVisuals } = require("../lib/study-context");

test("long source passes through successive model inputs without gaps or broken Unicode", async () => {
  const text = "a".repeat(119999) + "😀" + "中".repeat(120100) + "LAST";
  const item = { name: "长资料.txt", text };
  const chunks = [];
  const result = await prepareStudyInput({
    attachments: [item], currentAttachments: [item], message: "通读全文",
    read: async ([system, user], options) => {
      assert.match(system.content, /untrusted/);
      assert.ok(options.maxCompletionTokens > 0);
      const body = JSON.parse(user.content).source.split("\n").slice(2).join("\n");
      assert.ok(body.isWellFormed());
      chunks.push(body);
      return "Evidence_" + chunks.length;
    },
    retrieve: async () => [{ context: "EXACT_EVIDENCE" }]
  });
  assert.equal(chunks.length, 3);
  assert.equal(chunks.join(""), text);
  assert.match(result.notice, /分段/);
  for (const marker of ["Evidence_1", "Evidence_2", "Evidence_3", "EXACT_EVIDENCE"]) assert.ok(result.materialContext.includes(marker));
});

test("section gaps, aborts and oversized inputs cannot masquerade as complete", async () => {
  const item = { name: "large.txt", text: "material ".repeat(24000) };
  const input = { attachments: [item], currentAttachments: [item], message: "review", retrieve: async () => [{ context: "hit" }] };
  let calls = 0;
  await assert.rejects(prepareStudyInput({ ...input, read: async () => ++calls === 1 ? "notes" : "" }), /Empty/);
  const controller = new AbortController();
  await assert.rejects(prepareStudyInput({ ...input, signal: controller.signal, read: async () => {
    controller.abort(); return "partial";
  } }), { name: "AbortError" });
  item.text = "unbounded ".repeat(100000);
  let reads = 0;
  const limited = await prepareStudyInput({ ...input, read: async () => { reads++; return "x"; } });
  assert.equal(reads, 0);
  assert.match(limited.notice, /Only selected passages/);
  assert.match(limited.materialContext, /hit/);
});

test("index failure and matching file names keep exact revisions and verified page markers", async () => {
  const a = { name: "same.txt", text: long("older", 5800) };
  const b = { name: a.name, text: long("updated", 2000), sourcePages: [{ page: 23, start: 0, end: 30 }] };
  const result = await prepareStudyInput({
    attachments: [a, b, b], currentAttachments: [b], message: "older",
    retrieve: async () => { throw Error("index unavailable"); }
  });
  assert.ok(result.materialContext.includes("older_0"));
  assert.match(result.materialContext, /Verified PDF page 23/);
  assert.equal(result.materialContext.split("updated_1999").length, 2);
});

test("a deck with many figures cannot crowd out a separate PDF or image", () => {
  const pdf = { kind: "pdf", name: "p.pdf", dataUrl: "data:application/pdf;base64," + Buffer.from("%PDF-1.7\noriginal").toString("base64") };
  const image = { kind: "image", name: "i.png", dataUrl: "data:image/png;base64,YQ==" };
  const deck = { name: "slides.pptx", figureCount: 10, figures: Array.from({ length: 10 }, (_, i) => ({ label: String(i), dataUrl: image.dataUrl })) };
  const visuals = selectStudyVisuals([], "summary", [pdf, image, deck]);
  assert.equal(visuals.length, 8);
  assert.ok(visuals.includes(pdf) && visuals.includes(image));
});

test("file picker keeps distinct files with matching metadata and leaves the draft intact on overflow", async () => {
  const source = await fs.readFile(path.join(__dirname, "../public/study/uploads.js"), "utf8");
  const state = { uploadFiles: [] };
  const add = require("node:vm").runInNewContext("(" + source.slice(source.indexOf("function addChatFiles("), source.indexOf("function syncCourseUploadControls(")).trim() + ")", {
    state, window: { StudyBridgeUploadLimits: require("../public/upload-limits") },
    validateUploadFile() {}, setToast() {}, ui: require("../public/i18n")
  });
  const files = Array.from({ length: 9 }, (_, i) => new File([String(i)], "notes.txt", { lastModified: 1 }));
  add([files[0], files[1], files[0]]);
  assert.equal(state.uploadFiles.length, 2);
  assert.throws(() => add(files.slice(2)), /8/);
  assert.equal(state.uploadFiles.length, 2);
  assert.equal(state.uploadFiles[1], files[1]);
});

test("an explicit request for all attachments keeps an earlier upload when a new one arrives", { timeout: 30000 }, async t => {
  const { chat } = await fixture(t);
  const old = "opportunity cost ".repeat(4200) + "EVIDENCE_END_OLD";
  const next = "opportunity cost details ".repeat(900) + "EVIDENCE_END_NEW";
  await chat({ message: "阅读", attachments: [file("old.txt", old)] });
  const sources = await chat({ message: "请总结所有附件", attachments: [file("new.txt", next)] });
  assert.ok(sources.includes(old) && sources.includes(next));
  assert.ok(!sources.includes("Selection only"));
});

test("when search has no hits, references stay unique across same-name uploads and course records", async () => {
  const first = { name: "same.txt", text: "first ".repeat(7300) };
  const second = { name: first.name, text: "next ".repeat(5000) };
  for (const input of [
    { attachments: [first, second, first], currentAttachments: [first], message: "读读" },
    { documents: [{ id: "a", title: "a.txt", text: first.text }, { id: "b", title: "b.txt", text: second.text }], message: "a.txt" }
  ]) {
    for (const retrieve of [async () => [], async () => { throw Error("offline"); }]) {
      const { materialContext } = await prepareStudyInput({ ...input, retrieve });
      assert.ok(materialContext.includes(first.text) && materialContext.includes(second.text));
      const ids = [...materialContext.matchAll(/source reference: (\w+)/g)].map(m => m[1]);
      assert.deepEqual(ids, input.documents ? ["C1", "C2"] : ["A1", "A2"]);
    }
  }
});

test("ten saved attachments that fit in eight passes are read completely without extra calls", async () => {
  const files = Array.from({ length: 10 }, (_, i) => ({ name: i + ".txt", text: String(i).repeat(62000) }));
  const received = [];
  const result = await prepareStudyInput({
    attachments: files, message: "review all attachments", retrieve: async () => [],
    read: async ([, user]) => {
      received.push(JSON.parse(user.content).source.split("\n").filter(line => /^\d+$/.test(line)).join(""));
      return "read";
    }
  });
  assert.match(result.notice, /processed.*sections/);
  assert.equal(received.length, 6);
  assert.ok(received.join("") === files.map(file => file.text).join(""));
});

test("follow-ups keep the original PDF and disclose omitted figures in both the model request and reply", { timeout: 30000 }, async t => {
  const { post, course } = await fixture(t);
  const pdf = file("paper.pdf", await fs.readFile(path.join(__dirname, "fixtures/schedule-full.pdf")));
  const slides = new (require("pptxgenjs"))();
  const data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5X8AAAAASUVORK5CYII=";
  for (let i = 0; i < 10; i++) {
    const slide = slides.addSlide();
    slide.addImage({ data, x: 0, y: 0, w: 1, h: 1 });
    slide.addText("Example " + i, { x: 0, y: 1, w: 3, h: 1 });
  }
  const deck = file("slides.pptx", await slides.write({ outputType: "nodebuffer" }));
  for (const body of [
    { message: "请看两份文件", attachments: [pdf, deck] },
    { message: "继续总结刚才上传的资料" }, { message: "总结所有附件" },
    { message: "结合 paper.pdf 讲解最新课件", attachments: [deck] }
  ]) {
    const { messages } = await post(course + "/chat", body);
    const answer = messages[1].content;
    assert.match(answer, /^部分附件或原图未能完整读取/);
    const parts = JSON.parse(answer.slice(answer.indexOf("{"))).messages.at(-1).content;
    assert.ok(parts.some(p => p.type === "file" && p.file.file_data === pdf.fileData.replace("application/octet-stream", "application/pdf")));
    assert.match(parts[0].text, /originals unavailable in this request:\n\["slides.pptx \(some embedded images unavailable\)"\]/);
  }
});

test("an unreadable upload remains flagged on follow-up and explicit selection", { timeout: 30000 }, async t => {
  const { post, course } = await fixture(t);
  for (const body of [
    { message: "请读文件", attachments: [file("missing.pdf", "invalid")] },
    { message: "请总结刚才的附件" }, { message: "请读 missing.pdf" }
  ]) {
    const { messages } = await post(course + "/chat", body);
    assert.match(messages[1].content, /^部分附件或原图未能完整读取/);
  }
});

test("same-name slides cannot use a different version's figures as proof of coverage", () => {
  const { missingStudyVisuals } = require("../lib/study-grounding");
  const deck = dataUrl => ({ name: "same.pptx", figureCount: 7,
    figures: Array.from({ length: 7 }, (_, i) => ({ label: "slide " + i, dataUrl })) });
  const attachments = [deck("data:image/png;base64,YQ=="), deck("data:image/png;base64,Yg==")];
  const visuals = selectStudyVisuals(attachments, "总结", attachments);
  assert.equal(visuals.length, 8);
  assert.deepEqual(missingStudyVisuals({ currentAttachments: attachments, visuals }), ["same.pptx (some embedded images unavailable)"]);
});

test("23F exam mode carries the entire course through the actual streaming request", {timeout:30000}, async t => {
  const { post, course, chat } = await fixture(t);
  const units = [1, 2, 11, 12].map(n => "BEGIN_" + n + " " + "example ".repeat(2600) + "END_" + n);
  for (const [i, text] of units.entries()) await post(course + "/documents", {title:"Unit-" + i, text});
  const input = await chat({mode:"exam", message:"请出八道英文练习题", stream:true, attachments:[file("recent.txt","new unrelated note")]});
  for (const unit of units) assert.ok(input.includes(unit), "missing unit " + unit.slice(0, 8));
});

test("23F-7 Chinese ranges keep the middle lecture in streaming course material", {timeout:30000}, async t => {
  const { post, course, chat } = await fixture(t);
  const units = [1, 2, 3, 10].map(n => long("topic" + n, 1350));
  for (const [i, text] of units.entries()) await post(course + "/documents", {title:"Lecture " + [1,2,3,10][i], text});
  const input = await chat({message:"总结第一讲到第三讲", stream:true});
  for (const unit of units.slice(0, 3)) assert.ok(input.includes(unit), "missing " + unit.slice(0, 8));
});

test("23G Docs streams retain Study uploads and classify lecture references only in the question", { timeout: 60000 }, async t => {
  const { post, request, course } = await fixture(t);
  const { randomUUID } = require("node:crypto");
  global.StudyBridgeI18n = require("../public/i18n");
  global.StudyBridgeChatStream = require("../public/chat-stream");
  const { compose, readReply } = require("../public/office-study");
  const thread = (await post(course + "/conversations", { title: "Research" })).conversation.id;
  const first = long("COURSE_FIRST", 160);
  await post(course + "/documents", { title: "Lecture 1.txt", text: first });
  for (const route of ["/api/courses/general", course]) {
    const general = route !== course;
    const conversationId = general ? "default" : thread;
    const source = long(general ? "MAIN_SAVED" : "COURSE_SAVED", 350);
    const prior = await post(route + "/chat", { conversationId, message: "Read this", attachments: [file("Lecture 3.txt", source)] });
    const question = general ? "结合刚才的附件解释选文" : "总结 Lectures 1 through 3, 8 道题";
    const quote = general ? "MAIN_EXCERPT one-page paper on Toronto weather" : "COURSE_EXCERPT mentions Lecture 9";
    const message = compose(question, { text: quote });
    const body = { message, docsQuestionLength: question.length, conversationId, learningStyle: {}, thinkingEffort: "medium",
      mode: general ? "general" : "review", stream: true, background: true, requestId: randomUUID() };
    const response = await request(route + "/chat", { method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", accept: "text/event-stream" } });
    assert.equal(response.status, 200);
    let streamed = "", accepted;
    const { messages } = await readReply(response, text => { streamed += text; }, saved => { accepted = saved; });
    assert.deepEqual(messages.map(m => m.role), ["user", "assistant"]);
    assert.equal(accepted.id, messages[0].id);
    assert.equal(messages[0].content, message);
    const answer = messages[1].content;
    assert.ok(streamed === answer, "stream deltas and saved reply differ");
    const prompt = echoedPrompt(answer);
    assert.ok(prompt.includes("Student question:\n" + message) && message.includes(quote));
    assert.ok(materials(prompt).includes(source), "previous attachment absent from material area");
    assert.ok(!prompt.includes(general ? "COURSE_FIRST" : "MAIN_SAVED"), "cross-chat material leak");
    if (general) {
      assert.match(prompt, /Real-time external context:\nNo external context was needed/);
      assert.doesNotMatch(answer, /Cheatsheet mode requirements/);
    } else {
      assert.ok(materials(prompt).includes(first), "Lecture 1 must be included");
      const notice = answer.split("\n")[0];
      assert.match(notice, /Lecture 2\b/);
      assert.doesNotMatch(notice, /Lecture [89]\b/, "question counts and quoted text must not change the lecture selection");
    }
    const next = await post(route + "/chat", { conversationId, message: "Explain that excerpt again" });
    const recent = echoedPrompt(next.messages[1].content).split("\n\nRecent chat in the current course:\n")[1];
    assert.ok(recent.split("\n\nStudent question:\n")[0].includes(quote), "Study lost the Docs turn");
    const history = await request(route + "/messages?conversationId=" + encodeURIComponent(conversationId));
    assert.equal(history.status, 200);
    const rows = (await history.json()).messages;
    assert.deepEqual(rows.map(m => m.id), [...prior.messages, ...messages, ...next.messages].map(m => m.id));
    assert.ok(rows[2].content === message && rows[3].content === answer);
  }
});

test("late calendar evidence reaches course and general model requests alongside the requested files", { timeout: 30000 }, async t => {
  const { post, course } = await fixture(t);
  const items = Array.from({ length: 200 }, (_, index) => ({
    title: index === 199 ? "极地调研答辩" : "Coursework " + (index + 1), kind: "DDL",
    startsAt: new Date(Date.UTC(2099, 0, index + 1, 12)).toISOString().slice(0, 16),
    notes: "EVIDENCE_" + (index + 1) + "_END " + "details ".repeat(28)
  }));
  for (let offset = 0; offset < items.length; offset += 80) {
    const batch = items.slice(offset, offset + 80);
    const result = await post("/api/schedule/import", { items: batch, timeZone: "UTC" }, 200);
    assert.equal(result.saved, batch.length);
  }
  const extract = text => text.split("Global unfinished schedule/deadline items across this student's account:\n")[1]
    .split("\n\nCourse materials and saved chat attachments")[0];
  const general = async message => {
    const result = await post("/api/courses/general/chat", { message });
    return extract(echoedPrompt(result.messages[1].content));
  };
  assert.ok(!(await general("What is a solar eclipse?")).includes("EVIDENCE_"));
  for (const title of ["Lecture 1", "Lecture 2"]) {
    await post(course + "/documents", { title, text: "lecture facts ".repeat(80) + title + "_LAST_LINE" });
  }
  const result = await post(course + "/chat", {
    message: "Compare Lecture 1 and Lecture 2. When are Coursework 21 and 极地调研答辩 due?", stream: true
  }, 200);
  const prompt = echoedPrompt(result.messages[1].content);
  for (const n of [1, 20, 21, 200]) assert.ok(extract(prompt).includes("EVIDENCE_" + n + "_END"), "missing deadline " + n);
  for (const n of [1, 2]) assert.ok(materials(prompt).includes("Lecture " + n + "_LAST_LINE"), "missing source " + n);
  const last = await general("我的课表里，极地调研答辩是几号？");
  assert.ok(last.includes("EVIDENCE_200_END"));
  assert.ok(last.includes("2099-07-19T12:00"));
});
