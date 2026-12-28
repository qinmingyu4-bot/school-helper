"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStudyIndex } = require("../lib/study-index");
const { buildMaterialContext, materialContextNeedsRetrieval } = require("../lib/study-context");
const { prepareStudyInput } = require("../lib/study-input");

function indexFixture() {
  const saved = new Map(), counts = { reads:0, digests:0 };
  const db = {
    async readMaterial(user, course, id) { counts.reads++; return saved.get(id); },
    async writeMaterial(user, course, id, row) { saved.set(id,row); }
  };
  const pages = [];
  Object.defineProperty(pages,"toJSON",{ value() { counts.digests++; return []; } });
  return { index:createStudyIndex({db}), pages, counts };
}

test("15 source, five question batch computes each full revision once; preserves evidence across runs", async () => {
  const { index, counts, pages } = indexFixture();
  const sources = Array.from({length:15}, (_,i) => ({
    id:"source-"+i, name:"Lecture "+i, sourcePages:pages, text:("opportunity cost example "+i+"\n").repeat(1200)
  }));
  for (const source of sources) await index.prepare("u","c",source);
  const questions = Array.from({length:5}, (_,i) => ({id:"q"+i,text:"opportunity cost example "+i}));
  const expected = {};
  for (const q of questions) expected[q.id] = await index.retrieve("u","c",sources,q.text,[],{limit:4,referencePrefix:q.id+".S"});
  index.invalidate("u","c");
  counts.reads = counts.digests = 0;
  const actual = await index.retrieveBatch("u","c",sources,questions);
  assert.deepEqual(actual, expected);
  assert.ok(Object.values(actual).every(hits => hits.length === 4));
  assert.equal(counts.reads,15);
  assert.equal(counts.digests,15);
});

test("same text with a different attachment position uses current citation metadata", async () => {
  const { index } = indexFixture();
  const source = {id:"same",name:"Example",text:"Proof of work",kind:"pdf",materialId:"first",attachmentIndex:1};
  const [a] = await index.retrieve("u","c",[source],"proof");
  const [b] = await index.retrieve("u","c",[{...source,kind:"text",materialId:"second",attachmentIndex:4}],"proof");
  assert.equal(a.revision,b.revision);
  assert.deepEqual([b.kind,b.materialId,b.attachmentIndex],["text","second",4]);
});

test("different revisions sharing an id must not cross-associate passages in a batch", async () => {
  const { index } = indexFixture();
  const a = {id:"same",name:"notes",text:"induction"}, b = {...a,text:"deduction"};
  const results = await index.retrieveBatch("u","c",[a,b],[{id:"q",text:"induction"}]);
  assert.equal(results.q.length,1);
  assert.equal(results.q[0].text,a.text);
  assert.equal(results.q[0].revision,index.revision(a));
});

test("short material uses the server rendering fallback with page and line references", async () => {
  const documents = [{id:"doc",title:"Proof",text:"line 1\nline 2",sourcePages:[{page:1,start:0,end:13}]}];
  const attachments = [{kind:"text",name:"Evidence",text:"second proof"}];
  const input = { documents, attachments, message:"prove" };
  const expected = buildMaterialContext(input);
  assert.match(expected,/Verified PDF page 1/);
  assert.match(expected,/source reference: A1/);
  assert.equal(materialContextNeedsRetrieval({...input,budget:expected.length}),false);
  assert.equal(materialContextNeedsRetrieval({...input,budget:expected.length-1}),true);
  const prepared = await prepareStudyInput(input);
  assert.equal(prepared.materialContext, undefined);
  assert.equal(prepared.materialContext ?? buildMaterialContext(input), expected);
});

test("a crowded first source cannot hide a missing comparison term in the last PDF", async () => {
  const { index } = indexFixture();
  const text = Array.from({ length: 3400 }, (_, i) => "alpha beta gamma " + i + " ").join("");
  const tail = "formula ".repeat(1224);
  const rule = "omegacap = 0.45; exception: 0.12";
  const documents = [
    { id: "a", title: "Workbook", text },
    { id: "b", title: "Appendix.pdf", text: tail + rule,
      sourcePages: [{ page: 49, start: tail.length, end: tail.length + rule.length }] }
  ];
  const message = "How do alpha beta gamma differ from omegacap?";
  const answers = [];
  for (const supplement of [false, true, false]) {
    const result = await prepareStudyInput({ documents, message,
      retrieve: (sources, question, alternatives) =>
        index.retrieve("u", "c", sources, question, alternatives, { limit: 22, coverageQuery: supplement ? message : "" }) });
    answers.push(result.materialContext);
  }
  assert.equal(answers[0], answers[2], "supplements must not poison ordinary cached lookups");
  assert.ok(!answers[0].includes("omegacap"));
  assert.ok(answers[1].startsWith(answers[0]), "keep all previous evidence and its original order");
  assert.ok(answers[1].includes("omegacap = 0.45; exception: 0.12"), "late exception is missing");
  assert.ok(answers[1].includes("Verified PDF page 49"));
  assert.ok(answers[1].length < 60000);
  const file = { name: "current.txt", kind: "text", text: "ORIGINAL_UPLOAD" };
  const mixed = await prepareStudyInput({ documents, attachments: [file], currentAttachments: [file], message,
    retrieve: (sources, query, alternatives) =>
      index.retrieve("u", "c", sources, query, alternatives, { limit: 22, coverageQuery: message }) });
  assert.ok(mixed.materialContext.includes("ORIGINAL_UPLOAD"));
  assert.ok(mixed.materialContext.includes(rule), "missing supporting evidence with a current upload");
  assert.ok(mixed.materialContext.includes("Verified PDF page 49"));
});
