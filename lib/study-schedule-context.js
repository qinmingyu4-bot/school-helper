"use strict";
const { wallTime } = require("../shared/calendar").scheduleImport;
const { terms } = require("./study-index");

// Don't fetch a private calendar for unrelated general chat.
function asksAboutSchedule(question) {
  return /deadline|\b(?:due|ddl|schedules?|calendar|timetable|reminders?)\b|考试|作业|截止|提醒|日程|课表|日历|待办/i.test(question)
    || /(?:今天|明天|后天|本周|下周|我的|\d+[日号]).{0,8}安排|(?:几点|哪天|几号|什么时候|我的).{0,24}(?:上课|答辩|测验|交卷)|(?:上课|答辩|测验|交卷).{0,24}(?:几点|哪天|几号|什么时候)/.test(question)
    || /\b(?:when|what (?:time|date)|upcoming|next|my)\b.{0,60}\b(?:exams?|quiz(?:zes)?|assignments?|class(?:es)?|lectures?|tutorials?)\b/i.test(question);
}

function describe(item, number, time) {
  const bits = [
    number + ". " + item.title,
    "course=" + (item.course || "unknown"),
    "kind=" + (item.kind || "deadline"),
    item.untimed ? "untimed personal learning goal" : "due=" + time
  ];
  if (item.plannedDate) bits.push("plannedFor=" + item.plannedDate);
  if (item.goalTarget) bits.push("progress=" + item.goalProgress + "/" + item.goalTarget);
  if (item.location) bits.push("location=" + item.location);
  if (item.notes) bits.push("notes=" + item.notes);
  return bits.join(" | ");
}

const normalize = text => String(text || "").normalize("NFKC").trim().toLowerCase();

function rankLater(items, question, offset, explicit) {
  const query = normalize(question).replace(/(\d{1,2})月(\d{1,2})[日号]?/g,
    (_, month, day) => month.padStart(2, "0") + "-" + day.padStart(2, "0"));
  const words = new Set(terms(query));
  const matches = value => {
    const text = normalize(value);
    return text.length >= 2 && query.includes(text);
  };
  const overlap = value => terms(value).filter(word => words.has(word)).length;
  const indices = new Set([...query.matchAll(/(?:第\s*(\d+)\s*[项条个]|(?:item|entry|#)\s*#?(\d+))/g)]
    .map(match => Number(match[1] || match[2])));
  if (/最后一[项条个]|最晚|\blast (?:item|entry|deadline)\b/.test(query)) indices.add(offset + items.length);
  return items.map((item, i) => {
    const number = offset + i + 1;
    const time = wallTime(item.startsAt, item.timeZone);
    const date = time.slice(0, 10);
    const score = (indices.has(number) ? 1000 : 0) + (matches(item.title) ? 300 : 0)
      + (matches(date) || matches(date.slice(5)) || matches(item.plannedDate) ? 200 : 0)
      + (matches(item.course) ? 100 : 0)
      + (explicit ? 5 * overlap(item.title) + 3 * overlap(item.course) + overlap(item.location) + overlap(item.notes) : 0);
    return { number, score, time, item };
  }).sort((a, b) => b.score - a.score || a.number - b.number);
}

function formatScheduleContext(scheduleItems, question = "") {
  if (scheduleItems == null) return "Calendar not requested. Do not infer that the calendar is empty.";
  const rows = scheduleItems.filter(item => Number.isFinite(new Date(item.startsAt).getTime()));
  if (!rows.length) return "No unfinished schedule/deadline items are saved for this student.";

  // Preserve the original upcoming window verbatim. Search across the rest
  // without displacing any existing evidence, splitting a row or adding AI calls.
  const lines = rows.slice(0, 20).map((item, i) => describe(item, i + 1, wallTime(item.startsAt, item.timeZone)));
  if (lines.length === rows.length) return lines.join("\n");
  const extra = [];
  let remaining = 12000;
  const explicit = asksAboutSchedule(question);
  for (const { number, score, time, item } of rankLater(rows.slice(lines.length), question, lines.length, explicit)) {
    if (!explicit && score < 100) break;
    const line = describe(item, number, time);
    if (line.length + 1 > remaining) continue;
    remaining -= line.length + 1;
    extra.push({ number, line });
  }
  for (const { line } of extra.sort((a, b) => a.number - b.number)) lines.push(line);
  if (lines.length < rows.length) {
    lines.push("Partial calendar: " + lines.length + " of " + rows.length +
      " unfinished items shown. Do not claim completeness or infer absence. Ask for a title, course or date if needed.");
  }
  return lines.join("\n");
}

module.exports = { asksAboutSchedule, formatScheduleContext };
