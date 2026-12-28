"use strict";

// A unit may appear only at the end of a Chinese range (第一至三讲).
// Resolve the suffix before expanding the range; keep lists and units distinct.
function unitNumbers(value, chapter = false) {
  const text = String(value || "").normalize("NFKC").toLowerCase();
  const numbers = new Set();
  const range = /^([-–—~至到]|to|through)$/;
  function add(n, separator, previous) {
    if (previous !== undefined && range.test(separator)) {
      for (let i = Math.min(previous, n) + 1; i < Math.max(previous, n); i++) numbers.add(i);
    }
    numbers.add(n);
  }
  const unit = chapter ? "章" : "讲";
  const start = /第\s*(\d{1,3}|[零一二两三四五六七八九十]{1,3})(?![\d零一二两三四五六七八九十])\s*([讲章]?)/g;
  const next = /\s*([-–—~至到,、和与及&])\s*(?:第\s*)?(\d{1,3}|[零一二两三四五六七八九十]{1,3})(?![\d零一二两三四五六七八九十])\s*([讲章]?)/y;
  let first;
  while ((first = start.exec(text))) {
    let previous, previousUnit;
    const pending = [];
    function consume(separator, raw, suffix) {
      const n = chineseUnitNumber(raw);
      pending.push({ n, separator });
      if (!suffix) return;
      if (suffix === unit) {
        if (previousUnit !== unit) previous = undefined;
        for (const entry of pending) {
          if (entry.n !== undefined) add(entry.n, entry.separator, previous);
          previous = entry.n;
        }
      }
      previousUnit = suffix;
      pending.length = 0;
    }
    consume("", first[1], first[2]);
    next.lastIndex = start.lastIndex;
    let token;
    while ((token = next.exec(text))) {
      // Preserve a bare endpoint in “第1讲到3”, but not a count in “第一讲，3道题”.
      const bareEnd = !token[3] && previousUnit && /^[-–—~至到]$/.test(token[1]) &&
        (next.lastIndex === text.length || /[，。！？,.;!?]/.test(text[next.lastIndex]));
      consume(token[1], token[2], bareEnd ? previousUnit : token[3]);
      start.lastIndex = next.lastIndex;
    }
  }

  const pattern = chapter ? /(?:^|[^a-z])ch(?:apter)?s?[\s._#-]*(\d{1,3})(?!\d)/g
    : /(?:^|[^a-z])lec(?:ture)?s?[\s._#-]*(\d{1,3})(?!\d)/g;
  const continuation = chapter
    ? /\s*([-–—~至到]|to\b|through\b|,(?:\s*and\b)?|、|和|与|&|and\b)\s*(ch(?:apter)?[\s._#-]*|第\s*)?(\d{1,3})(?!\d|\s*讲)(\s*章)?/y
    : /\s*([-–—~至到]|to\b|through\b|,(?:\s*and\b)?|、|和|与|&|and\b)\s*(lec(?:ture)?[\s._#-]*|第\s*)?(\d{1,3})(?!\d|\s*章)(\s*讲)?/y;
  // Only disambiguate bare list items. Explicit units and range endpoints
  // in "Lecture 1 and Lecture 3 questions" or "Lectures 1-3 questions" win.
  const quantity = /\s*(?:(?:[-–—~至到]|to\b)\s*\d+\s*)?(?:道|题|页|分值|(?:practice\s+|multiple[- ]choice\s+)?(?:questions?|problems?|mcqs?|pages?|marks?|points?)\b)/y;
  while ((first = pattern.exec(text))) {
    let previous = Number(first[1]);
    numbers.add(previous);
    continuation.lastIndex = pattern.lastIndex;
    let token;
    while ((token = continuation.exec(text))) {
      quantity.lastIndex = continuation.lastIndex;
      if (!token[2] && !token[4] && !range.test(token[1]) && quantity.test(text)) break;
      const n = Number(token[3]);
      add(n, token[1], previous);
      previous = n;
      pattern.lastIndex = continuation.lastIndex;
    }
  }
  return numbers;
}

function chineseUnitNumber(raw) {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits = "零一二三四五六七八九";
  const value = raw.replace(/两/g, "二");
  if (!value.includes("十")) return Number([...value].map(d => digits.indexOf(d)).join(""));
  const match = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value);
  if (match) return (match[1] ? digits.indexOf(match[1]) : 1) * 10 + digits.indexOf(match[2]);
}

function courseScope(message, mode, documents, attachments) {
  const question = message.normalize("NFKC").toLowerCase();
  const requested = unitNumbers(question);
  const chapters = unitNumbers(question, true);
  const matchedChapters = new Set();
  const matched = new Set();
  const matches = name => {
    if (!name) return false;
    const title = name.normalize("NFKC").toLowerCase();
    let found = false;
    for (const n of unitNumbers(title, true)) {
      if (chapters.has(n)) { matchedChapters.add(n); found = true; }
    }
    for (const n of unitNumbers(title)) {
      if (requested.has(n)) { matched.add(n); found = true; }
    }
    if (found) return true;
    const index = question.indexOf(title);
    return index !== -1 && !(/\d$/.test(title) && /\d/.test(question[index + title.length] || ""));
  };
  const docs = documents.filter(doc => matches(doc.title) || (doc.archiveName && matches(doc.title.split(" › ").at(-1))));
  // A named member takes precedence over an archive mentioned alongside it.
  const members = new Set(docs.map(doc => doc.archiveName).filter(Boolean));
  for (const doc of documents) {
    if (doc.archiveName && !members.has(doc.archiveName) && matches(doc.archiveName)) docs.push(doc);
  }
  const files = attachments.filter(file => matches(file.name));
  const missing = [
    ...[...requested].filter(n => !matched.has(n)).map(n => "Lecture " + n),
    ...[...chapters].filter(n => !matchedChapters.has(n)).map(n => "Chapter " + n)
  ];
  const entire = /全课程|全学期|整门课|全课复习|课程总复习|全部讲义|所有讲义|整学期|全部章节|所有章节|各章|每一章|\b(?:entire|whole|full) course\b|\ball (?:lectures|chapters|units)\b/i.test(question);
  const overview = /考试范围|考纲|考点汇总|期[中末]范围|跨章节|章节之间|模拟出题|模拟卷|模拟试卷|模拟考试|公式表|小抄|复习清单|\b(?:exam (?:scope|coverage)|mock (?:test|exam)|practice (?:paper|exam)|across chapters|cheat\s*sheet|formula sheet)\b/i.test(question);
  const specific = requested.size || chapters.size || docs.length || files.length || /(?:这份|这张|本次上传|刚才上传|仅根据|只根据|只用|指定章节|第.{1,4}章)|\b(?:this (?:file|document)|only (?:the )?attached|chapter \d+)\b/i.test(question);
  const whole = entire || (!specific && (overview || mode === "exam" || mode === "cheatsheet" ||
    (mode === "review" && /课程|复习计划|复习路线|course|review plan/i.test(question))));
  return { docs, files, missing, whole, numbered: requested.size + chapters.size > 0 };
}

const coveragePolicy = "\nFor a course-wide task, inventory the supplied units before answering. Respect narrower requests, exclusions and official exam scope. Distinguish confirmed scope from inferred priorities and flag missing evidence. For a mock exam, distribute questions across in-scope units proportionately, combining concepts when there are fewer questions than units. Respect the exam format and keep :::exam first. In a review connect prerequisites, later applications and exceptions across chapters. For a cheat sheet check formulas, conditions, definitions and units against each chapter. State omissions due to limited material or space. For a single concept focus on the relevant evidence.";

// Keep the sentinel and title first even if the stream splits the marker.
function placeNotice(text, notice, pending = false) {
  if (!notice) return text;
  const first = text.trimStart();
  if (pending && (":::exam".startsWith(first) || /^:::exam[ \t]*\r?$/.test(first))) return "";
  const marker = /^\s*:::exam[ \t]*\r?\n/.exec(text);
  if (!marker) return notice + "\n\n" + text;
  const body = text.slice(marker[0].length);
  if (pending && !body.includes("\n")) return "";
  const title = /^#[ \t]+[^\n]*\n/.exec(body)?.[0] || "";
  return marker[0] + title + "\n" + notice + "\n\n" + body.slice(title.length);
}

module.exports = { courseScope, coveragePolicy, placeNotice };
