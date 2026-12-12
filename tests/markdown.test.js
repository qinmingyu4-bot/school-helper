const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const markdown = require("../public/markdown");
const version = require("markdown-it/package.json").version;
const bundle = path.join(__dirname, `../public/vendor/markdown-it-${version}.min.js`);

test("AI replies render headings, paragraphs, lists, quotes and code as semantic blocks", () => {
  const html = markdown.render('先说明。\n\n### 1. 预习安排\n\n- 阅读 **第一章**\n- 记录问题\n\n1. 复习\n2. 自测\n\n> 请保留这句引用。\n\n`English terms`\n\n```js\nconst value = "<tag>";\n```');
  for (const tag of ["h3", "ul", "ol", "blockquote", "pre", "code", "strong"]) assert.ok(html.includes(`<${tag}`), tag);
  assert.ok(!html.includes("###"));
  assert.ok(html.includes("&lt;tag&gt;"));
});

test("Chinese bold labels render beside adjacent text in saved and streaming answers", () => {
  for (const colon of ["：", ":"]) {
    for (const gap of ["", " ", "　"]) {
      const source = `**整体提示${colon}${gap}**感情里可以保持期待。`;
      const expected = `<p><strong>整体提示${colon}</strong>${gap}感情里可以保持期待。</p>\n`;
      assert.equal(markdown.render(source), expected);
      assert.equal(markdown.renderBlocks(source).join(""), expected);
    }
  }
  assert.equal(markdown.render("**整体提示："), "<p>**整体提示：</p>\n");
  assert.equal(markdown.render("`**整体提示：**`"), "<p><code>**整体提示：**</code></p>\n");
  assert.equal(markdown.render("\\*\\*整体提示：\\*\\*"), "<p>**整体提示：**</p>\n");
});

test("Chinese list labels handle punctuation, inline formatting and missing closing markers", () => {
  const source = "- **日常办公/浏览：**尺寸适中。\n- **经常玩 FPS（低灵敏度）**建议观察握姿。\n- **打游戏，尤其是 FPS： **58 g 更轻。\n- **长时间握持：留意舒适度。";
  const html = markdown.render(source);
  assert.doesNotMatch(html, /\*\*/);
  assert.match(html, /<strong>日常办公\/浏览：<\/strong>尺寸/);
  assert.match(html, /<strong>经常玩 FPS（低灵敏度）<\/strong>建议/);
  assert.match(html, /<li>长时间握持：留意舒适度。<\/li>/);
  assert.equal(markdown.renderBlocks(source).join(""), html);
  assert.doesNotMatch(markdown.render("- ** 日常办公 **尺寸适中。"), /\*\*/);
  const example = "- **日常办公/浏览：**尺寸适中。";
  for (let i = 5; i <= example.length; i++) {
    const prefix = example.slice(0, i);
    const partial = markdown.renderBlocks(prefix).join("");
    assert.equal(partial, markdown.render(prefix));
    assert.doesNotMatch(partial, /\*\*/);
  }
  const rich = markdown.render("- **日常用 `x ** y`，参考[说明](https://example.org)：**正文还有**重点**。");
  assert.match(rich, /<strong>日常用 <code>x \*\* y<\/code>/);
  assert.match(rich, /<\/a>：<\/strong>正文还有<strong>重点<\/strong>/);
  assert.match(markdown.render("- \\*\\*日常用法"), /\*\*日常用法/);
  assert.match(markdown.render("- `**日常用法`"), /<code>\*\*日常用法<\/code>/);
  assert.match(markdown.render("- **日常办公/浏览："), /<li>日常办公\/浏览：<\/li>/);
});

test("Study prose reflows long saved answers without losing inline bold or sources", () => {
  const source = "你这个追问是对的： **如果只做卷腹，但总体消耗没有超过摄入，身体不一定会瘦；也不会因为卷腹就专门减掉肚子脂肪。 **卷腹主要锻炼腹肌，不能指定身体从哪里减脂。研究综述也没有发现可靠的局部减脂效果。 ([来源](https://example.org))";
  const html = markdown.render(source, true);
  assert.match(html, /<strong>如果只做卷腹，[^<]+。 <\/strong><\/p>\n<p>卷腹主要锻炼腹肌/);
  assert.match(html, /减脂效果。<span class="study-source-annotation"> \(<a href="https:\/\/example.org"/);
  assert.doesNotMatch(html, /\*\*/);
  assert.equal(markdown.renderBlocks(source, true).join(""), html);
  assert.equal((markdown.render(source).match(/<p>/g) || []).length, 1);
  assert.match(markdown.render("说明里有 **未完成，并且 **另一项**有意义。", true), /\*\*未完成，并且 <strong>另一项<\/strong>/);
  assert.match(markdown.render("说明里有 `**测试。 **正文`。", true), /<code>\*\*测试。 \*\*正文<\/code>/);
});

test("Study marks course and web citations without changing ordinary links or literal code", () => {
  const task = "task_" + "a".repeat(40);
  const reply = [
    "结论（来源：讲义（修订版）.pdf，第 2 页）。",
    "Result (Source: **Week 2 (revised)**, p. 3).",
    "Live result. ([example.org](https://example.org/?utm_source=chatgpt.com))",
    "（来源：讲义.pdf，第 4 页）",
    `（来源：[讲义，第 2 页](/api/courses/demo/study-source/${task}?ref=1)）`,
    "[Download the worksheet](https://example.org/worksheet) and `literal (Source: example)`"
  ].join("\n\n");
  const html = markdown.render(reply, true);
  assert.match(html, /结论<span class="study-source-annotation">（来源：讲义（修订版）\.pdf，第 2 页）<\/span>。/);
  assert.match(html, /Result<span class="study-source-annotation"> \(Source: <strong>Week 2 \(revised\)<\/strong>, p\. 3\)<\/span>\./);
  assert.match(html, /Live result\.<span class="study-source-annotation"> \(<a[^>]+study-source-link/);
  assert.match(html, /<p class="study-source-only"><span class="study-source-annotation">（来源：讲义\.pdf，第 4 页）/);
  assert.match(html, /<details class="study-source-disclosure"><summary>来源<\/summary>.*data-study-source/);
  assert.match(html, /<a href="https:\/\/example.org\/worksheet" target="_blank" rel="noopener noreferrer">Download the worksheet<\/a> and <code>literal \(Source: example\)<\/code>/);
  assert.equal(markdown.renderBlocks(reply, true).join(""), html);
  assert.doesNotMatch(markdown.render(reply), /class="study-source-(?:annotation|only|link)"/);
});

test("Markdown source links and raw URLs render once without corrupting anchor attributes", () => {
  const url = "https://www.bankofchina.com/ca/en/pbservice/PerRMBSrv/202504/t20250429_25338780.html";
  const html = markdown.render(`[bankofchina.com](${url})\n\n${url}`);
  assert.equal((html.match(/<a /g) || []).length, 2);
  assert.equal((html.match(/href=/g) || []).length, 2);
  assert.equal((html.match(/rel="noopener noreferrer"/g) || []).length, 2);
  assert.ok(html.includes('>bankofchina.com</a>'));
  assert.ok(!html.includes('href="<a'));
});

test("reply tables keep local scrolling and respect escaped pipes and inline formatting", () => {
  const html = markdown.render('| Topic | Notes |\n| --- | --- |\n| **Cost** | A \\| B |');
  assert.ok(html.includes('<div class="markdown-table-wrap"><table class="markdown-table">'));
  assert.ok(html.includes("<strong>Cost</strong>"));
  assert.ok(html.includes("<td>A | B</td>"));
  assert.ok(html.includes("</table></div>"));
});

test("AI output cannot execute HTML, unsafe links or tracking images", () => {
  const source = '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1))\n\n[bad](data:text/html,test)\n\n[bad](vbscript:foo)\n\n![safe alt](https://tracking.example.test/pixel.png)\n\n[safe](https://example.test/?x=1&y=2)';
  const html = markdown.render(source);
  assert.ok(!/<(?:script|img|iframe|style)\b/i.test(html));
  assert.ok(!/href="(?:javascript|data|vbscript):/i.test(html));
  assert.ok(html.includes("safe alt"));
  assert.ok(!html.includes("pixel.png"));
  assert.ok(html.includes("?x=1&amp;y=2"));
});

test("incomplete streamed Markdown stays safe until complete syntax arrives", () => {
  const text = '### 说明\n\n**强调**和[资料](https://example.test/a?x=1&y=2)\n\n<script>bad()</script>\n\n```js\nalert("<test>")\n```';
  for (let i = 1; i <= text.length; i++) {
    const html = markdown.render(text.slice(0, i));
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes('href="<a'));
  }
});

test("self-hosted browser bundle matches the pinned package and renderer output", () => {
  assert.deepEqual(fs.readFileSync(bundle), fs.readFileSync(require.resolve("markdown-it/browser")));
  const browser = { atob };
  vm.runInNewContext(fs.readFileSync(bundle, "utf8"), browser);
  const mathVersion = require("katex/package.json").version;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../public/vendor/katex-${mathVersion}/katex.min.js`), "utf8"), browser);
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/math"), "utf8"), browser);
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/study-source-links"), "utf8"), browser);
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/reply-illustrations"), "utf8"), browser);
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/markdown"), "utf8"), browser);
  const source = '### 中文标题\n\n1. English terms\n2. **重点：**继续\n\n> 引用\n\n[来源](https://example.test/a)\n\n\\[P=2+\\int_1^2\\sqrt{1+\\frac{1}{9(x-1)^{4/3}}}\\,dx\\]\n\n旧公式：sqrt(1 + 1/[9(x − 1)^(4/3)])';
  assert.equal(browser.StudyBridgeMarkdown.render(source), markdown.render(source));
  assert.ok(fs.readFileSync(path.join(__dirname, "../public/vendor/markdown-it-LICENSE.txt"), "utf8").includes("Redistribution and use"));
});

test("incremental blocks exactly match full Markdown, including late definitions and incomplete syntax", () => {
  const source = '# 标题\n\n[稍后定义][source]\n\n- **完整推理**\n  - 子步骤 \\(\\sqrt{9}\\)\n\n> 引用\n>\n> 第二段\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst value = "<tag>";\n```\n\n\\[\\int_0^1 x^2 dx=\\frac13\\]\n\n[source]: https://example.test/verified\n\n![private](https://example.test/pixel)\n<script>bad()</script>';
  for (let i = 0; i <= source.length; i++) {
    const partial = source.slice(0, i);
    assert.equal(markdown.renderBlocks(partial).join(""), markdown.render(partial), `prefix ${i}`);
  }
  for (const source of ['---\n\ntext', 'title\n===\n\ntext', '    code\n\ntext', '<div>raw</div>', '- first\n\n- second\n\nend', '[id]: https://example.test\n', '']) {
    assert.equal(markdown.renderBlocks(source).join(""), markdown.render(source));
  }
});

test("practice papers render title, questions, choices and ruled answer space in both rendering paths", () => {
  const source = [
    ":::exam", "# RSM222 — Practice Exam", "Choose one answer for each question.",
    "## Section A — Multiple Choice", "### 1. **[2 marks]**", "Which cost is relevant?",
    "- A. Sunk cost\n- B. Incremental cost", "## Section B — Short Answer",
    "### 2. **[3 marks]**", "Explain your reasoning.", ":::answer 2",
    "### 3.", "Calculate the value of \\(x^2\\)."
  ].join("\n\n");
  const html = markdown.render(source, true);
  assert.match(html, /<h1 class="practice-paper-title">RSM222 — Practice Exam<\/h1>/);
  assert.match(html, /<h3>1\. <strong>\[2 marks\]<\/strong><\/h3>/);
  assert.match(html, /<li>A\. Sunk cost<\/li>\n<li>B\. Incremental cost<\/li>/);
  assert.match(html, /<div class="practice-paper-answer-space" aria-hidden="true"><span><\/span><span><\/span><\/div>/);
  assert.doesNotMatch(html, /:::|<script/);
  for (let i = 0; i <= source.length; i++) {
    assert.equal(markdown.renderBlocks(source.slice(0, i), true).join(""), markdown.render(source.slice(0, i), true), "prefix " + i);
  }
  assert.doesNotMatch(markdown.render(source), /practice-paper-title|practice-paper-answer-space/);
  assert.doesNotMatch(markdown.render("# Ordinary reply\n\n:::answer 3", true), /practice-paper-answer-space/);
  assert.match(markdown.render(":::exam\n# Paper\n\n:::answer 99", true), /:::answer 99/);
  assert.doesNotMatch(markdown.render(":::exam\n# Paper\n\n![Example](https://en.wikipedia.org/wiki/Accounting)", true), /sb-reply-image/);
});

test("interactive paper choices, written fields and saved answers follow question numbers", () => {
  const paper = [
    ":::exam", "# Sample Paper", "## Multiple Choice", "### 1. **[2 marks]**", "Choose one.",
    "- A. **First**\n- B. Second\n- C. Third", "## Written", "### 2.", "Explain both points.",
    "- (a) First point\n- (b) Second point", ":::answer 2", "### 3.", "Show your reasoning.",
    "## Sources", "Course notes"
  ].join("\n\n");
  assert.deepEqual(markdown.practiceQuestions(paper), [
    { number: "1", choices: ["A", "B", "C"] }, { number: "2", choices: [] }, { number: "3", choices: [] }
  ]);
  const html = markdown.renderPractice(paper, { answers: { 1: "B", 2: '<img src=x>' }, locked: false });
  assert.match(html, /name="q1" value="B" checked/);
  assert.match(html, /<span>A\. <strong>First<\/strong><\/span>/);
  assert.match(html, /name="q2"[^>]*>&lt;img src=x&gt;<\/textarea>/);
  assert.match(html, /name="q3"[^>]*><\/textarea>\s*<h2>Sources<\/h2>/);
  assert.doesNotMatch(html, /<img|practice-paper-answer-space/);
  const locked = markdown.renderPractice(paper, { answers: { 1: "B" }, locked: true });
  assert.match(locked, /name="q1" value="B" checked disabled/);
  assert.match(locked, /name="q2"[^>]* readonly/);
  assert.doesNotMatch(markdown.render(paper, true), /<input|<textarea/);
  assert.equal(markdown.renderPractice("Ordinary answer", {}), null);
  assert.deepEqual(markdown.practiceQuestions(paper.replace("### 3.", "### 2.")), []);
});
