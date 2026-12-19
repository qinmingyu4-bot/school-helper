"use strict";
// These providers test orchestration, not model accuracy or actual prices.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyJobs } = require("../lib/study-jobs");
const { createStudyIndex } = require("../lib/study-index");
const { studyAnswerDetail } = require("../lib/study-answer-detail");
const { readResults } = require("../lib/study-results");
const { cost } = require("../lib/ai-usage");

const paper = { id: "doc:paper", kind: "text", name: "Exercises.txt",
  text: Array.from({ length: 20 }, (_, i) => (i + 1) + ". Convert " + (i + 1) +
    " kilometres.\n(a) Give metres.\n(b) Give centimetres.").join("\n") };
const lesson = user => ({ id: "doc:unit-" + user, kind: "text", name: "Units.txt",
  text: "Course " + user + ". One kilometre is 1000 metres. One metre is 100 centimetres." });
const stages = ["plan", "answer", "verify"];
const levels = ["low", "medium", "high", "xhigh", "max"];

for (const efforts of [["high"], levels]) {
  test(efforts.length + " student(s): 20 questions, isolated sources, complete review and selective retries", async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-quality-"));
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local.file = path.join(dir, "db.json");
    const calls = [], attempts = new Set(), errors = [];
    // Use the same synthetic token schedule as the standalone 10-question baseline.
    function provider(stage, respond) {
      return async (messages, files, signal, owner, effort) => {
        try {
          const request = JSON.parse(messages[1].content);
          const ids = (request.proposedAnswers || request.questions).map(q => q.id);
          if (stage !== "plan") {
            const input = stage === "answer" ? request : request.task;
            for (const { id } of input.questions) {
              const entries = input.evidence[id];
              assert.ok(entries.length > 0);
              for (const entry of entries) assert.equal(entry.text, lesson(owner).text);
            }
          }
          if (stage === "answer") {
            assert.equal(effort, owner);
            assert.ok(messages[0].content.includes(studyAnswerDetail(owner)));
          }
          const n = ids.length;
          const usage = { plan: [1000, 200], answer: [500 + 200 * n, 160 * n], verify: [500 + 300 * n, 40 * n] }[stage];
          const micros = cost(stage === "plan" ? "gpt-6-luna" : "gpt-6.2-sol",
            { usage: { input_tokens: usage[0], output_tokens: usage[1] } });
          assert.ok(Number.isSafeInteger(micros) && micros > 0);
          const start = performance.now();
          await delay(5, undefined, { signal });
          const result = respond(request, owner);
          calls.push({ stage, owner, ids, micros, ms: performance.now() - start });
          return JSON.stringify(result);
        } catch (error) { errors.push(error); throw error; }
      };
    }
    const jobs = createStudyJobs({
      db, index: createStudyIndex({ db }), loadSources: async job => [paper,
        ...(await db.listDocuments(job.userId, job.courseId)).map(doc => ({
          id: "doc:" + doc.id, name: doc.title, text: doc.text, kind: "text", sourcePages: doc.sourcePages
        }))],
      learningInstruction: () => "Use English.",
      saveQuestion: q => db.saveStudyMessage({ id: q.messageId, userId: q.user.id, courseId: q.course.id,
        conversationId: q.conversationId, role: "user", content: q.message, createdAt: q.createdAt, studyJobId: q.studyJobId },
        { jobGuard: q.jobGuard }),
      finalize: (job, content, interrupted) => db.saveStudyMessage({ id: job.assistantId, userId: job.userId,
        courseId: job.courseId, conversationId: "default", role: "assistant", content, interrupted,
        studyJobId: job.id, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() }, { jobGuard: job }),
      plan: provider("plan", ({ questions }) => ({ questions })),
      answer: provider("answer", ({ questions, evidence }, owner) => ({
        answers: questions.map(q => {
          const passage = evidence[q.id][0];
          const first = !attempts.has(owner + q.id);
          attempts.add(owner + q.id);
          const fault = efforts.length > 1 && first;
          const metres = Number(q.text.match(/Convert (\d+)/)[1]) * 1000;
          const parts = q.parts.map(id => ({
            id, basis: "derived", status: "done",
            text: id === "a" ? (fault && owner === "low" && q.id === "q3" ? "0 m" : metres + " m") : metres * 100 + " cm",
            sources: [fault && owner === "medium" && q.id === "q3" ? "q99.S1" : passage.ref]
          }));
          if (fault && owner === "max" && q.id === "q3") parts.pop();
          return { id: q.id, parts };
        })
      })),
      verify: provider("verify", ({ proposedAnswers }) => ({
        checks: proposedAnswers.map(q => ({ id: q.id, valid: q.parts[0].text !== "0 m" }))
      }))
    });
    t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
    await jobs.stop(); // Admit the entire group before opening the two slots.
    const message = "Solve all questions";
    const set = jobs.detectSet({ message, sources: [paper] });
    assert.equal(set.questions.length, 20);
    const created = [];
    for (const id of efforts) {
      const course = await db.createCourse({ userId: id, id: "c-" + id, name: "Units" });
      await db.createDocument({ id: "unit-" + id, userId: id, courseId: course.id,
        title: lesson(id).name, text: lesson(id).text }, { courseGuard: course });
      created.push(await jobs.create({ user: { id }, course, conversationId: "default", message,
        mode: "guided", thinkingEffort: id, attachments: [] }, set, "sample-request"));
    }
    const released = Date.now();
    jobs.start();
    const deadline = released + 45000;
    let completed;
    do {
      await delay(10);
      if (errors.length) throw errors[0];
      completed = await Promise.all(created.map(j => jobs.get(j.userId, j.courseId, j.id)));
      assert.ok(Date.now() < deadline, "group stalled: " + completed.map(j => j.status));
    } while (completed.some(j => ["queued", "planning", "running"].includes(j.status)));
    await jobs.stop();
    assert.equal(errors.length, 0);
    for (const job of completed) {
      const owner = job.userId;
      assert.equal(job.status, "completed", job.error);
      const view = await jobs.publicJob(job);
      assert.equal(view.completed, 20);
      assert.deepEqual(view.remaining, []);
      const saved = await readResults(db, job, { forDispatch: true });
      const messages = await db.listMessages(owner, job.courseId, 10, "default");
      assert.equal(messages.filter(m => m.role === "assistant" && !m.interrupted).length, 1);
      assert.equal(messages.length, 2);
      const replies = [view.content, messages.find(m => m.role === "assistant").content];
      for (const reply of replies) assert.equal(reply.match(/^### /gm)?.length, 40);
      const log = calls.filter(c => c.owner === owner);
      const count = (stage, id) => log.filter(c => c.stage === stage && c.ids.includes(id)).length;
      for (let i = 1; i <= 20; i++) {
        const id = "q" + i;
        const retry = efforts.length > 1 && i === 3 && ["low", "medium", "max"].includes(owner);
        assert.equal(count("plan", id), 1);
        assert.equal(count("answer", id), retry ? 2 : 1);
        assert.equal(count("verify", id), retry && owner === "low" ? 2 : 1);
        const { parts } = saved.get(id);
        assert.deepEqual(parts.map(p => [p.id, p.text]), [["a", i + "000 m"], ["b", i + "00000 cm"]]);
        for (const part of parts) {
          assert.equal(part.sources.length, 1);
          assert.equal(part.sources[0].ref, id + ".S1");
          assert.equal(part.sources[0].sourceId, lesson(owner).id);
          const block = "### " + i + "(" + part.id + ")\n\n" + part.text + "\n\n";
          for (const reply of replies) assert.equal(reply.split(block).length, 2, "missing or duplicate " + block);
        }
      }
      for (const number of [1, 10, 20]) {
        const id = "q" + number;
        const preview = await jobs.citation(job, { question: id, part: "a", ref: id + ".S1" });
        assert.equal(preview.view.excerpt, lesson(owner).text);
      }
      if (process.env.SB29_METRICS === "1") {
        const duration = stage => Math.round(log.filter(c => c.stage === stage).reduce((sum, c) => sum + c.ms, 0));
        const elapsed = field => Date.parse(job[field]) - Date.parse(job.createdAt);
        console.log("SB29", JSON.stringify({ users: efforts.length, effort: owner, firstQueueMs: elapsed("startedAt"),
          afterReleaseMs: Date.parse(job.startedAt) - released, totalMs: elapsed("completedAt"),
          providerMs: Object.fromEntries(stages.map(s => [s, duration(s)])),
          calls: log.length, simulatedMicros: log.reduce((sum, c) => sum + c.micros, 0) }));
      }
    }
  });
}
