"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { asksAboutSchedule, formatScheduleContext } = require("../lib/study-schedule-context");
const dates = Array.from({ length: 200 }, (_, i) => ({
  title: i === 199 ? "Polar fieldwork" : "Tutorial " + (i + 1),
  startsAt: new Date(Date.UTC(2099, 0, 1 + i, 14)).toISOString(), timeZone: "America/Toronto",
  course: "MAT" + (i + 100), notes: "notes ".repeat(88) + "proof_" + (i + 1) + "_end",
  location: i === 197 ? "勘探工坊" : "Main hall"
}));

test("a targeted schedule keeps the original upcoming rows and finds a late title, date, location and ordinal", () => {
  const original = formatScheduleContext(dates.slice(0, 20));
  assert.equal(original.split("\n").length, 20);
  const saved = structuredClone(dates);
  for (const [question, n] of [
    ["When is my Polar fieldwork deadline?", 200], ["第198条日程是什么？", 198],
    ["查一下 MAT298 作业", 199], ["7月19号有哪些安排？", 200],
    ["What is on my calendar for 2099-07-18?", 199], ["勘探工坊的日程是哪天？", 198],
    ["What's the last deadline?", 200], ["What is my schedule item #197?", 197]
  ]) {
    assert.ok(asksAboutSchedule(question), question);
    const text = formatScheduleContext(dates, question);
    assert.ok(text.startsWith(original));
    assert.ok(text.includes("proof_" + n + "_end"), question);
    assert.match(text, /Partial calendar: \d+ of 200/);
    const numbers = [...text.matchAll(/^(\d+)\. /gm)].map(m => Number(m[1]));
    assert.deepEqual(numbers, [...new Set(numbers)].sort((a,b) => a - b));
    assert.ok(text.length < original.length + 12200);
    if (n === 200) assert.match(text, /2099-07-19T10:00/);
  }
  assert.deepEqual(dates, saved);
});

test("unrelated general chat does not read a private schedule and partial prompts never imply an empty calendar", () => {
  for (const question of ["Explain a solar eclipse", "Generate a quiz on matrix algebra", "Write an assignment outline"]) {
    assert.equal(asksAboutSchedule(question), false);
  }
  for (const question of ["When is my quiz?", "Show my timetable", "我的课表", "明天有什么安排"]) {
    assert.ok(asksAboutSchedule(question), question);
  }
  assert.match(formatScheduleContext(null), /not requested/);
  assert.match(formatScheduleContext([]), /No unfinished/);
  assert.match(formatScheduleContext(dates, "Explain gravity"), /Partial calendar: 20 of 200/);
  assert.doesNotMatch(formatScheduleContext(dates.slice(0, 21), "show my schedule"), /Partial calendar/);
  assert.ok(formatScheduleContext(dates.slice(0, 21), "show my schedule").includes("proof_21_end"));
});
