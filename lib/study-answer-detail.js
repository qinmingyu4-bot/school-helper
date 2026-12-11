"use strict";

const detailByEffort = {
  low: "Lead with the answer and keep supporting detail compact.",
  medium: "Explain the key reasons or steps that help the user understand the answer.",
  high: "For substantive questions, develop the important points, explain how they fit together, and bring them back to the user's question. Include a concrete example, implication or alternative interpretation when it adds insight.",
  xhigh: "For complex questions, compare plausible approaches and explain the assumptions, tradeoffs and checks that materially affect the answer.",
  max: "For the hardest questions, verify the proposed solution against the evidence or an independent check when feasible. Discuss consequential edge cases and uncertainties, and present the strongest supported conclusion.",
  auto: "Match detail to the task. Develop open-ended or multi-part questions enough to explain the reasons and how the parts fit together."
};

function studyAnswerDetail(effort) {
  return detailByEffort[effort || "auto"] + " Judge the task in conversation context: a short follow-up can select a topic offered earlier. Simple confirmations can stay brief. Honor explicit length, format and hint requests. Avoid padding, repetition and unsupported details." +
    " In everyday Q&A, open with the direct answer in one sentence. If there are two or more supporting points, put them in a Markdown list, one point per item. Use a blank line between the takeaway and the list. If prose fits better, keep one idea and at most two sentences per paragraph, separated by blank lines. Use **bold** only on short key phrases or labels, with no whitespace inside the markers and punctuation outside them. Use numbered lists for steps and short descriptive headings for longer answers with distinct sections. Apply the same formatting in all languages and keep this structure when giving more detail. A simple answer can be a single sentence. Preserve the requested teaching order for academic explanations, and let the user's format or any mode-specific output requirements take priority." +
    " Keep source links beside the claims they support. If a live lookup matters, attribute it there without appending a separate recap of the lookup." +
    " When an illustration helps identify or explain a public subject, optionally add ![short caption](https://en.wikipedia.org/wiki/Article_title) beside the explanation. Use one exact article per subject, three maximum. Keep the answer self-contained. Omit for text-only requests, private material, uncertain matches or specific figures the article cannot show. Do not search just for illustrations.";
}

module.exports = { studyAnswerDetail };
