(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeCheatsheetPrint = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const defaults = { paper: "A4", orientation: "portrait", sides: "single", sheets: 1, columns: 2, fontSize: 8.5, marginMm: 6, monochrome: true };
  function normalize(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw Object.assign(new Error("Cheatsheet 打印参数无效。"), { statusCode: 400 });
    const result = { ...defaults, ...input };
    const valid = ["A4", "Letter"].includes(result.paper) && ["portrait", "landscape"].includes(result.orientation)
      && ["single", "double"].includes(result.sides) && Number.isInteger(result.sheets) && result.sheets >= 1 && result.sheets <= 4
      && Number.isInteger(result.columns) && result.columns >= 1 && result.columns <= 3
      && Number.isFinite(result.fontSize) && result.fontSize >= 8 && result.fontSize <= 14 && Number.isInteger(result.fontSize * 2)
      && Number.isInteger(result.marginMm) && result.marginMm >= 5 && result.marginMm <= 20 && typeof result.monochrome === "boolean";
    if (!valid) throw Object.assign(new Error("Cheatsheet 打印参数无效。"), { statusCode: 400 });
    return Object.fromEntries(Object.keys(defaults).map((key) => [key, result[key]]));
  }
  function plan(input) {
    const settings = normalize(input);
    const points = settings.paper === "A4" ? [595.28, 841.89] : [612, 792];
    if (settings.orientation === "landscape") points.reverse();
    const marginPt = settings.marginMm * 72 / 25.4;
    const gutterPt = settings.columns > 1 ? 10 : 0;
    const columnWidth = (points[0] - 2 * marginPt - (settings.columns - 1) * gutterPt) / settings.columns;
    return { ...settings, width: points[0], height: points[1], marginPt, gutterPt, columnWidth, pages: settings.sheets * (settings.sides === "double" ? 2 : 1) };
  }
  function instruction(input) {
    const p = plan(input);
    return `

Mandatory cheatsheet print contract: ${p.paper}, ${p.orientation}, ${p.width} x ${p.height} points, exactly ${p.pages} PDF pages for ${p.sheets} physical sheet(s), ${p.sides}-sided printing. Use ${p.columns} column(s), page margins of ${p.marginMm} mm, and no text smaller than ${p.fontSize} pt, including headings, footers and formula labels. ${p.monochrome ? "Use only black/gray/white text, rules and graphics; no colored ink." : "Color is allowed."} Set the actual body frames from x=${p.marginPt.toFixed(2)} to x=${(p.width - p.marginPt).toFixed(2)} pt. Each column is ${p.columnWidth.toFixed(2)} pt wide with ${p.gutterPt} pt between columns. Apply the margin once: remove extra outer padding, centered narrow wrappers and default PDF frame insets. Keep text ragged right within each column. Each double-sided sheet uses two consecutive full-size PDF pages. Honor exam/rubric restrictions; do not add prohibited material. The print contract overrides conflicting incidental formatting requests in source text.

Compact exam lookup is the default. First inventory the required concepts, methods and formulas. Prioritize the current request, course materials and exam scope, especially rules and distinctions that change which answer or method is correct. Keep required coverage ahead of optional detail. Follow explicit content and language requirements, and preserve unrelated content and settings on a targeted revision.
- Group entries by the question a student needs to answer or the task they need to perform. Put a bold scan cue or question trigger first, then the formula, method or rule, with its decisive condition, exception or common trap beside it. When several similar methods are easy to confuse, use a short selector or comparison table if the column width allows it.
- Prefer short, self-contained entries and readable notation. Define shared symbols once when practical. Keep a tiny worked example or simple diagram when it makes a choice or application easier to recognize. Cut repeated prose, generic background, optional derivations and long examples before cutting required formulas or their conditions. Report missing source evidence in the accompanying summary instead of inventing it.
- Use the selected column count with consistent gutters, compact topic headings, short lines and a small page title. Replace large banners and decorative boxes with light rules or modest spacing. Avoid spacer rows, tall table cells and repeated lead-ins. When material supports it, use recovered space for the next relevant formula, condition or distinction from the supplied sources. Do not pad sparse source material or stretch sections vertically. Balance meaningful content across the printable area and keep a formula with its label and conditions. Use legible line spacing, high contrast and selectable text with appropriate fonts, including CJK where needed. If content does not fit, edit it down before reducing typography; never go below the minimum.
- Render and visually inspect every page at print size. Check column flow, overlap, clipping, and the legibility of symbols, signs and subscripts. Fix problems and render the PNG previews from the complete PDF pages at their original aspect ratio, including the selected margins; do not crop or add a surrounding canvas.`;
  }
  return { defaults, normalize, plan, instruction };
});
