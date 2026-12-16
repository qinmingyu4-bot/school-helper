"use strict";
const { figureInputs } = require("./study-figures");

// Only explicit references to an existing visual, not requests to draw a new one.
function refersToVisual(text) {
  return /如图|下图|上图|图中|附图|这张图|这幅图|该图|根据.{0,8}(?:图像|图形)|(?:shown|illustrated|depicted)\s+(?:below|above|in\s+(?:the\s+)?(?:figure|diagram|graph))|(?:from|using|in|refer\s+to|see)\s+(?:the\s+)?(?:attached\s+|following\s+)?(?:figure|diagram|graph|picture|image)\b|\b(?:figure|fig\.)\s*\d+/i.test(String(text || ""));
}

const groundingInstruction = `Start from the student's requested outcome. Use the readable text and confirmed conditions to complete every independent part. For a plan, give concrete stages and an actionable first step. If an unknown detail selects between options, show the relevant branches and ask only when needed. A figure citation in a rubric, example or reference does not by itself make the task depend on that figure. For each step that needs visual evidence, check the supplied originals or the student's transcription. A filename, OCR text or unrelated course figure is not proof that you saw the question's diagram. Never infer missing labels, values, units, geometry or answer choices. When a specific result depends on unreadable information, identify that step and the exact data or crop needed. Give the method or conditional result where possible and continue the remaining work. Teach with a short intuitive explanation or a clearly labelled small example when helpful, followed by reproducible reasoning; stay warm, concise and respect hints-only requests. Do not invent facts to make the answer entertaining.`;

function missingStudyVisuals({ message = "", currentAttachments = [], attachments = [], documents = [], visuals = [], requested }) {
  // Report original file availability. Whether a step depends on a figure
  // depends on the student's task and the readable content of that source.
  const originals = (requested?.documents || documents)
    .filter(doc => doc.hasSourcePdf || doc.figureCount || doc.omittedFigures)
    .map(doc => ({ name: doc.title, documentId: doc.id, kind: doc.hasSourcePdf ? "pdf" : "text",
      figureCount: doc.figureCount, omittedFigures: doc.omittedFigures }));
  const targets = requested ? [...originals, ...requested.attachments] : [...currentAttachments,
    ...[...originals, ...attachments].filter(source => source.name && message.toLowerCase().includes(source.name.toLowerCase()))];
  const missing = targets.filter((source) => ["pdf", "image"].includes(source.kind) && !visuals.some((file) =>
    file.kind === source.kind && (source.documentId ? file.documentId === source.documentId : file.name === source.name) && (!source.dataUrl || file.dataUrl === source.dataUrl)));
  for (const source of targets) {
    if (source.kind === "file" || (!source.documentId && !source.text && !source.dataUrl && !source.figureCount)) {
      missing.push(source);
    }
    if (!source.figureCount && !source.omittedFigures) continue;
    // Two revisions can share their name and slide numbers. Count only the
    // actual figures in the prompt, or the corresponding course document ID.
    const supplied = source.documentId
      ? visuals.filter(file => file.documentId === source.documentId).length
      : figureInputs(source).filter(figure => visuals.some(file =>
        file.name === figure.name && file.dataUrl === figure.dataUrl)).length;
    if (source.omittedFigures || supplied < source.figureCount) missing.push({ name: `${source.name} (some embedded images unavailable)` });
  }
  return [...new Set(missing.map((source) => source.name))];
}

function missingVisualReply(names, english = false) {
  const labels = names.map((name) => String(name).replace(/[\r\n<>`*_\[\]\\]/g, " ")).join(english ? ", " : "、");
  return english
    ? `I don't have the original visual needed for ${labels} in this reply, so I can't reliably determine the answer yet.\n\nPlease upload a clear crop with the question number, full wording, diagram labels and units, or type out those details. For a large file, send just the relevant pages or one question at a time. Once those details are available, we can work through the method and calculation step by step.`
    : `这次还没有拿到「${labels}」所需的原图，关键条件无法核对，因此暂时不能给出可靠答案。\n\n请补充清晰题图，保留题号、完整题干、图中标注和单位；也可以把这些条件打出来。文件较多时，先发相关页面或一道题就好。补齐后，我们再把“为什么这样做”和每一步计算讲清楚。`;
}

module.exports = { refersToVisual, groundingInstruction, missingStudyVisuals, missingVisualReply };
