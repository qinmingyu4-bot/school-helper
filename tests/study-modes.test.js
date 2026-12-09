const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const config = require("../public/study-modes");

test("browser and server share six complete learning workflows", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/study-modes.js"), "utf8"), browser);
  assert.equal(JSON.stringify(browser.StudyBridgeStudyModes.modes), JSON.stringify(config.modes));
  assert.deepEqual(Object.keys(config.modes), ["preview", "guided", "review", "assignment", "exam", "cram"]);
  assert.ok(config.getMode(config.defaultMode));
  const questions = new Set();
  for (const [id, mode] of Object.entries(config.modes)) {
    assert.equal(mode.prompts.length, 4);
    assert.ok(config.buildInstruction(id).includes(mode.instruction));
    for (const [label, question] of mode.prompts) {
      assert.ok(label.length > 0 && question.length > label.length);
      assert.ok(!questions.has(question), `Duplicate preset: ${label}`);
      questions.add(question);
    }
  }
  assert.equal(config.globalPrompts.length, 2);
});

test("non-study and inherited keys do not acquire academic workflows", () => {
  for (const id of ["cheatsheet", "email", "tool-docs", "unknown", "__proto__", "constructor", "", undefined]) {
    assert.equal(config.getMode(id), null);
    assert.equal(config.buildInstruction(id), "");
  }
});

test("all learning modes teach short problem requests while preserving explicit limits", () => {
  for (const mode of Object.keys(config.modes)) {
    const instruction = config.buildInstruction(mode);
    assert.ok(instruction.includes('"怎么做"'));
    assert.ok(instruction.includes("Define unfamiliar concepts and notation"));
    assert.ok(instruction.includes("explicitly compare the two"));
    assert.ok(instruction.includes("short answer, hints only, interactive quizzes"));
    assert.ok(instruction.includes("page-limited cheatsheets"));
    assert.ok(instruction.includes("not unrelated everyday questions"));
  }
});

test("every study mode teaches method, reasons and reproducible work before final answers", () => {
  for (const mode of Object.keys(config.modes)) {
    const instruction = config.buildInstruction(mode);
    for (const requirement of ["teach me", "method and why it applies", "intermediate steps a beginner needs", "coefficients, exponents, bounds and signs", "chain-rule inner derivative", "upper-minus-lower", "endpoint limit", "finish teaching one part", "language settings never mean skipping", "answer-only requests", "withheld quiz solutions"]) assert.ok(instruction.includes(requirement), `${mode}: ${requirement}`);
    assert.ok(!instruction.includes("final-answer-first default"));
  }
});

test("practice exam instructions cover the English default, explicit language, paper layout and answer timing", () => {
  const instruction = config.practiceExamInstruction;
  assert.match(instruction, /use English for the entire question paper/);
  assert.match(instruction, /Honor an explicit request to set the paper in another language/);
  assert.match(instruction, /出5道题给我/);
  assert.match(instruction, /:::exam/);
  assert.match(instruction, /:::answer 2/);
  assert.match(instruction, /answer key or marking guide only when asked/);
});
