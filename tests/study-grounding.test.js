const { test } = require("node:test");
const assert = require("node:assert/strict");
const { refersToVisual, missingStudyVisuals } = require("../lib/study-grounding");
const { selectStudyVisuals } = require("../lib/study-context");

test("missing-figure detection distinguishes a referenced original from drawing a new graph", () => {
  for (const text of ["根据下图求 x", "如图，求面积", "Find the slope from the graph", "Use Figure 2 to find x", "The triangle is shown below"]) assert(refersToVisual(text), text);
  for (const text of ["画出 y=x 的图像", "Draw a graph of y=x", "Explain integration", "Calculate 2+2"]) assert(!refersToVisual(text), text);
});

test("normal chat identifies omitted current images and unavailable named course originals", () => {
  const attachments = Array.from({ length: 9 }, (_, n) => ({ name: `q${n}.png`, kind: "image", dataUrl: `data:image/png;base64,${n}` }));
  const visuals = selectStudyVisuals(attachments, "解题", attachments);
  assert.deepEqual(missingStudyVisuals({ message: "解题", currentAttachments: attachments, attachments, visuals }), ["q0.png"]);
  assert.deepEqual(missingStudyVisuals({ message: "Explain exam.pdf", documents: [{ title: "exam.pdf", text: "OCR", hasSourcePdf: true }] }), ["exam.pdf"]);
  assert.deepEqual(missingStudyVisuals({ message: "Explain q1.png", attachments, visuals }), []);
});

test("figure references in extracted text do not mark an original as missing", () => {
  const rubric = { name: "rubric.docx", kind: "docx", text: '图表引用须标注编号，如“如图1所示”。' };
  assert.deepEqual(missingStudyVisuals({ message: "一步一步指导我完成", currentAttachments: [rubric] }), []);
  assert.deepEqual(missingStudyVisuals({ message: "Summarize rubric.docx", attachments: [rubric] }), []);
});

test("course titles match their actual original file by identity, not by filename", () => {
  const documents = [{ id: "doc1", title: "期末试卷", hasSourcePdf: true }];
  const original = { kind: "pdf", name: "scan.pdf", documentId: "doc1", sourceName: "期末试卷", dataUrl: "data:application/pdf;base64," + Buffer.from("%PDF-1.7\nfixture").toString("base64") };
  const other = Array.from({ length: 9 }, (_, n) => ({ kind: "image", name: `old${n}.png`, dataUrl: `data:image/png;base64,${n}` }));
  const visuals = selectStudyVisuals([original, ...other], "请讲解期末试卷");
  assert(visuals.includes(original));
  assert.deepEqual(missingStudyVisuals({ message: "请讲解期末试卷", documents, visuals }), []);
  assert.deepEqual(missingStudyVisuals({ message: "请讲解期末试卷", documents, visuals: [{ ...original, documentId: "another-doc" }] }), ["期末试卷"]);
});
