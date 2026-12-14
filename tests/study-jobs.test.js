const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyIndex } = require("../lib/study-index");
const { createStudyJobs } = require("../lib/study-jobs");
const { detectSet } = require("../lib/problem-set");
async function waitFor(work, check, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) { const value = await work(); if (check(value)) return value; await delay(10); }
  throw Error("Background fixture did not reach expected state.");
}
async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-jobs-")), services = [];
  const db = new StudyBridgeDatabase(); db.dynamo = null; db.local.file = path.join(directory, "db.json");
  t.after(async () => { for (const service of services) await service.stop(); await fs.rm(directory, { recursive: true, force: true }); });
  for (const id of ["math", "stats"]) await db.createCourse({ id, userId: "alice", name: id });
  for (let n = 0; n < 7; n++) await db.createDocument({ id: `doc-${n}`, userId: "alice", courseId: "math", title: `Lecture ${n}.txt`, text: "background ".repeat(200) + `Opportunity cost COURSE_MATH_${n}` });
  await db.createDocument({ id: "foreign", userId: "alice", courseId: "stats", title: "Foreign.txt", text: "opportunity cost FOREIGN_STATS_EVIDENCE" });
  const calls = new Map(); let current = 0, maximum = 0;
  const paper = { name: "questions.txt", kind: "text", text: Array.from({ length: 20 }, (_, n) => `${n + 1}. Explain opportunity cost.\n(a) State the method.\n(b) Show the working.`).join("\n") };
  const loadSources = async (job) => [
    ...(await db.listDocuments(job.userId, job.courseId)).map((doc) => ({ id: `doc:${doc.id}`, name: doc.title, text: doc.text, sourcePages: [] })),
    ...(await db.listChatAttachmentGroups(job.userId, job.courseId, job.conversationId)).flatMap((group) => group.attachments.map((item, n) => ({ ...item, id: `attachment:${group.id}:${n}`, materialId: group.id, attachmentIndex: n })))
  ];
  function service() {
    const value = createStudyJobs({ db, index: createStudyIndex({ db }), loadSources, loadVisual: options.loadVisual || (async () => null), tickMs: 10, leaseMs: 2000, batchTimeoutMs: 3000,
      resolveThinkingEffort: options.resolveThinkingEffort,
      learningInstruction: () => "Use Chinese explanations and English final answers.",
      saveQuestion: async (context) => {
        const attachmentRef = await db.saveChatAttachments(context.user.id, context.course.id, context.messageId, context.attachments, `CHAT#${context.createdAt}#${context.messageId}`);
        return db.saveStudyMessage({ id: context.messageId, userId: context.user.id, courseId: context.course.id, conversationId: context.conversationId,
          fileReferences: context.fileReferences, displayText: context.displayText,
          role: "user", content: context.message, attachmentRef, studyJobId: context.studyJobId, createdAt: context.createdAt });
      },
      finalize: (job, content, interrupted) => db.saveStudyMessage({ id: job.assistantId, userId: job.userId, courseId: job.courseId, conversationId: job.conversationId,
        role: "assistant", content, interrupted, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString(), studyJobId: job.id }),
      plan: async (messages, visuals, signal, userId) => {
        assert.equal(userId, "alice", "Planning must use the task owner's allowance");
        if (options.plan) return options.plan(messages, visuals);
        const request = JSON.parse(messages[1].content);
        return JSON.stringify({ questions: request.questions.map((question) => ({ id: question.id, queries: ["opportunity cost", "机会成本"], dependsOn: [] })) });
      },
      verify: async (messages, visuals, signal, userId) => {
        assert.equal(userId, "alice", "Independent review must use the task owner's allowance");
        if (options.verify) return options.verify(messages, visuals, signal);
        const request = JSON.parse(messages[1].content);
        return JSON.stringify({ checks: request.proposedAnswers.map(({ id }) => ({ id, valid: true })) });
      },
      answer: async (messages, visuals, signal, userId, thinkingEffort) => {
        assert.equal(userId, "alice", "Solving must use the task owner's allowance");
        current++; maximum = Math.max(maximum, current);
        const request = JSON.parse(messages[1].content);
        options.inspectAnswer?.(request, visuals, thinkingEffort);
        try {
          await delay(options.delay?.(request.questions) ?? 80, undefined, { signal });
          return JSON.stringify({ answers: request.questions.map((question) => {
            calls.set(question.id, (calls.get(question.id) || 0) + 1);
            const evidence = request.evidence[question.id] || [];
            assert.ok(evidence.every((item) => !item.text.includes("FOREIGN_STATS_EVIDENCE")));
            return { id: question.id, parts: question.parts.map((id) => ({ id, status: options.unreadable === question.id ? "unreadable" : "done", basis: evidence.length ? "derived" : "general",
              text: `Method, calculation and final answer for ${question.id}(${id}).`, sources: options.fail?.(question.id, calls.get(question.id)) ? ["foreign-source-id"] : evidence.length ? [evidence[0].ref] : [] })) };
          }) });
        } finally { current--; }
      }
    }); services.push(value); value.start(); return value;
  }
  const context = { user: { id: "alice", preferences: { englishAnswers: true, chineseExplanations: true } }, course: { id: "math" }, conversationId: "default", mode: "guided", message: "帮我做这套题", attachments: [paper] };
  const detected = detectSet({ message: context.message, sources: [{ ...paper, id: "upload:0" }] });
  return { db, service, context, detected, calls, maximum: () => maximum, loadSources };
}
test("20 questions with seven course sources finish incrementally with all parts, verified citations and at most two global workers", async (t) => {
  const f = await fixture(t), first = f.service(), second = f.service();
  const job = await first.create(f.context, f.detected, "request-00001");
  let partial = false;
  const completed = await waitFor(async () => { const current = await first.get("alice", "math", job.id), view = await first.publicJob(current); if (view.completed > 0 && view.completed < 20) partial = true; return { current, view }; }, ({ current }) => current.status === "completed");
  assert.equal(completed.view.completed, 20); assert.ok(partial); assert.ok(f.maximum() <= 2);
  assert.equal(completed.view.questions.length, 20);
  assert.ok(completed.view.questions.every((question) => question.parts.length === 2));
  assert.ok(completed.view.content.includes("（来源：[Lecture"));
  assert.ok((await f.db.listMessages("alice", "math", Infinity, "default")).filter((message) => message.role === "assistant").length === 1);
  assert.equal(await first.get("bob", "math", job.id), null);
  assert.equal(await first.get("alice", "stats", job.id), null);
});
test("failed questions retry without re-solving completed questions; repeated acceptance does not duplicate uploads/messages", async (t) => {
  const f = await fixture(t, { fail: (id, attempt) => id === "q3" && attempt === 1 }), service = f.service();
  const [a, b] = await Promise.all([service.create(f.context, f.detected, "request-00002"), service.create(f.context, f.detected, "request-00002")]);
  assert.equal(a.id, b.id);
  await waitFor(() => service.get("alice", "math", a.id), (job) => job.status === "completed");
  assert.equal(f.calls.get("q3"), 2); assert.equal(f.calls.get("q1"), 1);
  assert.equal((await f.db.listChatAttachmentGroups("alice", "math", "default")).length, 1);
  assert.equal((await f.db.listMessages("alice", "math", Infinity, "default")).filter((message) => message.role === "user").length, 1);
});
test("saved-file chips and effort survive interrupted acceptance, with distinct retries and current access on restart", async t => {
  const checks = [], efforts = [];
  const f = await fixture(t, {
    resolveThinkingEffort(userId, effort) {
      checks.push([userId, effort]);
      return require("../public/study-thinking").highestFreeLevel; // Plus expired before recovery.
    },
    inspectAnswer: (_request, _files, effort) => efforts.push(effort)
  });
  const { db, context } = f;
  // Two uploads with the same name and content must still have distinct identities.
  const attachmentRef = await db.saveChatAttachments("alice", "math", "saved", [context.attachments[0], context.attachments[0]]);
  await db.saveStudyMessage({ id: "saved", userId: "alice", courseId: "math", conversationId: "default",
    role: "user", content: "Save papers", attachmentRef, createdAt: new Date().toISOString() });
  const files = require("../lib/chat-file-library");
  const selected = async number => {
    const [file] = await files.resolve(db, "alice", context.course, "default", context.message, [number]);
    return { chip: { name: file.originalName, number }, detected: detectSet({ message: context.message, sources: [file] }) };
  };
  const one = await selected(1), two = await selected(2);
  assert.notDeepEqual(one.detected.sourceIds, two.detected.sourceIds);
  const request = { ...context, attachments: [], fileReferences: [two.chip], displayText: context.message, thinkingEffort: "max" };
  const first = f.service();
  await first.stop(); // Leave only the submission path running until the replacement worker starts.
  const save = db.saveStudyMessage.bind(db);
  db.saveStudyMessage = async () => { throw Error("interrupted acceptance"); };
  await assert.rejects(first.create(request, two.detected, "file-request"), /interrupted acceptance/);
  db.saveStudyMessage = save;
  const original = await first.create(request, two.detected, "file-replay");
  assert.equal(original.status, "accepting");
  await assert.rejects(first.create({ ...request, fileReferences: [one.chip] }, two.detected, "file-request"), { statusCode: 409 });
  await assert.rejects(first.create({ ...request, thinkingEffort: "high" }, two.detected, "file-replay"), { statusCode: 409 });
  await assert.rejects(first.create(request, one.detected, "file-new-paper"), { statusCode: 409 });
  const next = f.service();
  const done = await waitFor(() => next.get("alice", "math", original.id), job => job.status === "completed");
  assert.equal((await next.create(request, two.detected, "file-replay")).id, done.id);
  const input = await db.readMaterial("alice", "math", "STUDYINPUT#" + done.id);
  assert.deepEqual(input.detected.sourceIds, two.detected.sourceIds);
  const messages = (await db.listMessages("alice", "math", Infinity, "default")).filter(row => row.studyJobId === done.id);
  assert.equal(messages.length, 2);
  const question = messages.find(row => row.role === "user");
  assert.deepEqual(question.fileReferences, [two.chip]);
  assert.equal(question.displayText, context.message);
  assert.equal((await db.listChatAttachmentGroups("alice", "math", "default")).length, 1);
  assert.deepEqual(checks, done.batches.map(() => ["alice", "max"]));
  assert.deepEqual(efforts, done.batches.map(() => "high"));
  assert.equal(f.calls.size, 20);
  assert.ok([...f.calls.values()].every(n => n === 1));
});

test("a changed entitlement cannot silently publish or re-solve an interrupted advanced draft", async t => {
  let plus = true, reviewing = false;
  const efforts = [];
  const f = await fixture(t, {
    resolveThinkingEffort: (_userId, effort) => plus ? effort : "high",
    inspectAnswer: (request, _files, effort) => { if (request.questions.some(q => q.id === "q1")) efforts.push(effort); },
    verify: async (messages, _files, signal) => {
      const { proposedAnswers } = JSON.parse(messages[1].content);
      if (plus && proposedAnswers.some(q => q.id === "q1")) {
        reviewing = true;
        await delay(30000, undefined, { signal });
      }
      return JSON.stringify({ checks: proposedAnswers.map(({ id }) => ({ id, valid: true })) });
    }
  });
  const first = f.service();
  const created = await first.create({ ...f.context, thinkingEffort: "xhigh" }, f.detected, "effort-restart");
  await waitFor(() => first.get("alice", "math", created.id), job => reviewing && job.batches[1]?.status === "done");
  await first.stop();
  plus = false;
  const next = f.service(), get = () => next.get("alice", "math", created.id);
  const paused = await waitFor(get, job => job.status === "partial");
  const view = await next.publicJob(paused);
  assert.equal(view.completed, 15);
  assert.doesNotMatch(view.content, /final answer for q1\(/);
  assert.deepEqual(efforts, ["xhigh"]);
  await next.retry(paused);
  await waitFor(get, job => job.status === "completed");
  assert.deepEqual(efforts, ["xhigh", "high"]);
  assert.equal(f.calls.get("q6"), 1);
});

test("restart resumes unfinished groups while preserving completed results, and cancel stops work without losing progress", async (t) => {
  const observedEfforts = [];
  const f = await fixture(t, { delay: (questions) => questions[0].id === "q1" ? 20 : 500,
    inspectAnswer: (_request, _visuals, effort) => observedEfforts.push(effort) }), service = f.service();
  const job = await service.create({ ...f.context, thinkingEffort: "high" }, f.detected, "request-00003");
  await waitFor(async () => service.publicJob(await service.get("alice", "math", job.id)), (view) => view.completed >= 5);
  await service.stop();
  const restarted = f.service();
  const finished = await waitFor(() => restarted.get("alice", "math", job.id), (job) => job.status === "completed");
  assert.equal((await restarted.publicJob(finished)).completed, 20); assert.equal(f.calls.get("q1"), 1);
  assert.deepEqual([...new Set(observedEfforts)], ["high"]);
  const conversation = await f.db.createConversation("alice", "math", "Cancel test");
  const other = await restarted.create({ ...f.context, conversationId: conversation.id }, f.detected, "request-00004");
  const canceled = await restarted.cancel(other); assert.equal(canceled.status, "canceled");
  await delay(100); assert.equal((await restarted.get("alice", "math", other.id)).status, "canceled");
});
test("unreadable subparts remain explicit instead of being counted as completed", async (t) => {
  const f = await fixture(t, { unreadable: "q3" }), service = f.service();
  const job = await service.create(f.context, f.detected, "request-00005");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "needs_input");
  const view = await service.publicJob(done);
  assert.equal(view.completed, 19); assert.equal(view.questions.find((question) => question.id === "q3").status, "unreadable");
});
test("source edits during model execution prevent stale citations from being accepted", async (t) => {
  const f = await fixture(t, { delay: () => 500 }), service = f.service();
  const job = await service.create(f.context, f.detected, "request-00006");
  await waitFor(() => service.get("alice", "math", job.id), (job) => job.batches.some((batch) => batch.status === "running"));
  await f.db.updateDocument("alice", "math", "doc-0", { text: "Replacement lecture" });
  const ended = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  assert.equal((await service.publicJob(ended)).completed, 0);
  assert.match(ended.error, /资料已更新/);
  await assert.rejects(service.retry(ended), { statusCode: 409 });
});
test("an incompletely readable multi-image inventory cannot silently report the visible subset as the whole paper", async (t) => {
  const f = await fixture(t, { loadVisual: async () => ({ name: "scan.png", kind: "image", dataUrl: "data:image/png;base64,fixture" }) }), service = f.service();
  const context = { ...f.context, message: "请解答整套题", attachments: Array.from({ length: 10 }, (_, n) => ({ kind: "image", name: `scan-${n}.png`, dataUrl: "data:image/png;base64,fixture" })) };
  const detected = detectSet({ message: context.message, sources: context.attachments.map((source, n) => ({ ...source, id: `upload:${n}` })) });
  const job = await service.create(context, detected, "request-00007");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "failed");
  assert.equal((await service.publicJob(done)).content, "");
  assert.equal((await f.db.listChatAttachmentGroups("alice", "math", "default"))[0].attachments.length, 10, "All uploads are still accepted and retained");
});

test("two numbered sections are fully solved rather than reporting only the longest section", async (t) => {
  const f = await fixture(t), service = f.service();
  const paper = { name: "sections.txt", kind: "text", text: "Section A\n" + Array.from({ length: 6 }, (_, i) => `${i + 1}. Explain A${i + 1}.`).join("\n") + "\nSection B\n1. Explain B1.\n2. Explain B2." };
  const context = { ...f.context, attachments: [paper] };
  const detected = detectSet({ message: context.message, sources: [{ ...paper, id: "upload:0" }] });
  const job = await service.create(context, detected, "all-sections-review");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "completed");
  const view = await service.publicJob(done);
  assert.equal(view.total, 8); assert.equal(view.completed, 8);
  assert(view.content.includes("Section B")); assert.equal(f.calls.get("q8"), 1);
});

for (const status of ["complete", "unreadable", "omitted"]) {
  test(`mixed text and scan inventory: ${status} cannot hide an attachment`, async (t) => {
    let sawScan = false;
    const f = await fixture(t, {
      loadVisual: async () => ({ name: "extra.png", kind: "image", dataUrl: "data:image/png;base64,fixture" }),
      plan: async (messages, visuals) => {
        const input = JSON.parse(messages[1].content), sourceId = input.reviewSourceIds[0];
        sawScan = visuals.some((file) => file.name === "extra.png");
        assert.match(sourceId, /^attachment:/);
        return JSON.stringify({ sourceChecks: status === "omitted" ? [] : [{ sourceId, status, reason: "The lower half of extra.png is blurred." }],
          questions: [...input.questions, ...(status === "complete" ? [{ id: "q21", sourceId, number: 21, text: "Extra question from image", parts: ["a", "b"], pages: [] }] : [])] });
      }
    });
    const service = f.service(), context = { ...f.context, message: "请解答所有题目", attachments: [...f.context.attachments, { name: "extra.png", kind: "image", dataUrl: "data:image/png;base64,fixture" }] };
    const detected = detectSet({ message: context.message, sources: context.attachments.map((item, n) => ({ ...item, id: `upload:${n}` })) });
    const job = await service.create(context, detected, `mixed-scan-${status}`);
    const done = await waitFor(() => service.get("alice", "math", job.id), (job) => ["completed", "needs_input", "failed"].includes(job.status));
    assert(sawScan);
    const view = await service.publicJob(done);
    assert.equal(done.status, status === "complete" ? "completed" : status === "unreadable" ? "needs_input" : "failed");
    if (status === "complete") { assert.equal(view.completed, 21); assert.equal(f.calls.get("q21"), 1); }
    if (status === "unreadable") { assert.equal(view.completed, 20); assert.match(view.content, /extra.png is blurred/); assert.equal(f.calls.get("q21"), undefined); }
    if (status === "omitted") assert.equal(view.completed, 0);
  });
}

test("independent review rejects a wrong solution and retries only that question", async (t) => {
  let attempts = 0;
  const f = await fixture(t, { verify: async (messages) => {
    const input = JSON.parse(messages[1].content);
    return JSON.stringify({ checks: input.proposedAnswers.map(({ id }) => ({ id, valid: id !== "q3" || ++attempts > 1 })) });
  } }), service = f.service();
  const job = await service.create(f.context, f.detected, "independent-review-retry");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "completed");
  assert.equal((await service.publicJob(done)).completed, 20);
  assert.equal(f.calls.get("q3"), 2); assert.equal(f.calls.get("q1"), 1);
});

test("unavailable or incomplete review cannot publish unverified solutions as completed", async (t) => {
  const f = await fixture(t, { verify: async () => JSON.stringify({ checks: [] }) }), service = f.service();
  const job = await service.create(f.context, f.detected, "independent-review-failed");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  assert.equal((await service.publicJob(done)).completed, 0);
  assert.equal((await service.publicJob(done)).content, "");
});

for (const unreadable of [false, true]) {
  test(`dependent questions receive verified results or remain unresolved (${unreadable})`, async (t) => {
    let sawDependency = false;
    const f = await fixture(t, {
      unreadable: unreadable ? "q5" : undefined,
      inspectAnswer(input) {
        if (input.questions.some((q) => q.id === "q6")) {
          assert.equal(unreadable, false, "Do not solve against an unreadable prerequisite");
          assert(input.completedDependencies.some((answer) => answer.id === "q5"));
          sawDependency = true;
        }
      }
    });
    f.context.attachments[0].text = f.context.attachments[0].text.replace("6. Explain opportunity cost.", "6. Use the previous question result.");
    f.detected = detectSet({ message: f.context.message, sources: [{ ...f.context.attachments[0], id: "upload:0" }] });
    const service = f.service(), job = await service.create(f.context, f.detected, `dependency-${unreadable}`);
    const done = await waitFor(() => service.get("alice", "math", job.id), (job) => ["completed", "needs_input"].includes(job.status));
    const view = await service.publicJob(done);
    assert.equal(view.completed, unreadable ? 18 : 20);
    assert.equal(sawDependency, !unreadable);
    if (unreadable) assert.equal(view.questions.find((q) => q.id === "q6").status, "unreadable");
  });
}

test("an unreadable question cannot hide retryable failures elsewhere in the paper", async (t) => {
  const f = await fixture(t, { unreadable: "q3", fail: (id, attempt) => id === "q7" && attempt <= 2 }), service = f.service();
  const job = await service.create(f.context, f.detected, "unreadable-and-retry");
  const partial = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  const before = await service.publicJob(partial);
  assert(before.remaining.includes("3")); assert(before.remaining.includes("7"));
  await service.retry(partial);
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "needs_input");
  const after = await service.publicJob(done);
  assert.equal(after.completed, 19); assert.deepEqual(after.remaining, ["3"]);
  assert.equal(f.calls.get("q1"), 1); assert.equal(f.calls.get("q7"), 3);
});

test("a question image missing after planning cannot produce a verified answer", async (t) => {
  let reads = 0;
  const f = await fixture(t, {
    loadVisual: async () => ++reads === 1 ? { name: "extra.png", kind: "image", dataUrl: "data:image/png;base64,fixture" } : null,
    plan: async (messages) => {
      const input = JSON.parse(messages[1].content), sourceId = input.reviewSourceIds[0];
      return JSON.stringify({ sourceChecks: [{ sourceId, status: "complete" }], questions: [...input.questions,
        { id: "q21", sourceId, number: 21, text: "Read the graph", parts: ["answer"], pages: [] }] });
    }
  });
  const service = f.service(), context = { ...f.context, attachments: [...f.context.attachments, { name: "extra.png", kind: "image", dataUrl: "data:image/png;base64,fixture" }] };
  const detected = detectSet({ message: context.message, sources: context.attachments.map((item, index) => ({ ...item, id: `upload:${index}` })) });
  const job = await service.create(context, detected, "missing-solve-visual");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  assert.equal((await service.publicJob(done)).completed, 20);
  assert.equal(f.calls.get("q21"), undefined);
});

test("course PDF planning validates reviewed pages against retained original metadata", async (t) => {
  let sawPageCount = false;
  const f = await fixture(t, {
    loadVisual: async () => ({ name: "paper.pdf", kind: "pdf", pages: 2, dataUrl: "data:application/pdf;base64,fixture" }),
    plan: async (messages) => {
      const input = JSON.parse(messages[1].content);
      sawPageCount = input.sources[0].pages === 2;
      return JSON.stringify({ sourceChecks: [{ sourceId: input.sources[0].id, status: "complete" }], questions: input.questions.map((q) => ({ ...q, pages: [3] })) });
    }
  });
  const service = f.service(), context = { ...f.context, attachments: [{ ...f.context.attachments[0], name: "paper.pdf", kind: "pdf" }] };
  const detected = detectSet({ message: context.message, sources: [{ ...context.attachments[0], id: "upload:0" }] });
  const job = await service.create(context, detected, "review-page-bounds");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "failed");
  assert(sawPageCount); assert.equal((await service.publicJob(done)).completed, 0);
});

test("a text question referring to a missing figure is withheld while independent questions finish", async (t) => {
  const f = await fixture(t), service = f.service();
  const paper = { ...f.context.attachments[0], text: f.context.attachments[0].text.replace("1. Explain opportunity cost.", "1. Find x from the graph.") };
  const context = { ...f.context, attachments: [paper] }, detected = detectSet({ message: context.message, sources: [{ ...paper, id: "upload:0" }] });
  const job = await service.create(context, detected, "text-missing-figure");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "needs_input");
  const view = await service.publicJob(done);
  assert.equal(view.completed, 19); assert.deepEqual(view.remaining, ["1"]); assert(view.needsInput);
  assert.match(view.content, /questions.txt · 1/); assert.match(view.content, /图中标注和单位/);
  assert.equal(f.calls.get("q1"), undefined); assert.equal(f.calls.get("q2"), 1);
  await assert.rejects(service.retry(done), /补充清晰题图或条件/);
  assert.equal((await service.get("alice", "math", job.id)).status, "needs_input");
});

test("missing originals do not discard readable questions in the same batch and retry restores only the blocked question", async (t) => {
  let available = true, reads = 0;
  const image = { name: "extra.png", kind: "image", dataUrl: "data:image/png;base64,fixture" };
  const f = await fixture(t, {
    loadVisual: async () => { if (++reads === 1 || available) return image; throw new Error("Original file unavailable"); },
    plan: async (messages) => {
      const input = JSON.parse(messages[1].content), sourceId = input.reviewSourceIds[0]; available = false;
      return JSON.stringify({ sourceChecks: [{ sourceId, status: "complete" }], questions: [
        ...input.questions, { id: "q21", sourceId, number: 21, text: "Read the graph", parts: ["answer"], pages: [] }
      ] });
    }
  });
  const paper = { ...f.context.attachments[0], text: f.context.attachments[0].text.split("\n").slice(0, 18).join("\n") };
  const context = { ...f.context, attachments: [paper, image] }, service = f.service();
  const detected = detectSet({ message: context.message, sources: context.attachments.map((item, i) => ({ ...item, id: `upload:${i}` })) });
  const job = await service.create(context, detected, "restore-original-only");
  const partial = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  assert.equal((await service.publicJob(partial)).completed, 6); assert.equal(f.calls.get("q6"), 1);
  assert.match(partial.error, /原图未能读取/); assert(partial.inputIssues.q21);
  available = true;
  await Promise.all([service.retry(partial), service.retry(partial)]);
  const completed = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "completed");
  assert.equal((await service.publicJob(completed)).completed, 7); assert.deepEqual(completed.inputIssues, {});
  assert.equal(f.calls.get("q6"), 1); assert.equal(f.calls.get("q21"), 1);
});

test("planning allowance errors stop without falling back to unmetered answers", async (t) => {
  let plans = 0;
  const f = await fixture(t, { plan: async () => { plans++; throw Object.assign(new Error("本周 AI 额度不足"), { usageError: true, statusCode: 429 }); } });
  const service = f.service(), job = await service.create(f.context, f.detected, "planning-allowance");
  const done = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "failed");
  assert.equal(plans, 1); assert.equal(f.calls.size, 0); assert.match(done.error, /额度不足/);
});

test("review allowance exhaustion withholds unverified answers and retry retains completed batches", async (t) => {
  let exhausted = true;
  const reviews = [];
  const f = await fixture(t, { verify: async (messages) => {
    const input = JSON.parse(messages[1].content);
    if (input.proposedAnswers.some(q => q.id === "q1")) reviews.push(input);
    if (exhausted && input.proposedAnswers.some((answer) => answer.id === "q1")) throw Object.assign(new Error("本周 AI 额度不足"), { usageError: true, statusCode: 429 });
    return JSON.stringify({ checks: input.proposedAnswers.map(({ id }) => ({ id, valid: true })) });
  } });
  const service = f.service(), job = await service.create(f.context, f.detected, "review-allowance");
  const partial = await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "partial");
  const view = await service.publicJob(partial);
  assert.equal(view.completed, 15); assert.equal(view.questions.find((q) => q.id === "q1").status, "pending");
  assert.equal(f.calls.get("q1"), 1); assert.match(partial.error, /额度不足/);
  exhausted = false; await service.retry(partial);
  await waitFor(() => service.get("alice", "math", job.id), (job) => job.status === "completed");
  assert.equal(reviews.length, 2);
  assert.deepEqual(reviews[1], reviews[0]);
  assert.equal(f.calls.get("q1"), 1); assert.equal(f.calls.get("q6"), 1);
});

test("a Word problem set keeps the text and both labelled figures through planning, solving and review", async (t) => {
  const figures = [1, 2].map(n => ({ label: `Document body, image ${n}`, dataUrl: "data:image/png;base64," + Buffer.from("image" + n).toString("base64") }));
  const paper = { name: "figures.docx", kind: "docx", text: "1. Using the graph, find the slope.", figureCount: 2, figures };
  const check = images => {
    assert.deepEqual(images.map(image => image.dataUrl), figures.map(image => image.dataUrl));
    assert(images.every(image => image.name.startsWith(paper.name)));
  };
  const f = await fixture(t, {
    loadVisual: async () => paper,
    plan(messages, images) {
      check(images);
      const request = JSON.parse(messages[1].content);
      assert.equal(request.sources[0].text, paper.text);
      return JSON.stringify({ sourceChecks: [{ sourceId: request.sources[0].id, status: "complete" }],
        questions: [{ id: "q1", number: "1", text: paper.text, parts: ["answer"], sourceId: request.sources[0].id }] });
    },
    inspectAnswer: (_request, images) => check(images),
    verify(messages, images) {
      check(images);
      return JSON.stringify({ checks: JSON.parse(messages[1].content).proposedAnswers.map(q => ({ id: q.id, valid: true })) });
    }
  });
  const jobs = f.service(), context = { ...f.context, attachments: [paper] };
  const detected = detectSet({ message: context.message, sources: [{ ...paper, id: "upload:0" }] });
  const job = await jobs.create(context, detected, "word-figures-001");
  const result = await waitFor(() => jobs.get("alice", "math", job.id), state => ["completed", "failed"].includes(state.status));
  assert.equal((await jobs.publicJob(result)).completed, 1, result.error);
});

for (const rejectDraft of [false, true]) test("restart during review rechecks the private draft, reject first draft: " + rejectDraft, async t => {
  let reviews = 0;
  const f = await fixture(t, { verify: async (messages, visuals, signal) => {
    const { proposedAnswers } = JSON.parse(messages[1].content);
    if (proposedAnswers.some(q => q.id === "q1") && ++reviews === 1)
      await delay(10000, undefined, { signal });
    return JSON.stringify({ checks: proposedAnswers.map(({ id }) => ({ id, valid: !(rejectDraft && id === "q1" && reviews === 2) })) });
  } });
  // Stop at review, never halfway through a *different* batch's checkpoint.
  // The two-slot interruption path is exercised separately below.
  const slot = "fixture-other-student";
  assert.equal(await f.db.studySlot(1, slot, Date.now() + 60000, true), true);
  const first = f.service();
  const job = await first.create(f.context, f.detected, "restart-review-1");
  await waitFor(() => reviews, n => n === 1);
  await first.stop();
  assert.equal(await f.db.studySlot(1, slot, 0), true);
  const saved = await first.get("alice", "math", job.id);
  assert.ok(saved.batches[0].draft);
  assert.equal((await first.publicJob(saved)).questions[0].status, "pending");
  const second = f.service();
  const done = await waitFor(() => second.get("alice", "math", job.id), j => ["completed", "failed", "partial"].includes(j.status));
  assert.equal(done.status, "completed", done.error);
  assert.equal((await second.publicJob(done)).completed, 20);
  assert.equal(reviews, rejectDraft ? 3 : 2);
  assert.equal(f.calls.get("q1"), rejectDraft ? 2 : 1);
  assert.equal(f.calls.get("q2"), 1);
});

test("stopping during a sibling checkpoint recovers the saved draft and pauses only the uncertain write", async t => {
  let reviewing = false, writing = false, release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { verify: async (messages, visuals, signal) => {
    const { proposedAnswers } = JSON.parse(messages[1].content);
    if (!reviewing && proposedAnswers.some(q => q.id === "q1")) {
      reviewing = true;
      signal.addEventListener("abort", release, { once: true });
      await gate;
      signal.throwIfAborted();
    }
    return JSON.stringify({ checks: proposedAnswers.map(({ id }) => ({ id, valid: true })) });
  } });
  const write = f.db.writeMaterial.bind(f.db);
  f.db.writeMaterial = async (user, course, ref, value) => {
    if (!writing && ref.includes("#draft#b2:")) {
      writing = true;
      await gate;
    }
    return write(user, course, ref, value);
  };
  const first = f.service();
  const job = await first.create(f.context, f.detected, "interrupt-two-phases");
  try {
    await waitFor(() => reviewing && writing, Boolean);
    await first.stop();
  } finally { release(); }
  const second = f.service();
  const read = () => second.get("alice", "math", job.id);
  const done = j => ["completed", "failed", "partial"].includes(j.status);
  const partial = await waitFor(read, done);
  assert.equal(partial.status, "partial");
  const view = await second.publicJob(partial);
  assert.equal(view.completed, 15);
  assert.match(view.error, /已暂停/);
  assert.equal(f.calls.get("q1"), 1);
  assert.equal(f.calls.get("q6"), 1);
  await second.retry(partial);
  const complete = await waitFor(read, done);
  assert.equal(complete.status, "completed");
  assert.equal((await second.publicJob(complete)).completed, 20);
  assert.equal(f.calls.get("q1"), 1);
  assert.equal(f.calls.get("q6"), 2);
});

test("a failed checkpoint pauses only that batch and never publishes or automatically re-solves it", async t => {
  const reviewed = [];
  const f = await fixture(t, { verify: async messages => {
    const { proposedAnswers } = JSON.parse(messages[1].content);
    reviewed.push(...proposedAnswers.map(q => q.id));
    return JSON.stringify({ checks: proposedAnswers.map(q => ({ id: q.id, valid: true })) });
  } });
  const write = f.db.writeMaterial.bind(f.db);
  let failOnce = true;
  f.db.writeMaterial = async (user, course, ref, value) => {
    if (failOnce && ref.includes("#draft#b1:")) {
      failOnce = false;
      throw Error("simulated private storage outage");
    }
    return write(user, course, ref, value);
  };
  const api = f.service(), created = await api.create(f.context, f.detected, "draft-outage");
  const get = () => api.get("alice", "math", created.id);
  const partial = await waitFor(get, job => job.status === "partial");
  const view = await api.publicJob(partial);
  assert.equal(view.completed, 15);
  assert.match(view.error, /已暂停/);
  assert.doesNotMatch(JSON.stringify(view), /final answer for q1\(|private storage|#draft#/);
  assert.equal(f.calls.get("q1"), 1);
  assert.equal(reviewed.includes("q1"), false);
  await api.retry(partial);
  await waitFor(get, job => job.status === "completed");
  assert.equal(f.calls.get("q1"), 2);
  assert.equal(f.calls.get("q6"), 1);
  assert.equal(reviewed.length, 20);
  assert.equal(new Set(reviewed).size, 20);
});

for (const change of ["raw", "prompt", "read"]) test("draft recovery fails closed on " + change, async t => {
  let reviews = 0;
  const f = await fixture(t, { verify: async (messages, files, signal) => {
    const { proposedAnswers } = JSON.parse(messages[1].content);
    if (proposedAnswers.some(q => q.id === "q1") && ++reviews === 1) await delay(30000, undefined, { signal });
    return JSON.stringify({ checks: proposedAnswers.map(q => ({ id: q.id, valid: true })) });
  } });
  const first = f.service(), created = await first.create(f.context, f.detected, "draft-change-" + change);
  const get = () => f.db.getStudyJob("alice", "math", created.id);
  await waitFor(() => reviews, n => n === 1);
  await first.stop();
  const ref = (await get()).batches[0].draft;
  const read = f.db.readMaterial.bind(f.db);
  assert.ok(ref);
  if (change === "read") {
    let failOnce = true;
    f.db.readMaterial = async (...args) => {
      if (failOnce && args[2] === ref) {
        failOnce = false;
        throw Error("temporary read failure");
      }
      return read(...args);
    };
  } else {
    const id = change === "raw" ? ref : "STUDYINPUT#" + created.id;
    const value = await read("alice", "math", id);
    if (change === "raw") value.raw = value.raw.replace("Method", "Tampered");
    else value.message += " Explain in more detail.";
    await f.db.writeMaterial("alice", "math", id, value);
  }
  const second = f.service();
  const paused = await waitFor(get, job => job.status === "partial");
  assert.match(paused.error, /已暂停/);
  assert.equal(reviews, 1);
  assert.equal(f.calls.get("q1"), 1);
  assert.doesNotMatch(JSON.stringify(await second.publicJob(paused)), /Tampered|final answer for q1\(|#draft#/);
  await second.retry(paused);
  const finished = await waitFor(get, job => job.status === "completed");
  assert.equal(f.calls.get("q1"), change === "read" ? 1 : 2);
  assert.equal(reviews, 2);
  assert.doesNotMatch(JSON.stringify(await second.publicJob(finished)), /Tampered|#draft#/);
  assert.ok(finished.batches.every(batch => !batch.draft));
});

test("a stale writer cannot replace or remove another attempt's private draft", async t => {
  const { read, save, discard } = require("../lib/study-review-draft");
  const f = await fixture(t);
  const batch = { id: "b1", questionIds: ["q1"], token: "current", status: "running" };
  const job = await f.db.saveStudyJob({ userId: "alice", courseId: "math", conversationId: "default", id: "job",
    createdAt: new Date().toISOString(), status: "running", batches: [batch] });
  const signal = new AbortController().signal;
  const draft = await save(f.db, job, batch, ["v1"], "key", "original", signal);
  const current = { ...batch, draft };
  await assert.rejects(save(f.db, job, { ...batch, token: "late" }, ["v1"], "key", "late", signal), /expired/);
  assert.equal((await f.db.getStudyJob("alice", "math", job.id)).batches[0].draft, draft);
  assert.equal(await read(f.db, job, current, ["v1"], "key"), "original");
  for (const changed of [{ id: "other" }, { courseId: "stats" }, { userId: "bob" }, { conversationId: "other" }]) {
    assert.equal(await read(f.db, { ...job, ...changed }, current, ["v1"], "key"), null);
  }
  assert.equal(await read(f.db, job, current, ["v2"], "key"), null);
  assert.equal(await read(f.db, job, { ...current, questionIds: ["q2"] }, ["v1"], "key"), null);
  await discard(f.db, job, batch, "STUDYRESULT#job#draft#b1");
  assert.equal(await read(f.db, job, current, ["v1"], "key"), "original");
});

test("manual retry followed by automatic retry keeps untouched dependent batches initial", async t => {
  const { attempt } = require("../lib/study-recovery");
  const seen = [];
  const f = await fixture(t, {
    plan(messages) {
      const { questions } = JSON.parse(messages[1].content);
      return JSON.stringify({ questions: questions.map(({ id }) => ({ id, queries: ["cost"], dependsOn: id === "q6" ? ["q1"] : [] })) });
    },
    fail: (id, n) => id === "q1" && n <= 3,
    inspectAnswer(request) {
      const ctx = attempt.getStore();
      for (const q of request.questions) seen.push([q.id, ctx.kind, ctx.retry]);
    }
  });
  const api = f.service(), job = await api.create(f.context, f.detected, "retry-dependent");
  const read = () => api.get("alice", "math", job.id);
  const partial = await waitFor(read, j => j.status === "partial");
  assert.equal(partial.batches.find(b => b.allIds.includes("q6")).attempts, 0);
  await Promise.all([api.retry(partial), api.retry(partial)]);
  await waitFor(read, j => j.status === "completed");
  assert.deepEqual(seen.filter(([id]) => id === "q1"), [
    ["q1", "initial", false], ["q1", "automatic", true], ["q1", "manual", true], ["q1", "automatic", true]
  ]);
  assert.deepEqual(seen.filter(([id]) => id === "q6"), [["q6", "initial", false]]);
  assert.equal(seen.filter(([,kind]) => kind === "manual").length, 1);
});

test("retrying planning does not relabel the first solution batches", async t => {
  const { attempt } = require("../lib/study-recovery");
  const plans = [], batches = [];
  const f = await fixture(t, {
    plan(messages) {
      const ctx = attempt.getStore();
      plans.push([ctx.kind, ctx.retry, ctx.batchId]);
      if (plans.length === 1) throw Object.assign(Error("本周 AI 额度不足"), { usageError: true });
      const { questions } = JSON.parse(messages[1].content);
      return JSON.stringify({ questions: questions.map(({ id }) => ({ id, queries: ["cost"], dependsOn: [] })) });
    },
    inspectAnswer() { batches.push(attempt.getStore().kind); }
  });
  const api = f.service(), job = await api.create(f.context, f.detected, "manual-plan-retry");
  const read = () => api.get("alice", "math", job.id);
  await api.retry(await waitFor(read, j => j.status === "failed"));
  await waitFor(read, j => j.status === "completed");
  assert.deepEqual(plans, [["initial", false, "plan"], ["manual", true, "plan"]]);
  assert.deepEqual(batches, Array(4).fill("initial"));
});
