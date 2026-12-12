"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { renderComparison, score } = require("../scripts/study-comparison/decision");
const cases = [...require("../scripts/study-comparison/cases"), ...require("../scripts/study-comparison/held-out")];
function fromKey(task) {
  return { limits:task.oracle.limits, rows:task.options.map((option,i)=>({option,values:task.oracle.values[i]})), answers:task.oracle.answers };
}
test("each oracle produces the named decisions irrespective of row order", () => {
  for (const task of cases) {
    const draft = fromKey(task);
    draft.rows.reverse();
    assert.deepEqual(score(task,renderComparison(task,draft)), { correct:true, consistent:true, choiceCorrect:true }, task.id);
  }
});
test("duplicates, missing cells and formulas outside the numeric grammar cannot yield a recommendation", () => {
  const task = cases[0];
  const draft = fromKey(task);
  draft.rows[1].option = draft.rows[0].option;
  assert.throws(()=>renderComparison(task,draft),/ambiguous/);
  for (const values of [[],["A1+1"],["1/0"],[["<=",34]],["UNKNOWN(34)"]]) {
    const invalid = fromKey(task);
    invalid.rows[0].values = values;
    assert.throws(()=>renderComparison(task,invalid));
  }
});
test("supports the declared MIN and MAX functions and whole-lot arithmetic", () => {
  const task = cases.find(t=>t.id==="whole-pack");
  const draft = fromKey(task);
  draft.rows[0].values = ["ROUNDUP(261/40,0)*8+MAX(10,0)"];
  draft.rows[1].values = ["ROUNDUP(261/90,0)*MIN(20,40)"];
  assert.equal(score(task,renderComparison(task,draft)).correct,true);
});
test("a consistent but incorrectly assigned result fails the independent accuracy check", () => {
  const task = cases[0];
  const draft = fromKey(task);
  [draft.rows[0].values,draft.rows[1].values] = [draft.rows[1].values,draft.rows[0].values];
  assert.deepEqual(score(task,renderComparison(task,draft)),{correct:false,consistent:true,choiceCorrect:false});
});
