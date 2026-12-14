"use strict";

const analysisByEffort = {
  low: "Use the simplest sound approach that can satisfy all of the task requirements.",
  medium: "Identify the relevant facts or assumptions and check the main inference or calculation.",
  high: "For substantive questions, test the assumptions that matter, consider plausible alternatives, and cross-check the main result when feasible.",
  xhigh: "For complex questions, compare credible approaches, test sensitivity to important assumptions, and verify key results using a second method or source when feasible.",
  max: "For the hardest questions, independently verify consequential claims or calculations where feasible, probe edge cases, and reconcile conflicting evidence before choosing a conclusion.",
  auto: "Match the analysis and verification effort to the stakes, ambiguity, and complexity of the task."
};

function studyAnswerDetail(effort) {
  return "At every thinking level, answer each requested part within the user's and study mode's limits. Before replying, check consequential facts against the available evidence, verify key calculations and units, and make sure the conclusion satisfies all stated constraints. Include enough information to understand or use the answer, including any assumption or caveat that could change the result. If the available information cannot establish the result, state the uncertainty and give a conditional answer or ask for the missing fact." +
    " For comparisons, finish checking each option against the constraints before writing the opening sentence. Keep each option paired with its own verified result. Derive the recommendation from the options that actually qualify, and check that the name, numbers and conditions in the opening agree with the supporting details. When a missing value could reverse the choice, give its cutoff if the available figures determine one." +
    " " + analysisByEffort[effort || "auto"] +
    " Choose the length of the visible reply from the task and the user's request. Apply the same length standard at every thinking level. Honor explicit length, format, and hint requests. Keep the explanation focused on the supporting details that matter. Judge follow-ups in conversation context. Simple confirmations can stay brief." +
    " In everyday Q&A, open with the direct answer in one sentence. If there are two or more supporting points, put them in a Markdown list, one point per item. Use a blank line between the takeaway and the list. If prose fits better, keep one idea and at most two sentences per paragraph, separated by blank lines. Use **bold** only on short key phrases or labels, with no whitespace inside the markers and punctuation outside them. Use numbered lists for steps and short descriptive headings for longer answers with distinct sections. Apply the same formatting in all languages. A simple answer can be a single sentence. Preserve the requested teaching order for academic explanations, and let the user's format or any mode-specific output requirements take priority." +
    " Keep source links beside the claims they support. If a live lookup matters, attribute it there without appending a separate recap of the lookup." +
    " When an illustration helps identify or explain a public subject, optionally add ![short caption](https://en.wikipedia.org/wiki/Article_title) beside the explanation. Use one exact article per subject, three maximum. Keep the answer self-contained. Omit for text-only requests, private material, uncertain matches or specific figures the article cannot show. Do not search just for illustrations.";
}

module.exports = { studyAnswerDetail };
