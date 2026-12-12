"use strict";

// Run only as an operator on the private-beta host. No user chats or files are read.
const fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const { selectAiModel } = require("../../lib/ai-routing");
const { upgradeSolModel, SOL_MODEL } = require("../../lib/ai-models");
const { studyAnswerDetail } = require("../../lib/study-answer-detail");
const { cost } = require("../../lib/ai-usage");
const { renderComparison, score } = require("./decision");
const blind = process.argv.includes("--blind");
const tasks = blind ? require("./held-out") : require("./cases");
const responseSchema = require("./response-schema");
const strict = blind || process.argv.includes("--strict");
const env = process.env;
const limitFormat = strict ? "an object with operator and numeric threshold" : "a pair [operator, numeric threshold]";
const protocol = "Return a JSON object with three arrays: limits, rows, answers. Each row has keys option and values. Each limit is " + limitFormat + ". Return one limit per supplied metric, one named row per option and one value per metric in the given order. Allowed operators are <, <=, >, >=. Use an arithmetic formula string for each computed quantity or secondary answer, a number for a given, or null when the information is insufficient. Use only numbers, +, -, *, /, parentheses and Excel ROUNDUP, ROUNDDOWN, ROUND, MAX, MIN. No percent signs or leading equals sign. Use the units in the question and field names. Return every additional answer in the requested order. Do not write a narrative or a separate choice: the application computes it from these same rows.";
const instructions = blind ? protocol + " Extract the option names exactly from the question. Identify the relevant constrained metrics and any additionally requested scalar facts yourself; put their short descriptive Chinese names and units in metrics and facts, in the requested order. Do not add another constraint for a quantity already incorporated into the calculation. Express probabilities as percentages on a 0 to 100 scale." : protocol;
const reviewFormat = strict ? "Return accept=true and replacement=null to accept, or accept=false and the corrected table in replacement." : 'Return {"accept":true} to accept; otherwise return the complete corrected table.';

async function call(model, system, input, review = false) {
  const start = performance.now();
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method:"POST", signal:AbortSignal.timeout(90000),
    headers:{ authorization:"Bearer " + env.OPENAI_API_KEY, "content-type":"application/json" },
    body: JSON.stringify({model, store:false, reasoning_effort:"low", max_completion_tokens:2300,
      ...(strict ? {response_format:responseSchema(review, blind)} : {}),
      messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(input)}]})
  });
  const payload = await response.json();
  if (!response.ok) throw Error("provider HTTP " + response.status + " " + (payload.error?.code || ""));
  const micros = cost(model, payload);
  if (micros === null || !payload.usage) throw Error("missing measured cost");
  const reply = payload.choices?.[0]?.message?.content || "";
  let data = null;
  if (payload.choices[0].finish_reason === "stop") {
    try { data = JSON.parse(reply.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,"")); } catch { /* Count malformed output as a miss. */ }
  }
  return { data, elapsedMs:Math.round(performance.now()-start), micros, usage:payload.usage,
    providerId:payload.id, model:payload.model, finish:payload.choices[0].finish_reason };
}
function evaluate(task, draft) {
  let result = null, error;
  try {
    const fields = blind ? { options:draft.rows.map(r=>r.option), metrics:draft.metrics, facts:draft.facts } : task;
    result = renderComparison(fields, strict ? { ...draft, limits:draft.limits.map(l => [l.operator,l.threshold]) } : draft);
  } catch (e) { error = e.message; }
  if (blind) return {result,error}; // Judge extracted metric meanings independently after collecting outputs.
  return { result, error, ...score(task, result) };
}
async function main() {
  if (env.APP_BASE_URL !== "https://beta.studybridge.ink" || !env.OPENAI_API_KEY) throw Error("Private beta configuration required");
  const output = process.argv[2];
  const rounds = Number(process.argv[3] || 2);
  if (!output || ![1,2].includes(rounds)) throw Error("Expected a private output path and 1 or 2 rounds");
  const models = {
    simpleModel:upgradeSolModel(env.OPENAI_SIMPLE_MODEL || env.STUDYBRIDGE_SIMPLE_MODEL || env.OPENAI_MODEL || "gpt-6-luna"),
    complexModel:upgradeSolModel(env.OPENAI_COMPLEX_MODEL || env.STUDYBRIDGE_COMPLEX_MODEL || env.OPENAI_MODEL || SOL_MODEL)
  };
  const existing = fs.existsSync(output) ? fs.readFileSync(output,"utf8").trim().split("\n").filter(Boolean).map(line=>JSON.parse(line)) : [];
  const append = value => fs.appendFileSync(output,JSON.stringify(value)+"\n",{mode:0o600});
  for (let round=1; round<=rounds; round++) {
    for (const task of round===1 ? tasks : [...tasks].reverse()) {
      const {question, options, metrics, facts} = task;
      const input = blind ? { question } : { question, options, metrics, additionalAnswers:facts };
      const model = selectAiModel({message:question,mode:""},models);
      const records = existing.filter(r=>r.round===round && r.id===task.id);
      if (records.some(r=>r.arm==="B")) continue;
      let first = records.find(r=>r.arm==="A");
      if (!first) {
        const raw = await call(model, studyAnswerDetail("low") + "\n" + instructions, input);
        first = {round,id:task.id,arm:"A",...raw,...evaluate(task,raw.data)};
        append(first);
      }
      const review = await call(model, "Independently solve the original question before checking the proposed table. Recompute the mapping of names to quantities, strict or inclusive cutoffs, missing conditional data, units, and every extra answer. Accept only if all are correct and renderable. " + reviewFormat + " For the comparison table: " + instructions, { ...input, proposed:first.data }, true);
      const accepted = review.data?.accept === true && (strict ? review.data.replacement === null : Object.keys(review.data).length === 1);
      const second = {round,id:task.id,arm:"B",...review,accepted,...evaluate(task,accepted ? first.data : strict ? review.data?.replacement : review.data),
        elapsedMs:first.elapsedMs + review.elapsedMs, micros:first.micros + review.micros,
        reviewMs:review.elapsedMs, reviewMicros:review.micros};
      append(second);
      console.log([round,task.id,first.correct,second.correct,first.micros,second.reviewMicros].join(" "));
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode=1; });
