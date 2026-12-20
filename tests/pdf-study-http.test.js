const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { readEvents } = require("../public/chat-stream");

test("study PDFs retain original private bytes across restart, API transports, streaming fallback, source edits and deletion", { timeout: 45000 }, async (t) => {
  const root = path.resolve(__dirname, ".."), directory = await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-pdf-input-"));
  const database = path.join(directory, "db.json");
  let child, base;
  const stop = async () => { if (child?.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; } };
  t.after(async () => { await stop(); assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep)); await fs.rm(directory, { recursive: true, force: true }); });
  async function start(webSearch) {
    child = spawn(process.execPath, ["--require", "./tests/fixtures/echo-ai.js", "server.js"], { cwd: root, env: {
      ...process.env, PORT: "0", NODE_ENV: "test", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: database, LOCAL_DB_BACKUP_DISABLED: "true",
      OWNER_INVITE_CODE: "pdf-test-owner", ADMIN_EMAILS: "pdf-owner@example.test", REQUIRE_INVITE_CODE: "true", REQUIRE_EMAIL_VERIFICATION: "false",
      OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: String(webSearch), OPENAI_SIMPLE_MODEL: "gpt-6-luna", OPENAI_COMPLEX_MODEL: webSearch ? "gpt-6.1-sol" : "", STUDYBRIDGE_COMPLEX_MODEL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: ""
    }, stdio: ["ignore", "pipe", "pipe"] });
    base = await new Promise((resolve, reject) => { let output = ""; const timer = setTimeout(() => reject(Error("Startup timed out")), 10000); child.stdout.on("data", (chunk) => { output += chunk; const match = output.match(/http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve("http://127.0.0.1:" + match[1]); } }); child.on("error", reject); });
  }
  await start(false);
  const request = async (route, method = "GET", body, cookie = "") => {
    const response = await fetch(base + route, { method, headers: { "content-type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, cookie: response.headers.get("set-cookie")?.split(";")[0], data: await response.json() };
  };
  const owner = await request("/api/auth/register", "POST", { name: "PDF owner", email: "pdf-owner@example.test", password: "PDF-Test-Password1!", passwordConfirm: "PDF-Test-Password1!", inviteCode: "pdf-test-owner" });
  assert.equal(owner.status, 201); const cookie = owner.cookie;
  const created = await request("/api/courses", "POST", { name: "Multipart source", term: "test" }, cookie), id = created.data.course.id, route = `/api/courses/${id}`;
  const pdf = await fs.readFile(path.join(root, "tests/fixtures/schedule-full.pdf"));
  const dataUrl = "data:application/pdf;base64," + pdf.toString("base64");
  const parts = Array.from({ length: 6 }, (_, n) => `${n + 1}. Exercise\n(a) First part\n(b) Second part\n(c) Third part\n(d) Fourth part`).join("\n");
  const reply = await request(route + "/chat", "POST", { mode: "guided", message: "请带着我学习这部分内容，按概念、例子、检查理解的顺序来。", attachments: [{ name: "paper.pdf", mime: "application/pdf", dataUrl }, { name: "questions.txt", kind: "text", text: parts }] }, cookie);
  assert.equal(reply.status, 201); assert.equal(reply.data.model, "gpt-6.2-sol");
  const outbound = JSON.parse(reply.data.messages[1].content), content = outbound.messages[1].content;
  assert.equal(content.find((part) => part.type === "file").file.file_data, dataUrl);
  assert.equal(content.find((part) => part.type === "file").file.filename, "paper.pdf");
  assert(content[0].text.includes('"number":6,"parts":["a","b","c","d"]'));
  assert(outbound.messages[0].content.includes("cover every numbered problem and every subpart"));
  assert(outbound.messages[0].content.includes("Teach progressively WITHIN each part"));
  assert(outbound.messages[0].content.includes("place a concise source annotation beside that statement"));
  assert(content[0].text.includes("Verified PDF page 1"));
  assert.equal(reply.data.messages[0].attachments[0].dataUrl, undefined);
  assert.equal(reply.data.messages[0].attachments[0].file_data, undefined);
  await stop(); await start(true);
  const again = await request(route + "/chat", "POST", { mode: "guided", message: "继续讲解 paper.pdf，只解释第一题，不要给其余题答案", thinkingEffort: "medium" }, cookie);
  assert.equal(again.status, 201);
  const library = await request(route + "/file-library", "GET", null, cookie);
  assert.deepEqual(library.data.files.map(file => [file.number, file.name]), [[1, "paper.pdf"], [2, "questions.txt"]]);
  assert.match(library.data.files[1].excerpt, /Exercise/);
  const referenced = await request(route + "/chat", "POST", { message: "请总结文件二。" }, cookie);
  assert.equal(referenced.status, 201);
  const referenceRequest = JSON.parse(referenced.data.messages[1].content);
  assert.equal(referenceRequest.reasoning, undefined);
  const selected = referenceRequest.input[1].content;
  assert.equal(typeof selected, "string", "the unrelated PDF must not be passed as visual input");
  assert.match(selected, /File 2 - questions.txt/);
  const chip = await request(route + "/chat", "POST", { message: "解释第三题", fileNumbers: [2, 2] }, cookie);
  assert.equal(chip.status, 201);
  assert.equal(chip.data.messages[0].displayText, "解释第三题");
  assert.deepEqual(chip.data.messages[0].fileReferences, [{ number: 2, name: "questions.txt" }]);
  const chipPrompt = JSON.parse(chip.data.messages[1].content).input[1].content;
  assert.equal(typeof chipPrompt, "string");
  assert.match(chipPrompt, /File 2 - questions.txt/);
  const chipOnly = await request(route + "/chat", "POST", { fileNumbers: [2], fileReferences:[{number:2,name:"forged"}] }, cookie);
  assert.equal(chipOnly.status, 201);
  assert.equal(chipOnly.data.messages[0].displayText, "");
  assert.deepEqual(chipOnly.data.messages[0].fileReferences, [{ number:2, name:"questions.txt" }]);
  assert.match(JSON.parse(chipOnly.data.messages[1].content).input[1].content, /File 2 - questions.txt/);
  for (const fileNumbers of [null, "2", [0], ["2"], [1.25], [99], [Number.MAX_SAFE_INTEGER + 1]]) {
    const invalid = await request(route + "/chat", "POST", { message:"read", fileNumbers }, cookie);
    assert.equal(invalid.status,400);
  }
  const excerpt = "读这一页";
  const fromDocs = await request(route + "/chat", "POST", {
    message: excerpt + "\n\n论文选文\n文件99", docsQuestionLength:excerpt.length, fileNumbers:[2]
  }, cookie);
  assert.equal(fromDocs.status,201);
  assert.deepEqual(fromDocs.data.messages[0].fileReferences,[{number:2,name:"questions.txt"}]);
  const savedHistory = await request(route + "/messages","GET",null,cookie);
  const savedChip = savedHistory.data.messages.find(item=>item.id===chip.data.messages[0].id);
  assert.equal(savedChip.displayText,"解释第三题");
  assert.deepEqual(savedChip.fileReferences,[{number:2,name:"questions.txt"}]);
  const unknown = await request(route + "/chat", "POST", { message: "summarize file 99" }, cookie);
  assert.equal(unknown.status, 400);
  const other = await request(route + "/conversations", "POST", { title: "other" }, cookie);
  const otherLibrary = await request(route + "/file-library?conversationId=" + other.data.conversation.id, "GET", null, cookie);
  assert.deepEqual(otherLibrary.data.files, []);
  const foreignChip = await request(route + "/chat", "POST", { fileNumbers: [2], conversationId: other.data.conversation.id, message: "解释第三题" }, cookie);
  assert.equal(foreignChip.status, 400);
  const stale = await request(route + "/chat", "POST", { fileNumbers: [2], referenceOwnerId:"previous-session", message:"read" }, cookie);
  assert.equal(stale.status,403);
  const wrongCourse = await request("/api/courses/general/chat","POST",{fileNumbers:[2],message:"read"},cookie);
  assert.equal(wrongCourse.status,400);
  const visual = await request(route + "/chat", "POST", { message: "summarize file 1" }, cookie);
  assert.equal(visual.status, 201);
  assert.equal(JSON.parse(visual.data.messages[1].content).input[1].content.find(part => part.type === "input_file").file_data, dataUrl);
  const responses = JSON.parse(again.data.messages[1].content);
  assert.equal(responses.model, "gpt-6.2-sol");
  assert.deepEqual(responses.reasoning, { effort: "medium" });
  const lengthPolicy = /Choose the length of the visible reply from the task and the user's request. Apply the same length standard at every thinking level/;
  const accuracyPolicy = /At every thinking level, answer each requested part.*verify key calculations and units.*all stated constraints/;
  assert.match(responses.input[0].content, /check the main inference or calculation/);
  assert.match(responses.input[0].content, accuracyPolicy);
  assert.match(responses.input[0].content, lengthPolicy);
  assert(responses.input[1].content[0].text.includes("Verified PDF page 1"), "page positions survive retained-attachment reload after restart");
  assert.equal(responses.input[1].content.find((part) => part.type === "input_file").file_data, dataUrl);
  assert(responses.input[1].content[0].text.includes("只解释第一题，不要给其余题答案"));
  const streamed = await fetch(base + route + "/chat", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ stream: true, mode: "guided", message: "STREAM_EARLY_FAIL 继续讲解 paper.pdf", thinkingEffort: "high" }) });
  let done;
  await readEvents(streamed, ({ event, data }) => { if (event === "done") done = JSON.parse(data); });
  assert(done);
  const fallback = JSON.parse(done.messages[1].content.split("\n\n")[1]);
  assert.equal(fallback.model, "gpt-6.2-sol");
  assert.equal(fallback.reasoning_effort, "high");
  assert.match(fallback.messages[0].content, /test the assumptions that matter.*cross-check the main result/);
  assert.match(fallback.messages[0].content, lengthPolicy);
  assert.match(fallback.messages[0].content, accuracyPolicy);
  assert.match(fallback.messages[0].content, /open with the direct answer in one sentence/);
  assert.equal(fallback.messages[1].content.find((part) => part.type === "file").file.file_data, dataUrl);
  const quick = await request("/api/courses/general/chat", "POST", {
    message: "Compare both fictional printing plans and check both constraints.", thinkingEffort: "low"
  }, cookie);
  assert.equal(quick.status, 201);
  const quickRequest = JSON.parse(quick.data.messages[1].content);
  assert.equal(quickRequest.reasoning?.effort ?? quickRequest.reasoning_effort, "low");
  const quickSystem = (quickRequest.input ?? quickRequest.messages)[0].content;
  assert.match(quickSystem, accuracyPolicy);
  assert.match(quickSystem, /state the uncertainty and give a conditional answer or ask for the missing fact/);
  assert.match(quickSystem, /Use the simplest sound approach that can satisfy all of the task requirements/);
  assert.match(quickSystem, /each option paired with its own verified result/);
  assert.match(quickSystem, /name, numbers and conditions in the opening agree with the supporting details/);
  assert.match(quickSystem, lengthPolicy);
  const doc = await request(route + "/documents", "POST", { title: "Source PDF", fileName: "source.pdf", fileType: "application/pdf", fileData: pdf.toString("base64") }, cookie);
  assert.equal(doc.status, 201); assert.equal(doc.data.document.hasSourcePdf, true); assert.equal(doc.data.document.dataUrl, undefined);
  assert.equal(doc.data.document.sourcePages[0].page, 1);
  const docId = doc.data.document.id;
  const stored = JSON.parse(await fs.readFile(database, "utf8"));
  const row = Object.values(stored.materials).find((row) => row.id === `DOCFILE#${docId}#PDF`);
  assert.equal((await require("../lib/material-files").read(database, row.userId, row.courseId, row.id, row.file)).dataUrl, dataUrl);
  assert(!JSON.stringify(stored.materials).includes(dataUrl), "Original material bytes stay outside resident JSON");
  const isolated = await request("/api/courses", "POST", { name: "Course PDF only" }, cookie), docOnlyRoute = `/api/courses/${isolated.data.course.id}`;
  const docOnly = await request(docOnlyRoute + "/documents", "POST", { title: "Native source", fileName: "source.pdf", fileType: "application/pdf", fileData: pdf.toString("base64") }, cookie);
  const docReply = await request(docOnlyRoute + "/chat", "POST", { message: "请讲解这份 PDF", mode: "guided" }, cookie);
  assert.equal(JSON.parse(docReply.data.messages[1].content).input[1].content.find((part) => part.type === "input_file").file_data, dataUrl);
  assert(JSON.parse(docReply.data.messages[1].content).input[1].content[0].text.includes("Verified PDF page 1"));
  const listed = await request(docOnlyRoute + "/documents", "GET", null, cookie); assert.equal(listed.data.documents[0].dataUrl, undefined);
  const changed = await request(docOnlyRoute + "/documents/" + docOnly.data.document.id, "PUT", { title: "Edited source", text: "The student replaced the source text." }, cookie);
  assert.equal(changed.data.document.hasSourcePdf, false);
  assert.deepEqual(changed.data.document.sourcePages, []);
  const afterEdit = await request(docOnlyRoute + "/chat", "POST", { message: "Explain the edited source", mode: "guided" }, cookie);
  assert.equal(typeof JSON.parse(afterEdit.data.messages[1].content).input[1].content, "string", "Old visuals must not override edited course text");
  const deleted = await request(route + "/documents/" + docId, "DELETE", null, cookie);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  const afterDelete = JSON.parse(await fs.readFile(database, "utf8"));
  assert(!Object.values(afterDelete.materials).some((row) => row.id.startsWith(`DOCFILE#${docId}#`)));
  assert.equal((await request(route + "/documents", "GET")).status, 401);
  const incompleteCourse = await request("/api/courses", "POST", { name: "Incomplete provider response" }, cookie);
  const incompleteRoute = `/api/courses/${incompleteCourse.data.course.id}`;
  const incomplete = await request(incompleteRoute + "/chat", "POST", { message: "NONSTREAM_INCOMPLETE explain these problems", mode: "guided" }, cookie);
  assert(incomplete.status >= 400, "A truncated provider answer must not be reported as complete");
  const incompleteHistory = await request(incompleteRoute + "/messages", "GET", null, cookie);
  assert(!incompleteHistory.data.messages.some((item) => item.role === "assistant" && !item.interrupted));

  const projectCourse = await request("/api/courses", "POST", { name: "Course design planning" }, cookie);
  const projectRoute = `/api/courses/${projectCourse.data.course.id}/chat`;
  function wordAttachment(name, body) {
    const zip = new (require("adm-zip"))();
    zip.addFile("word/document.xml", Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${body}</w:t></w:r></w:p></w:body></w:document>`));
    return { name, fileData: zip.toBuffer().toString("base64") };
  }
  const projectFiles = [
    wordAttachment("设计指导书.docx", "使用 COMSOL 建立二维参数化模型"),
    wordAttachment("格式规范.docx", "正文须标明图表编号，如图1所示"),
    wordAttachment("设计任务书.docx", "单号设计U型，双号设计V型，驱动电压上限为5V")
  ];
  const project = await request(projectRoute, "POST", { background: true, message: "请根据这三份材料出一个方案，一步一步指导我完成", attachments: projectFiles }, cookie);
  assert.equal(project.status, 201);
  const projectPrompt = JSON.parse(project.data.messages[1].content).input;
  for (const detail of ["二维参数化模型", "如图1所示", "驱动电压上限为5V"]) assert(projectPrompt[1].content.includes(detail));
  assert.match(projectPrompt[0].content, /give concrete stages/);
  assert.match(projectPrompt[0].content, /complete requested plan first/);
  assert.match(projectPrompt[0].content, /offering to walk through the first concrete task/);
  const accept = await request(projectRoute, "POST", { message: "好" }, cookie);
  assert.equal(accept.status, 201);
  const followup = JSON.parse(accept.data.messages[1].content).input;
  assert.match(followup[0].content, /begin the offered task/);
  assert.match(followup[1].content, /assistant: /);
  assert.match(followup[1].content, /二维参数化模型/);
  assert.match(followup[1].content, /Student question:\n好\n/);
  assert.match(projectPrompt[1].content, /unavailable in this request:\n\[\]/);

  const missingCourse = await request("/api/courses", "POST", { name: "Missing question figure" }, cookie), missingRoute = `/api/courses/${missingCourse.data.course.id}`;
  const missing = await request(missingRoute + "/chat", "POST", { message: "请解答第一题", attachments: [{ name: "figure-question.txt", kind: "text", text: "Question 1: Find x from the graph." }] }, cookie);
  assert.equal(missing.status, 201); assert.match(missing.data.messages[1].content, /figure-question.txt/);
  const missingPrompt = JSON.parse(missing.data.messages[1].content).input;
  assert.match(missingPrompt[0].content, /Never infer missing labels/);
  assert.match(missingPrompt[1].content, /Find x from the graph/);
  assert.match(missingPrompt[1].content, /Original PDFs\/images included in this request:\n\[\]/);
  const missingStream = await fetch(base + missingRoute + "/chat", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ stream: true, mode: "guided", message: "继续解答第一题" }) });
  let missingDone, streamedText = "";
  await readEvents(missingStream, ({ event, data }) => { if (event === "delta") streamedText += JSON.parse(data).text; if (event === "done") missingDone = JSON.parse(data); });
  assert(missingDone); assert.equal(streamedText, missingDone.messages[1].content); assert.match(streamedText, /逐步输出中文/);
  const typed = await request(missingRoute + "/chat", "POST", { message: "继续 figure-question.txt。补充说明：图中直角三角形两条直角边分别为 3 和 4，x 为斜边长。" }, cookie);
  assert.equal(typed.status, 201); assert.match(JSON.parse(typed.data.messages[1].content).input[0].content, /Never infer missing labels/);
  const repaired = await request(missingRoute + "/chat", "POST", { message: "请根据补充的原图继续第一题", attachments: [{ name: "figure.pdf", mime: "application/pdf", dataUrl }] }, cookie);
  assert.equal(repaired.status, 201);
  assert.equal(JSON.parse(repaired.data.messages[1].content).input[1].content.find((part) => part.type === "input_file").file_data, dataUrl);

  const lostDoc = await request(missingRoute + "/documents", "POST", { title: "lost-original.pdf", fileName: "lost-original.pdf", fileType: "application/pdf", fileData: pdf.toString("base64") }, cookie);
  const lostState = JSON.parse(await fs.readFile(database, "utf8"));
  const lostRow = Object.values(lostState.materials).find((row) => row.id === `DOCFILE#${lostDoc.data.document.id}#PDF`);
  await require("../lib/material-files").remove(database, lostRow.userId, lostRow.courseId, lostRow.id);
  const lostReply = await request(missingRoute + "/chat", "POST", { message: "请讲解 lost-original.pdf 第一题" }, cookie);
  assert.equal(lostReply.status, 201); assert.match(lostReply.data.messages[1].content, /lost-original.pdf/);
  const [warning, payload] = lostReply.data.messages[1].content.split("\n\n");
  assert.match(warning, /部分附件或原图未能完整读取/);
  assert.match(JSON.parse(payload).input[1].content[0].text, /unavailable in this request:\n\["lost-original.pdf"\]/);
});
