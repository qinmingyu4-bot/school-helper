"use strict";

const FormulaParser = require("fast-formula-parser");
const numericArguments = args => args.map(arg => FormulaParser.FormulaHelpers.accept(arg, FormulaParser.Types.NUMBER));
const parser = new FormulaParser({ functions: {
  MAX: (...args) => Math.max(...numericArguments(args)),
  MIN: (...args) => Math.min(...numericArguments(args))
} });
const operatorChecks = {
  "<": (a, b) => a < b, "<=": (a, b) => a <= b,
  ">": (a, b) => a > b, ">=": (a, b) => a >= b
};
const labels = { yes: "可选", no: "不符合", unknown: "资料不足" };
function numberFrom(expression) {
  if (expression === null) return null;
  if (typeof expression !== "string" && typeof expression !== "number") throw Error("invalid numeric expression");
  const formula = String(expression).trim();
  const allowed = formula.replace(/\b(?:ROUNDUP|ROUNDDOWN|ROUND|MAX|MIN)\b/g, "");
  if (!formula || formula.length > 160 || /[^\d.+\-*/(),\s]/.test(allowed)) throw Error("invalid numeric expression");
  const value = parser.parse(formula, {sheet:"test", row:1, col:1});
  if (!Number.isFinite(value)) throw Error("undefined numeric expression");
  return Number(value.toPrecision(12));
}
function exactArray(value, length) {
  if (!Array.isArray(value) || value.length !== length) throw Error("incomplete comparison");
  return value;
}
function renderComparison(task, draft) {
  const limits = exactArray(draft.limits, task.metrics.length).map(limit => {
    if (!Array.isArray(limit) || limit.length !== 2 || !Object.hasOwn(operatorChecks,limit[0]) || !Number.isFinite(limit[1])) throw Error("invalid threshold");
    return limit;
  });
  const rows = exactArray(draft.rows, task.options.length);
  const outcomes = task.options.map(option => {
    const matches = rows.filter(row => row.option === option);
    if (matches.length !== 1) throw Error("missing or ambiguous option");
    const formulas = exactArray(matches[0].values, limits.length);
    const values = formulas.map(numberFrom);
    const checks = values.map((v,i) => v === null ? null : operatorChecks[limits[i][0]](v,limits[i][1]));
    const status = checks.includes(false) ? "no" : checks.includes(null) ? "unknown" : "yes";
    const explanation = formulas.map((f,i) => f === null ? task.metrics[i] + "未知" :
      task.metrics[i] + " " + f + " = " + values[i] + "（要求 " + limits[i].join(" ") + "）").join("，");
    return { option, values, status, detail: option + "：" + explanation + "；" + labels[status] };
  });
  const answers = exactArray(draft.answers, task.facts.length).map(numberFrom);
  const takeaway = outcomes.map(row => row.option + labels[row.status]).join("，") + "。";
  const details = outcomes.map(row => row.detail).concat(task.facts.map((f,i) => f + "：" + (answers[i] ?? "资料不足")));
  return { limits, outcomes, answers, takeaway, details };
}
function score(task, result) {
  if (!result) return { correct:false, consistent:false, choiceCorrect:false };
  const key = task.oracle;
  const near = (a,b) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) < 0.0051);
  const choiceCorrect = result.outcomes.every((row,i) => row.status === key.statuses[i]);
  const correct = choiceCorrect && result.answers.every((a,i) => near(a,key.answers[i])) &&
    result.limits.every(([op,n],i) => op === key.limits[i][0] && near(n,key.limits[i][1])) &&
    result.outcomes.every((row,i) => row.values.every((v,j) => near(v,key.values[i][j])));
  const consistent = result.outcomes.every(row => result.takeaway.includes(row.option + labels[row.status]) && row.detail.endsWith("；" + labels[row.status]));
  return { correct, consistent, choiceCorrect };
}
module.exports = { renderComparison, score };
