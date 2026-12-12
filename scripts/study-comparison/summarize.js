"use strict";

const fs = require("node:fs");
const { renderComparison, score } = require("./decision");
const repeated = require("./cases");
const heldOut = require("./held-out");

function summarize(path, format) {
  const tasks = format === "blind" ? heldOut : repeated;
  const rows = fs.readFileSync(path,"utf8").trim().split("\n").map(JSON.parse);
  const pairs = [];
  for (const first of rows.filter(r=>r.arm === "A")) {
    const second = rows.find(r=>r.arm === "B" && r.id === first.id && r.round === first.round);
    if (!second) throw Error("missing review");
    const task = tasks.find(t=>t.id === first.id);
    const records = [first,second];
    const arms = records.map((r,i) => {
      const table = i === 0 || second.accepted ? first.data : format === "plain" ? second.data : second.data?.replacement;
      let result, error;
      try {
        const fields = format === "blind" ? {options:table.rows.map(row=>row.option),metrics:table.metrics,facts:table.facts} : task;
        const limits = format === "plain" ? table.limits : table.limits.map(l=>[l.operator,l.threshold]);
        result = renderComparison(fields, { ...table, limits });
      } catch (e) { error = e.message; }
      // Blind results retain model-authored labels for a separate semantic audit.
      let scored = result;
      if (result && format === "blind") {
        const aligned = task.options.map(option => result.outcomes.find(r=>r.option===option));
        scored = aligned.every(Boolean) && aligned.length === result.outcomes.length &&
          result.limits.length === task.oracle.limits.length && result.answers.length === task.oracle.answers.length
          ? { ...result, outcomes:aligned } : null;
      }
      return { ...score(task,scored), result, error, model:r.model, metrics:table?.metrics, facts:table?.facts,
        elapsedMs:r.elapsedMs, micros:r.micros, usage:r.usage };
    });
    pairs.push({id:first.id,round:first.round,arms,accepted:second.accepted});
  }
  return pairs;
}
function metrics(pairs, arm) {
  const samples = pairs.map(p=>p.arms[arm]);
  const sorted = samples.map(r=>r.elapsedMs).sort((a,b)=>a-b);
  const n = sorted.length;
  return {n, correct:samples.filter(r=>r.correct).length, choice:samples.filter(r=>r.choiceCorrect).length,
    consistent:samples.filter(r=>r.consistent).length, noAnswer:samples.filter(r=>!r.result).length,
    medianMs:(sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)])/2,
    p95Ms:sorted[Math.ceil(n*.95)-1], totalMicros:samples.reduce((s,r)=>s+r.micros,0)};
}
if (require.main === module) {
  const [format,path] = process.argv.slice(2);
  const pairs = summarize(path,format);
  console.log(JSON.stringify({A:metrics(pairs,0),B:metrics(pairs,1), changed:pairs.filter(p=>p.arms[0].correct!==p.arms[1].correct).map(p=>[p.round,p.id])},null,2));
}
module.exports = { summarize, metrics };
