const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDictation, prepareSpeech } = require("../public/schedule-voice");
const { transcribeAudio, audioUpload } = require("../lib/schedule-transcription");
const { mediaEstimate } = require("../lib/ai-media-estimates");
const thinking = require("../public/study-thinking");

function setup(transcribe) {
  let key = "student/course/chat", finish, state;
  const field = {
    value: "讲一下", selectionEnd: 3,
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); },
    dispatchEvent(event) { assert.equal(event.type, "input"); }, focus() {}
  };
  const control = createDictation({
    current: () => key, input: () => field, transcribe, update: value => { state = value; },
    recorderFactory({ onAudio }) {
      finish = () => onAudio(new Blob(["sample"]));
      return { supported: true, phase: "idle", start() {} };
    }
  });
  control.toggle();
  return { field, control, finish, state: () => state, leave() { key = "new chat"; control.sync(); } };
}

test("dictation preserves edits and inserts at the current cursor without sending", async () => {
  const pending = Promise.withResolvers();
  const chat = setup(() => pending.promise);
  const done = chat.finish();
  assert.ok(chat.control.active);
  chat.field.value += "的定义";
  pending.resolve("FFT");
  await done;
  assert.equal(chat.field.value, "讲一下FFT的定义");
  assert.equal(chat.control.active, false);
});

test("cancel and conversation changes discard late replies and abort pending uploads", async () => {
  for (const change of [false, true]) {
    let signal;
    const chat = setup(async (_, value) => { signal = value; return "late"; });
    const done = chat.finish();
    if (change) chat.leave(); else chat.control.cancel();
    await done;
    assert.ok(signal.aborted);
    assert.equal(chat.field.value, "讲一下");
    assert.equal(chat.state().retry, false);
  }
});

test("failed requests retain the clip only for explicit retry", async () => {
  let first;
  const chat = setup(async blob => {
    if (!first) { first = blob; throw Error("offline"); }
    assert.equal(first, blob);
    return "MEMS";
  });
  await chat.finish();
  assert.ok(chat.state().retry);
  await chat.control.retry();
  assert.equal(chat.field.value, "讲一下MEMS");
  assert.equal(chat.state().retry, false);
});

test("mono conversion rejects silence, preserves duration and supplies bounded course context", async () => {
  let amplitude = 0;
  class Context {
    async close() {}
    async decodeAudioData() {
      return { numberOfChannels: 2, sampleRate: 24000, length: 48000, getChannelData: () => new Float32Array(48000).fill(amplitude) };
    }
  }
  assert.equal(await prepareSpeech(new Blob(), Context), null);
  amplitude = 0.1;
  const wav = await prepareSpeech(new Blob(), Context);
  const file = audioUpload({ fileData: Buffer.from(await wav.arrayBuffer()).toString("base64") });
  assert.equal(file.type, "audio/wav");
  const result = await transcribeAudio(file, {
    studyVoice: true, courseName: "MAT137\n<>" + "a".repeat(500),
    request: async (_, { body }) => {
      assert.equal(await mediaEstimate("gpt-transcribe", body), 225);
      assert.match(body.get("prompt"), /MAT137/);
      assert.doesNotMatch(body.get("prompt"), /[<>\n]/);
      assert.ok(body.get("prompt").length < 300);
      return Response.json({ text: "  解释 MAT137 的 limit。 " });
    }
  });
  assert.equal(result, "解释 MAT137 的 limit。");
});

test("only the final two levels are gated and existing staff permissions remain", () => {
  assert.deepEqual(Object.values(thinking.levels).filter(x => x.plusOnly).map(x => x.label), ["深度", "极限"]);
  assert.equal(thinking.canUseAdvanced("student", "standard"), false);
  for (const tier of ["plus", "pro"]) assert.ok(thinking.canUseAdvanced("student", tier));
  for (const role of ["co-admin", "admin"]) assert.ok(thinking.canUseAdvanced(role, "standard"));
});
