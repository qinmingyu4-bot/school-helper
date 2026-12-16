"use strict";

// Match lecture and chapter numbers as units, so Lecture 1 does not select Lecture 10.
function unitNumbers(value, chapter = false) {
  const text = String(value || "").normalize("NFKC").toLowerCase();
  const numbers = new Set();
  const chinese = "零一二三四五六七八九";
  function number(raw) {
    if (/^\d+$/.test(raw)) return Number(raw);
    const [tens, units] = raw.replace(/两/g, "二").split("十");
    return units === undefined ? chinese.indexOf(tens) :
      (tens ? chinese.indexOf(tens) : 1) * 10 + (units ? chinese.indexOf(units) : 0);
  }
  const pattern = chapter
    ? /(?:^|[^a-z])ch(?:apter)?s?[\s._#-]*(\d{1,3})(?!\d)|第\s*([零一二两三四五六七八九十\d]{1,3})\s*章/g
    : /(?:^|[^a-z])lec(?:ture)?s?[\s._#-]*(\d{1,3})(?!\d)|第\s*([零一二两三四五六七八九十\d]{1,3})\s*讲/g;
  const continuation = chapter
    ? /^\s*([-–—~至到]|to\b|,|、|和|与|&|and\b)\s*(?:ch(?:apter)?[\s._#-]*|第\s*)?(\d{1,3})(?!\d)\s*章?/
    : /^\s*([-–—~至到]|to\b|,|、|和|与|&|and\b)\s*(?:lec(?:ture)?[\s._#-]*|第\s*)?(\d{1,3})(?!\d)\s*讲?/;
  for (const match of text.matchAll(pattern)) {
    const first = number(match[1] || match[2]);
    if (first < 0) continue;
    numbers.add(first);
    let tail = text.slice(match.index + match[0].length), previous = first;
    for (;;) {
      const next = continuation.exec(tail);
      if (!next) break;
      const last = Number(next[2]);
      if (/^[-–—~至到]|^to/.test(next[1])) {
        for (let i = previous + 1; i < last; i++) numbers.add(i);
      }
      numbers.add(last);
      previous = last;
      tail = tail.slice(next[0].length);
    }
  }
  return numbers;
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
  const docs = documents.filter(doc => matches(doc.title));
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
