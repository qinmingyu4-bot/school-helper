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
  async function post(route, body, status = 201) {
    const response = await fetch(base + route, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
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
    const raw = result.messages[1].content;
    const payload = JSON.parse(raw.slice(raw.indexOf("{")));
    const content = (payload.input || payload.messages).at(-1).content;
    const text = typeof content === "string" ? content : content[0].text;
    return text.split("Course materials and saved chat attachments for the current course:\n")[1].split("\n\nRecent chat in the current course:")[0];
  }
  return { post, course, chat };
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
  const source = await fs.readFile(path.join(__dirname, "../public/app.js"), "utf8");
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
