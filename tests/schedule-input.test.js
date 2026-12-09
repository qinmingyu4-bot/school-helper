const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inputContext, inputMessages, parseInput, ambiguousClock } = require("../lib/schedule-input");
const { audioUpload, transcribeAudio } = require("../lib/schedule-transcription");
const { createRecorder } = require("../public/schedule-voice");
const importer = require("../public/schedule-import");

test("ambiguous birthday clocks retain their source and offer noon/midnight on the stated date", () => {
  for (const clock of ["12点", "十二点", "12:30", "十二点半"]) {
    const source = `11月2号${clock}是我的朋友Liz的生日`;
    const [draft] = parseInput(JSON.stringify({ items: [{ kind: "EVENT", title: "Liz的生日", date: "2026-11-02", evidence: source }] }), "America/Toronto").items;
    assert.equal(draft.startsAt, "");
    assert.equal(draft.date, "2026-11-02");
    assert.equal(draft.timeAmbiguity.text, clock);
    assert.deepEqual(draft.timeAmbiguity.options, clock.includes("30") || clock.includes("半") ? ["12:30", "00:30"] : ["12:00", "00:00"]);
    assert.match(importer.draftIssues(draft)[0].message, /请选择时段/);
    for (const time of draft.timeAmbiguity.options) {
      const chosen = importer.withDatePart(draft, "time", time);
      assert.equal(chosen.startsAt, `2026-11-02T${time}`);
      assert.equal(chosen.warning, "");
      assert.deepEqual(importer.draftIssues(chosen), []);
      assert.match(importer.withDatePart(chosen, "time", "").warning, /请选择/);
    }
  }
});

test("clear dayparts stay intact and ambiguous recovery cannot borrow another plan's clock", () => {
  for (const source of ["中午12点生日", "凌晨12点生日", "下午三点", "12 pm birthday", "13点读书", "23点读书", "三点到四点", "十三点", "22:30", "十二点十五分", "12点一刻"]) assert.equal(ambiguousClock(source), null, source);
  assert.deepEqual(ambiguousClock("三点读书").options, ["03:00", "15:00"]);
  const rows = [{ kind: "EVENT", title: "生日", date: "2026-11-02" }];
  const single = parseInput(JSON.stringify({ items: rows }), "UTC", "11月2号12点生日");
  assert.equal(single.items[0].timeAmbiguity.text, "12点");
  const multiple = parseInput(JSON.stringify({ items: [...rows, { ...rows[0], title: "读书" }] }), "UTC", "11月2号12点生日，晚上八点读书");
  assert.ok(multiple.items.every((item) => !item.timeAmbiguity));
  for (const [source, time] of [["中午12点生日", "12:00"], ["凌晨12点生日", "00:00"]]) {
    const result = parseInput(JSON.stringify({ items: [{ ...rows[0], startsAt: `2026-11-02T${time}`, evidence: source }] }), "UTC");
    assert.equal(result.items[0].startsAt, `2026-11-02T${time}`);
    assert.equal(result.items[0].timeAmbiguity, undefined);
  }
  const guessed = parseInput(JSON.stringify({ items: [{ ...rows[0], startsAt: "2026-11-02T12:00", evidence: "11月2号12点生日" }] }), "UTC");
  assert.equal(guessed.items[0].startsAt, "");
});

test("ordinary-language context distinguishes the real local today from the selected calendar day", () => {
  const context = inputContext({ text: "明天下午三点读书", selectedDate: "2026-12-01", timeZone: "America/Toronto" }, new Date("2026-10-27T01:00Z"));
  assert.equal(context.today, "2026-10-26");
  assert.equal(context.selectedDate, "2026-12-01");
  const prompt = inputMessages(context);
  assert.match(prompt[0].content, /today 2026-10-26/);
  assert.match(prompt[0].content, /selected calendar day 2026-12-01/);
  assert.equal(prompt[1].content, context.text);
  for (const body of [{ text: "" }, { text: "x".repeat(6001) }, { text: "plan", timeZone: "bad/zone" }, { text: "plan", selectedDate: "2026-02-30" }]) assert.throws(() => inputContext(body));
});

test("personal plans and deadlines retain end times, notes and incomplete fields without writes", () => {
  const result = parseInput(JSON.stringify({ items: [
    { kind: "EVENT", title: "Discussion", startsAt: "2026-11-02T15:00", endsAt: "2026-11-02T16:00", notes: "Bring Lecture 3 notes" },
    { kind: "DDL", title: "Assignment", startsAt: "2026-11-03T20:00" },
    { kind: "EVENT", title: "Read", startsAt: "" }
  ] }), "America/Toronto");
  assert.equal(result.items[0].endsAt, "2026-11-02T16:00");
  assert.equal(result.items[0].notes, "Bring Lecture 3 notes");
  assert.equal(result.items[0].timeZone, "America/Toronto");
  assert.equal(result.items[2].startsAt, "");
  assert.equal(importer.duplicateIndex([{ ...result.items[0], course: "Schedule & Deadlines", startsAt: "2026-11-02T20:00:00.000Z" }]).has(result.items[0]), true);
  assert.ok(result.items[2].warning);
  assert.throws(() => parseInput('{"items":[{"kind":"EVENT","weekly":{}}]}', "UTC"));
  assert.throws(() => parseInput(JSON.stringify({ items: Array(31).fill({ kind: "EVENT" }) }), "UTC"));
  assert.throws(() => parseInput("invalid", "UTC"));
  assert.equal(parseInput('{"items":[],"clarification":"请补充重复结束日期"}', "UTC").clarification, "请补充重复结束日期");
});

test("counted weekly plans expand from next week in the account's local date, including across New Year", () => {
  const text = "下周开始 每周3 下午五点都是开会 一共五次";
  const context = inputContext({ text, selectedDate: "2026-12-18", timeZone: "Asia/Shanghai" }, new Date("2026-12-09T04:34Z"));
  assert.match(inputMessages(context)[0].content, /repeatWeekly:true/);
  assert.match(inputMessages(context)[0].content, /first occurrence on 2026-12-16/);
  const result = parseInput(JSON.stringify({
    items: [{ title: "开会", kind: "EVENT", repeatWeekly: true, startsAt: "2026-12-23T17:00", evidence: text }],
    clarification: "请问这每周三的会议持续到哪一天？"
  }), context.timeZone, text, context.today);
  assert.deepEqual(result.items.map(item => item.startsAt), [
    "2026-12-16T17:00", "2026-12-23T17:00", "2026-12-30T17:00", "2027-01-06T17:00", "2027-01-13T17:00"
  ]);
  assert.ok(result.items.every(item => item.title === "开会" && item.timeZone === context.timeZone));
  assert.equal(result.clarification, "");
  assert.throws(() => parseInput(JSON.stringify({
    items: [], clarification: "请问这每周三的会议持续到哪一天？"
  }), context.timeZone, text, context.today), /已指定次数/);
});

test("counted overnight meetings keep local start and end clocks across daylight saving", () => {
  const text = "Starting next week, every Saturday 11 pm to Sunday 1 am for three sessions";
  const result = parseInput(JSON.stringify({ items: [{
    title: "Study group", kind: "EVENT", repeatWeekly: true, evidence: text,
    startsAt: "2027-03-13T23:00", endsAt: "2027-03-14T01:00"
  }] }), "America/Toronto", text, "2027-03-04");
  assert.deepEqual(result.items.map(({ startsAt, endsAt }) => [startsAt, endsAt]), [
    ["2027-03-13T23:00", "2027-03-14T01:00"],
    ["2027-03-20T23:00", "2027-03-21T01:00"],
    ["2027-03-27T23:00", "2027-03-28T01:00"]
  ]);
});

test("weekly counts preserve incomplete clocks and apply only to the plan that states them", () => {
  const first = "下周开始每周三五点开会，共2次";
  const second = "每周五上午九点有小组讨论";
  const result = parseInput(JSON.stringify({
    items: [{ title: "开会", kind: "EVENT", repeatWeekly: true, date: "2026-12-16", evidence: first }],
    clarification: "小组讨论要安排几次或持续到哪一天？"
  }), "Asia/Shanghai", first + "。" + second, "2026-12-09");
  assert.deepEqual(result.items.map(item => item.date), ["2026-12-16", "2026-12-23"]);
  assert.ok(result.items.every(item => !item.startsAt && item.timeAmbiguity.text === "五点"));
  assert.match(result.clarification, /小组讨论/);
  const row = { title: "开会", kind: "EVENT", repeatWeekly: true, startsAt: "2026-12-16T17:00" };
  assert.throws(() => parseInput(JSON.stringify({ items: [row] }), "UTC", "每周3次开会", "2026-12-09"));
  assert.throws(() => parseInput(JSON.stringify({ items: [{ ...row, evidence: second }, { ...row, repeatWeekly: false }] }), "UTC", first + "。" + second, "2026-12-09"));
  const source = "每周三下午五点开会共30次，另有一次考试";
  const overflow = parseInput(JSON.stringify({ items: [
    { ...row, evidence: "每周三下午五点开会共30次" }, { title: "考试", kind: "DDL", startsAt: "2026-12-17T09:00" }
  ] }), "UTC", source, "2026-12-09");
  assert.deepEqual(overflow.items, []);
  assert.match(overflow.clarification, /30 条安排/);
});

const wav = Buffer.from("524946461400000057415645666d742000000000", "hex");
test("voice uploads validate bytes and limits and send a named multipart audio file", async () => {
  const file = audioUpload({ fileData: `data:audio/wav;base64,${wav.toString("base64")}` });
  assert.equal(file.type, "audio/wav");
  assert.throws(() => audioUpload({ fileData: "" }));
  assert.throws(() => audioUpload({ fileData: Buffer.from("not audio").toString("base64") }));
  assert.throws(() => audioUpload({ fileData: "A".repeat(12 * 1024 * 1024) }));
  let calls = 0;
  const text = await transcribeAudio(file, { apiKey: "test-key", request: async (url, options) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(options.body.get("model"), "gpt-transcribe");
    assert.equal(options.body.get("file").name, "schedule-recording.wav");
    assert.deepEqual(Buffer.from(await options.body.get("file").arrayBuffer()), wav);
    return Response.json({ text: "明天下午三点读书。" });
  } });
  assert.equal(text, "明天下午三点读书。"); assert.equal(calls, 1);
  await assert.rejects(transcribeAudio(file, { apiKey: "test", request: async () => Response.json({ text: "" }) }));
  await assert.rejects(transcribeAudio(file, { apiKey: "test", request: async () => Response.json({}, { status: 503 }) }));
});

function recorderHarness(overrides = {}) {
  const states = [], audio = [], instances = [], timers = new Map();
  let stops = 0;
  const stream = { getTracks: () => [{ stop: () => { stops++; } }] };
  class Recorder {
    static isTypeSupported(type) { return type === "audio/mp4"; }
    constructor(_stream, options) { this.mimeType = options.mimeType; this.state = "inactive"; instances.push(this); }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; queueMicrotask(() => { this.ondataavailable({ data: new Blob(["audio"]) }); this.onstop(); }); }
  }
  const controller = createRecorder({ mediaDevices: { getUserMedia: async () => stream }, Recorder, secure: true,
    timers: { setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; }, clearTimeout: (key) => timers.delete(key) },
    onState: (value) => states.push(value), onAudio: (value) => audio.push(value), ...overrides });
  return { controller, states, audio, instances, timers, stream, stops: () => stops };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("recording negotiates Safari-style MP4, stops tracks and emits audio only after stop", async () => {
  const harness = recorderHarness();
  await harness.controller.start();
  assert.equal(harness.controller.phase, "recording");
  assert.equal(harness.instances[0].mimeType, "audio/mp4");
  assert.equal(harness.audio.length, 0);
  harness.controller.stop(); await settle();
  assert.equal(harness.audio.length, 1);
  assert.equal(harness.stops(), 1);
  assert.equal(harness.timers.size, 0);
  assert.equal(harness.controller.phase, "idle");
});

test("cancellation and navigation discard audio and release late microphone permission results", async () => {
  const harness = recorderHarness();
  await harness.controller.start(); harness.controller.cancel(); await settle();
  assert.equal(harness.audio.length, 0); assert.equal(harness.stops(), 1);
  let grant;
  const late = recorderHarness({ mediaDevices: { getUserMedia: () => new Promise((resolve) => { grant = resolve; }) } });
  const pending = late.controller.start(); late.controller.cancel(); grant(late.stream); await pending;
  assert.equal(late.stops(), 1); assert.equal(late.instances.length, 0);
});

test("recording length, size, permission errors and insecure pages have bounded, cleanup-safe outcomes", async () => {
  const timed = recorderHarness(); await timed.controller.start(); timed.timers.get(120000)(); await settle();
  assert.equal(timed.audio.length, 1); assert.equal(timed.stops(), 1);
  const large = recorderHarness(); await large.controller.start(); large.instances[0].ondataavailable({ data: { size: 8 * 1024 * 1024 + 1 } }); await settle();
  assert.equal(large.audio.length, 0); assert.equal(large.stops(), 1);
  const denied = recorderHarness({ mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error(), { name: "NotAllowedError" }); } } });
  await denied.controller.start(); assert.match(denied.states.at(-1).message, /权限/);
  const insecure = recorderHarness({ secure: false }); await insecure.controller.start();
  assert.equal(insecure.controller.supported, false); assert.equal(insecure.instances.length, 0);
  assert.match(insecure.states.at(-1).message, /导入语音/);
});

test("month/day drafts use the next local occurrence and ask only for missing details", () => {
  const text = "1月5号我有一趟飞机从香港飞多伦多";
  const context = inputContext({ text, timeZone: "Asia/Shanghai", selectedDate: "2026-12-04" }, new Date("2026-12-02T12:00Z"));
  const parse = (source, today, row = {}, clarification = "") => parseInput(JSON.stringify({
    items: [{ kind: "EVENT", title: "Flight", ...row }], clarification
  }), context.timeZone, source, today);
  assert.match(inputMessages(context)[0].content, /resolves to 2027-01-05/);
  const flight = parse(text, context.today, { warning: "请确认年份。" }, "请问是哪个年份的1月5日？");
  assert.equal(flight.items[0].date, "2027-01-05");
  assert.deepEqual(importer.draftIssues(flight.items[0]).map(issue => issue.field), ["time"]);
  assert.equal(flight.clarification, "");
  assert.equal(flight.items[0].startsAt, "");
  for (const [source, today, expected] of [
    ["一月五日开会", "2027-01-05", "2027-01-05"], ["Jan 5 flight", "2027-01-06", "2028-01-05"],
    ["二月二十九号出发", "2026-12-02", "2028-02-29"],
    ["十二月三十一日放假", "2026-12-02", "2026-12-31"]
  ]) assert.equal(parse(source, today).items[0].date, expected);
  const overnight = parse(text, context.today, { startsAt: "2026-01-05T21:00", endsAt: "2026-01-06T05:00" }).items[0];
  assert.equal(overnight.startsAt, "2027-01-05T21:00");
  assert.equal(overnight.endsAt, "2027-01-06T05:00");
  for (const phrase of ["2026年1月5号的行程", "去年1月5号的行程", "1月5号和3月1号之间", "2月30号出发"]) {
    assert.equal(parse(phrase, context.today).items[0].date, undefined);
  }
  const multiple = parseInput(JSON.stringify({ items: [
    { kind: "EVENT", title: "A", evidence: "1月5号飞" }, { kind: "EVENT", title: "B", evidence: "2月6号回" }
  ] }), context.timeZone, "1月5号飞，2月6号回", context.today);
  assert.deepEqual(multiple.items.map(i => i.date), ["2027-01-05", "2027-02-06"]);
});
