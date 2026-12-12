(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("markdown-it"), require("./math"), require("./study-source-links"), require("./reply-illustrations"), (value) => value);
  else root.StudyBridgeMarkdown = factory(root.markdownit, root.StudyBridgeMath, root.StudyBridgeStudySourceLinks, root.StudyBridgeIllustrations, (value) => root.StudyBridgeI18n?.text(value) || value);
})(typeof globalThis !== "undefined" ? globalThis : this, function (MarkdownIt, math, sourceLinks, illustrations, text) {
  "use strict";

  const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
  math.install(markdown);

  // A colon next to Chinese body text can stop CommonMark from closing **.
  // Recognize plain Chinese labels inline so escapes, code and math retain their own syntax.
  const boldLabel = /\*\*(\p{Script=Han}[\p{L}\p{N} ·、（）()\-]*[:：])([ \t\u3000]*)\*\*(?!\*)/uy;
  markdown.inline.ruler.before("emphasis", "chinese_bold_label", (state, silent) => {
    const start = state.pos;
    if (!state.src.startsWith("**", start) || state.src[start - 1] === "*") return false;
    boldLabel.lastIndex = start;
    const match = boldLabel.exec(state.src);
    if (!match || boldLabel.lastIndex > state.posMax) return false;
    if (!silent) {
      state.push("strong_open", "strong", 1);
      state.push("text", "", 0).content = match[1];
      state.push("strong_close", "strong", -1);
      state.pending += match[2];
    }
    state.pos = start + match[0].length;
    return true;
  });
  // CommonMark may read the second ** as another opener when punctuation
  // touches Chinese body text. Let the native parser pair the delimiters so
  // inline code, math, links and escaped stars inside a label stay intact.
  const chineseLead = /^\*\*(?!\*)[^\n*]*\p{Script=Han}/u;
  markdown.inline.ruler2.before("balance_pairs", "chinese_leading_strong", state => {
    if (!chineseLead.test(state.src)) return;
    const delimiters = state.delimiters;
    const first = delimiters[0];
    if (first?.token !== 0 || first.marker !== 42 || first.length !== 2) return;
    for (let i = 2; i + 1 < delimiters.length; i++) {
      const left = delimiters[i], right = delimiters[i + 1];
      if (left.marker !== 42 || left.length !== 2 || right.marker !== 42 || right.token !== left.token + 1) continue;
      const before = state.tokens[left.token - 1]?.content || "";
      // Stop at the first independent bold span, e.g. "说明里有 **另一项**".
      const paddedClose = i + 2 === delimiters.length && /[^\s][ \t　]+$/u.test(before);
      if (!left.close && !paddedClose && !/[\p{P}][ \t　]*$/u.test(before)) return;
      first.open = delimiters[1].open = true;
      left.close = right.close = true;
      left.open = right.open = false;
      return;
    }
  });

  // In Chinese prose, a sentence-ending mark (and sometimes a stray
  // space) before ** can make Markdown treat the closer as a new opener.
  markdown.inline.ruler2.before("balance_pairs", "chinese_inline_strong", state => {
    const { delimiters, tokens } = state;
    for (let i = 0; i + 3 < delimiters.length; i++) {
      const [open, openPair, close, closePair] = delimiters.slice(i, i + 4);
      if (![open, openPair, close, closePair].every(marker => marker.marker === 42 && marker.length === 2)
          || openPair.token !== open.token + 1 || closePair.token !== close.token + 1
          || !open.open || close.close) continue;
      const body = tokens.slice(openPair.token + 1, close.token);
      const tail = tokens[closePair.token + 1];
      if (!body.some(token => /\p{Script=Han}/u.test(token.content))
          || body.some(token => /break$/.test(token.type))
          || !/[：:。！？；.!?][ \t　]*$/u.test(body.at(-1)?.content || "")
          || !/^\p{Script=Han}/u.test(tail?.content || "")) continue;
      close.close = closePair.close = true;
      close.open = closePair.open = false;
      i += 3;
    }
  });

  markdown.core.ruler.after("inline", "unfinished_list_labels", state => {
    let listDepth = 0;
    for (const block of state.tokens) {
      if (block.type === "list_item_open") listDepth++;
      if (block.type === "list_item_close") listDepth--;
      if (!listDepth || block.type !== "inline" || !chineseLead.test(block.content)) continue;
      // The source can end before a closing marker arrives. Only suppress a
      // leftover opening pair in prose; escaped stars and code use other tokens.
      const first = block.children[0];
      if (first?.type === "text" && first.content.startsWith("**")) first.content = first.content.slice(2);
    }
  });
  markdown.validateLink = (href) => /^(https?:\/\/|mailto:)/i.test(href) || sourceLinks?.accepts(href) === true;
  markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    if (sourceLinks?.accepts(token.attrGet("href"))) token.attrSet("data-study-source", "");
    else { token.attrSet("target", "_blank"); token.attrSet("rel", "noopener noreferrer"); }
    return renderer.renderToken(tokens, index, options);
  };
  markdown.core.ruler.after("text_join", "study_source_disclosures", (state) => {
    const result = [];
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i], inline = state.tokens[i + 1];
      const rows = token.type === "paragraph_open" && inline?.type === "inline" &&
        state.tokens[i + 2]?.type === "paragraph_close" && sourceLinks?.rows(inline.content);
      if (!rows) { result.push(token); continue; }
      const disclosure = new state.Token("study_source_disclosure", "", 0);
      disclosure.meta = rows;
      disclosure.level = token.level;
      result.push(disclosure);
      i += 2;
    }
    state.tokens = result;
  });
  const sentences = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;
  const proseLength = text => text.length + (text.match(/\p{Script=Han}/gu)?.length || 0);

  function splitProse(children, Token) {
    const total = children.reduce((length, token) => length + proseLength(token.content), 0);
    if (total < 164) return null;

    const groups = [[]];
    let consumed = 0, groupLength = 0;
    for (const [index, token] of children.entries()) {
      let start = 0;
      if (token.type === "text" && token.level === 0) {
        const previous = children[index - 1], emphasisText = children[index - 2];
        if (groupLength >= 70 && total - consumed >= 50 && /^\s*\p{L}/u.test(token.content)
            && /^(?:strong|em)_close$/.test(previous?.type || "")
            && /[。！？.!?]\s*$/u.test(emphasisText?.content || "")) {
          groups.push([]);
          groupLength = 0;
        }
        for (const sentence of sentences.segment(token.content)) {
          const cut = sentence.index + sentence.segment.length;
          // Leave sources and other punctuated asides beside their claim.
          if (!/^\p{L}/u.test(token.content.slice(cut))) continue;
          const length = proseLength(token.content.slice(start, cut));
          if (groupLength + length < 70 || total - consumed - length < 50) continue;
          groups.at(-1).push(Object.assign(new Token("text", "", 0), token, {
            content: token.content.slice(start, cut).trimEnd()
          }));
          groups.push([]);
          consumed += length;
          groupLength = 0;
          start = cut;
        }
      }
      const rest = token.content.slice(start);
      groups.at(-1).push(start ? Object.assign(new Token("text", "", 0), token, { content: rest }) : token);
      consumed += proseLength(rest);
      groupLength += proseLength(rest);
    }
    return groups.length > 1 ? groups : null;
  }

  markdown.core.ruler.after("study_source_disclosures", "study_prose_paragraphs", state => {
    if (!sentences || !state.env.illustrated || state.env.practicePaper) return;
    const result = [];
    for (let i = 0; i < state.tokens.length; i++) {
      const open = state.tokens[i], inline = state.tokens[i + 1];
      const groups = open.type === "paragraph_open" && open.level === 0 && inline?.type === "inline"
        && inline.children.every(token => /^(?:text|strong_(?:open|close)|em_(?:open|close)|link_(?:open|close))$/.test(token.type))
        && splitProse(inline.children, state.Token);
      if (!groups) { result.push(open); continue; }
      const close = state.tokens[i + 2];
      for (const children of groups) {
        const part = new state.Token("inline", "", 0);
        part.level = inline.level;
        part.children = children;
        result.push(open, part, close);
      }
      i += 2;
    }
    state.tokens = result;
  });

  markdown.renderer.rules.study_source_disclosure = (tokens, index) => {
    const escape = markdown.utils.escapeHtml;
    const rows = tokens[index].meta.map(({ href, label }) =>
      `<li><a href="${escape(href)}" data-study-source="">${escape(label)}</a></li>`).join("");
    return `<details class="study-source-disclosure"><summary>${escape(text("来源"))}</summary><ul>${rows}</ul></details>\n`;
  };

  const sourceLabel = /^(?:来源|参考来源|Sources?)$/i;
  const sourceStart = /[ \t]*([（(])[ \t]*(?:(?:来源|参考来源|Sources?)[ \t]*[:：]|$)/gi;
  const sourceLinkClass = "study-source-link";

  function markReplySources(children, Token) {
    const citationLinks = new Set();
    for (const [index, token] of children.entries()) {
      if (token.type !== "link_open") continue;
      const href = token.attrGet("href") || "";
      const label = children[index + 1];
      if (sourceLinks?.accepts(href) || /[?&]utm_source=(?:chatgpt\.com|openai)(?:[&#]|$)/i.test(href) ||
          (label?.type === "text" && sourceLabel.test(label.content.trim()) && children[index + 2]?.type === "link_close")) {
        citationLinks.add(token);
        token.attrJoin("class", sourceLinkClass);
      }
    }

    for (let i = 0; i < children.length; i++) {
      const first = children[i];
      if (first.type !== "text") continue;
      sourceStart.lastIndex = 0;
      for (const match of first.content.matchAll(sourceStart)) {
        const { index } = match;
        const opening = match[1], closing = opening === "（" ? "）" : ")";
        if (!/[:：]$/.test(match[0]) && !citationLinks.has(children[i + 1])) continue;

        const clone = (token, content) => Object.assign(new Token("text", "", 0), token, { content });
        // Count only prose parentheses. Markdown already parsed links, code and math,
        // so destination URLs and literal code cannot split the annotation.
        let depth = 1, end;
        for (let j = i; j < children.length && !end; j++) {
          const token = children[j];
          if (token.level < first.level || token.type.endsWith("break")) break;
          if (token.type !== "text" || token.level !== first.level) continue;
          for (let k = j === i ? index + match[0].length : 0; k < token.content.length; k++) {
            const ch = token.content[k];
            if (ch === opening) depth++;
            if (ch === closing && --depth === 0) { end = { j, k: k + 1 }; break; }
          }
        }
        if (!end) continue;

        const last = children[end.j];
        const note = new Token("study_source_annotation", "span", 0);
        note.level = first.level;
        note.children = last === first ? [clone(first, first.content.slice(index, end.k))]
          : [clone(first, first.content.slice(index)), ...children.slice(i + 1, end.j), clone(last, last.content.slice(0, end.k))];
        const replacement = [note];
        if (index) replacement.unshift(clone(first, first.content.slice(0, index)));
        if (end.k < last.content.length) replacement.push(clone(last, last.content.slice(end.k)));
        children.splice(i, end.j - i + 1, ...replacement);
        if (index) i++;
        break;
      }
    }
    return children.some(token => token.type === "study_source_annotation") &&
      children.every(token => token.type === "study_source_annotation" ||
        (token.type === "text" && !token.content.trim()) || token.type.endsWith("break"));
  }

  markdown.core.ruler.after("study_prose_paragraphs", "study_reply_sources", (state) => {
    if (!state.env.illustrated) return;
    for (const [i, token] of state.tokens.entries()) {
      if (token.type === "inline" && markReplySources(token.children, state.Token)) {
        const block = state.tokens[i - 1];
        if (block?.type === "paragraph_open") block.attrJoin("class", "study-source-only");
      }
      if (token.type === "practice_paper_input") {
        for (const choice of token.meta.choices || []) markReplySources(choice.children, state.Token);
      }
    }
  });
  markdown.renderer.rules.study_source_annotation = (tokens, index, options, env, renderer) =>
    `<span class="study-source-annotation">${renderer.renderInline(tokens[index].children, options, env)}</span>`;

  function readChoiceList(tokens, start, end) {
    const choices = [];
    let index = start + 1;
    for (; index < end && tokens[index].type === "list_item_open"; index += 5) {
      const [, paragraph, inline, close, itemClose] = tokens.slice(index, index + 5);
      const key = inline?.content.match(/^([A-F])\.[ \t]+/)?.[1];
      if (paragraph?.type !== "paragraph_open" || inline?.type !== "inline" ||
          close?.type !== "paragraph_close" || itemClose?.type !== "list_item_close" ||
          key !== String.fromCharCode(65 + choices.length)) return null;
      choices.push({ key, children: inline.children });
    }
    return choices.length >= 2 && tokens[index]?.type === "bullet_list_close"
      ? { from: start, to: index + 1, choices }
      : null;
  }

  function paperQuestions(tokens) {
    const questions = [];
    for (let start = 0; start < tokens.length; start++) {
      const heading = tokens[start];
      if (heading.level !== 0 || heading.type !== "heading_open" || heading.tag !== "h3") continue;
      const number = tokens[start + 1]?.content.match(/^([1-9]\d{0,2})\.(?:\s|$)/)?.[1];
      if (!number) continue;
      let end = start + 3;
      while (end < tokens.length && !(tokens[end].level === 0 &&
          ["heading_open", "hr", "study_source_disclosure"].includes(tokens[end].type))) end++;
      let options, space = -1;
      for (let i = start + 3; i < end; i++) {
        if (tokens[i].level !== 0) continue;
        if (!options && tokens[i].type === "bullet_list_open") options = readChoiceList(tokens, i, end);
        if (space === -1 && tokens[i].type === "practice_paper_answer_space") space = i;
      }
      // A heading without a stem cannot be graded.
      if (end > start + 3) questions.push({ number, options, space, end });
      start = end - 1;
    }
    const unique = new Set(questions.map(question => question.number));
    return unique.size === questions.length && unique.size <= 100 ? questions : [];
  }

  markdown.core.ruler.after("text_join", "practice_paper", (state) => {
    if (!state.env?.practicePaper) return;
    const title = state.tokens[0];
    if (title?.type === "heading_open" && title.tag === "h1") title.attrJoin("class", "practice-paper-title");
    const blocks = [];
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i], inline = state.tokens[i + 1];
      if (token.type === "paragraph_open" && token.level === 0 && inline?.type === "inline" &&
          state.tokens[i + 2]?.type === "paragraph_close") {
        const value = inline.content.trim();
        const lines = /^:::answer ([1-8])$/.exec(value);
        if (lines || (value.startsWith(":::") && ":::answer".startsWith(value))) {
          if (lines) {
            const space = new state.Token("practice_paper_answer_space", "", 0);
            space.meta = Number(lines[1]);
            blocks.push(space);
          }
          i += 2;
          continue;
        }
      }
      blocks.push(token);
    }

    if (title?.attrGet("class") === "practice-paper-title") {
      const questions = paperQuestions(blocks);
      state.env.questions = questions.map(({ number, options }) => ({
        number, choices: options?.choices.map(choice => choice.key) || []
      }));
      if (state.env.form) {
        for (const question of [...questions].reverse()) {
          const { number, options, space, end } = question;
          const token = new state.Token("practice_paper_input", "", 0);
          token.meta = { number, choices: options?.choices };
          if (options) blocks.splice(options.from, options.to - options.from, token);
          else if (space !== -1) blocks.splice(space, 1, token);
          else blocks.splice(end, 0, token);
        }
      }
    }
    state.tokens = blocks;
  });
  markdown.renderer.rules.practice_paper_answer_space = (tokens, index) =>
    '<div class="practice-paper-answer-space" aria-hidden="true">' + "<span></span>".repeat(tokens[index].meta) + "</div>\n";

  markdown.renderer.rules.practice_paper_input = (tokens, index, options, env, renderer) => {
    const { number, choices } = tokens[index].meta;
    const escape = markdown.utils.escapeHtml;
    const name = "q" + number;
    const label = escape(text("题目") + " " + number);
    const answer = env.form.answers?.[number] || "";
    if (choices) {
      return '<fieldset class="practice-exam-choices"><legend class="practice-exam-sr">' + label + '</legend>' +
        choices.map(({ key, children }) => '<label class="practice-exam-choice"><input type="radio" name="' + name + '" value="' + key +
          '"' + (answer === key ? ' checked' : '') + (env.form.locked ? ' disabled' : '') +
          '><span>' + renderer.renderInline(children, options, env) + '</span></label>').join("") + '</fieldset>\n';
    }
    return '<textarea class="practice-exam-written" name="' + name + '" aria-label="' + label + '" rows="3" maxlength="2000" placeholder="' +
      escape(text("填写答案")) + '"' + (env.form.locked ? " readonly" : "") + ">" + escape(String(answer)) + "</textarea>\n";
  };

  // Allow public article references only in assistant replies, at most once per topic.
  // Embedded Markdown links already have an anchor; avoid nesting a second one.
  markdown.core.ruler.after("inline", "reply_illustrations", state => {
    if (!state.env?.illustrated || state.env.practicePaper || !illustrations) return;
    const seen = new Set();
    for (const block of state.tokens) {
      let linkDepth = 0;
      for (const token of block.children || []) {
        if (token.type === "link_open") linkDepth++;
        if (token.type === "link_close") linkDepth--;
        if (linkDepth || token.type !== "image" || seen.size >= 3) continue;
        const topic = illustrations.subject(token.attrGet("src"));
        if (!topic) continue;
        const article = illustrations.articleUrl(topic.lang, topic.title);
        if (seen.has(article)) continue;
        seen.add(article);
        token.meta = { article, title: topic.title };
      }
    }
  });
  markdown.renderer.rules.image = (tokens, index) => {
    const token = tokens[index], escape = markdown.utils.escapeHtml;
    if (!token.meta?.article) return escape(token.content);
    return `<sb-reply-image><a href="${escape(token.meta.article)}" target="_blank" rel="noopener noreferrer">${escape(token.content || token.meta.title)}</a></sb-reply-image>`;
  };
  markdown.renderer.rules.table_open = (tokens, index, options, env, renderer) => {
    tokens[index].attrJoin("class", "markdown-table");
    return '<div class="markdown-table-wrap">' + renderer.renderToken(tokens, index, options);
  };
  markdown.renderer.rules.table_close = () => "</table></div>\n";

  const practiceStart = /^\s*:::exam[^\S\r\n]*(?:\r?\n|$)/;
  function replyMarkdown(text, illustrated) {
    const source = String(text || "");
    const marker = illustrated && practiceStart.exec(source);
    if (marker) return { source: source.slice(marker[0].length), env: { illustrated, practicePaper: true } };
    const partialMarker = illustrated && source.trim().startsWith(":::") && ":::exam".startsWith(source.trim());
    return { source: partialMarker ? "" : source, env: { illustrated } };
  }

  function render(text, illustrated = false) {
    const { source, env } = replyMarkdown(text, illustrated);
    return markdown.render(source, env);
  }
  function renderBlocks(text, illustrated = false) {
    const { source, env } = replyMarkdown(text, illustrated);
    const tokens = markdown.parse(source, env);
    const renderer = markdown.renderer, blocks = [];
    let html = "";
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      html += token.type === "inline" ? renderer.renderInline(token.children, markdown.options, env)
        : renderer.rules[token.type] ? renderer.rules[token.type](tokens, i, markdown.options, env, renderer)
          : renderer.renderToken(tokens, i, markdown.options);
      if (token.level === 0 && token.nesting !== 1 && html) { blocks.push(html); html = ""; }
    }
    if (html) blocks.push(html);
    return blocks;
  }
  const rendered = new WeakMap();
  function renderInto(element, text, illustrated = false) {
    const source = String(text || "");
    const previous = rendered.get(element);
    if (previous?.source === source && previous.illustrated === illustrated) return;
    // Parse the complete source so late reference definitions, lists, code fences
    // and formulas retain normal Markdown semantics. Keep unchanged DOM blocks
    // mounted so their layout, text selection and table scroll positions survive.
    // Compare HTML before parsing DOM: completed blocks need neither new nodes
    // nor layout. Full-token rendering also updates earlier reference links.
    const htmlBlocks = renderBlocks(source, illustrated), blocks = [];
    if (!previous) element.replaceChildren();
    for (let i = 0; i < htmlBlocks.length; i++) {
      const html = htmlBlocks[i], old = previous?.blocks[i];
      if (old?.html === html) { blocks.push(old); continue; }
      const template = element.ownerDocument.createElement("template");
      template.innerHTML = html;
      const nodes = Array.from(template.content.childNodes);
      element.insertBefore(template.content, old?.nodes[0] || null);
      old?.nodes.forEach((node) => node.remove());
      blocks.push({ html, nodes });
    }
    previous?.blocks.slice(blocks.length).forEach((block) => block.nodes.forEach((node) => node.remove()));
    rendered.set(element, { source, illustrated, blocks });
  }


  function practiceQuestions(text) {
    const { source, env } = replyMarkdown(text, true);
    if (!env.practicePaper) return [];
    markdown.parse(source, env);
    return env.questions || [];
  }

  function renderPractice(text, form) {
    const { source, env } = replyMarkdown(text, true);
    if (!env.practicePaper) return null;
    env.form = form;
    const tokens = markdown.parse(source, env);
    return env.questions?.length ? markdown.renderer.render(tokens, markdown.options, env) : null;
  }

  return { render, renderBlocks, renderInto, practiceQuestions, renderPractice };
});
