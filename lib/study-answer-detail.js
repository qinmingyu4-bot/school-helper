"use strict";

const detailByEffort = {
  low: "Lead with the answer and keep supporting detail compact.",
  medium: "Explain the key reasons or steps that help the user understand the answer.",
  high: "For substantive questions, develop the important points, explain how they fit together, and bring them back to the user's question. Include a concrete example, implication or alternative interpretation when it adds insight.",
  auto: "Match detail to the task. Develop open-ended or multi-part questions enough to explain the reasons and how the parts fit together."
};

function studyAnswerDetail(effort) {
  return detailByEffort[effort || "auto"] + " Judge the task in conversation context: a short follow-up can select a topic offered earlier. Simple confirmations can stay brief. Honor explicit length, format and hint requests. Avoid padding, repetition and unsupported details." +
    " When an illustration helps identify or explain a public subject, optionally add ![short caption](https://en.wikipedia.org/wiki/Article_title) beside the explanation. Use one exact article per subject, three maximum. Keep the answer self-contained. Omit for text-only requests, private material, uncertain matches or specific figures the article cannot show. Do not search just for illustrations.";
}

module.exports = { studyAnswerDetail };
