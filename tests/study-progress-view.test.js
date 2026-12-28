"use strict";
const workspace = require("./helpers/workspace");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const courseChats = require("../public/course-conversations");
const source = workspace.source("app", "study/directory", "study/workspace", "study/replies");

test("late course replies update the current chat title and history without replacing another workspace", () => {
  const first = courseChats.touch({ id: "one", title: "新对话" }, { role: "user", content: "x < y & z" });
  const second = { id: "two", title: "Notes" };
  const state = {
    page: "study", mode: "student", user: { id: "student" }, activeCourseId: "math", activeConversationId: first.id,
    courses: [{ id: "math", name: "Math" }, { id: "art", name: "Art" }],
    courseConversations: { math: [second, first], art: [{ id: "one", title: "Other course" }] }
  };
  const heading = {}, picker = { dataset: { courseHistory: "math" } }, folders = [];
  const context = workspace.context({
    state, courseChats, ui: require("../public/i18n"), document: { activeElement: null },
    root: { querySelector: selector => selector.includes("h1") ? heading : selector.includes("data-course-history") ? picker : null }
  });
  vm.runInContext(source.slice(source.indexOf("  const esc ="), source.indexOf("  const prepareProfileImage =")), context);
  vm.runInContext(source.slice(source.indexOf("  function courseHistoryPicker("), source.indexOf("  function studyHistoryPending(")), context);
  vm.runInContext(source.slice(source.indexOf("  function studyChatTitle("), source.indexOf("  function studyPage(")), context);
  context.updateCourseFolder = id => folders.push(id);

  context.updateStudyCourseDirectory("math");
  assert.deepEqual(folders, ["math"]);
  assert.equal(heading.title, first.title);
  assert.equal(heading.textContent, first.title);
  assert.match(picker.outerHTML, /value="one" disabled>x &lt; y &amp; z<\/option>/);
  assert.match(picker.outerHTML, /value="two"[^>]*>Notes<\/option>/);

  state.activeConversationId = second.id;
  context.updateStudyCourseDirectory("math");
  assert.equal(heading.textContent, second.title);
  assert.match(picker.outerHTML, /value="two" disabled>Notes<\/option>/);

  heading.textContent = picker.outerHTML = "untouched";
  context.updateStudyCourseDirectory("art");
  assert.equal(heading.textContent, "untouched");
  assert.equal(picker.outerHTML, "untouched");
  state.page = "tools";
  context.updateStudyCourseDirectory("math");
  assert.equal(heading.textContent, "untouched");
  assert.equal(picker.outerHTML, "untouched");
});

test("only changed task content or controls are painted, even without revisions or after hidden polls", async t => {
  const scope = { userId: "student", courseId: "math", conversationId: "default" };
  const question = { id: "q", role: "user" };
  const job = { id: "j", messageId: "q", assistantId: "a", content: "One", status: "running", total: 20, completed: 1 };
  const state = { page: "study", mode: "student", messages: [question] };
  const paints = [], controls = [], send = { dataset: {}, setAttribute() {} };
  const status = { set outerHTML(html) { controls.push(html); } };
  const body = { querySelector: selector => selector === ".study-task-status" ? status : {} };
  const chat = { scrollTop: 42, scrollHeight: 900, clientHeight: 300, querySelector: () => ({ querySelector: () => body }) };
  let view = "menu";
  const context = workspace.context({
    state, CSS: { escape: value => value }, ui: require("../public/i18n"),
    root: { querySelector: selector => selector.includes("chat-area") ? chat : send },
    window: { StudyBridgeMarkdown: { render: text => text, renderInto: (_, text) => paints.push(text) } },
    mobileNavigation: { snapshot: () => ({ active: true, view }) },
    activeStudyTask: () => controller.active(), activeStudyReply: () => null, dictation: { active: false },
    updateStudySummaryButton() {}, sendButtonContent: String, studySendBlocked: () => controller.retrying(),
    deferredStudyTasks: false, deferredStudyReply: null, studyComposer: { resize() {} },
    classmateNotifications: { reconcileToast() {} }
  });
  vm.runInContext(source.slice(source.indexOf("  const studyTaskViews ="), source.indexOf("  function scheduleStudyReply(")), context);
  // load() starts a fresh visit. Drive the actual scheduled GETs for a network interruption.
  let tick, nextRead;
  const runtime = { setTimeout(fn) { tick = fn; return fn; }, clearTimeout() { tick = null; } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/study-tasks"), "utf8"), runtime);
  const controller = context.studyTasks = runtime.StudyBridgeStudyTasks.create({
    getContext: () => scope, onChange: context.updateStudyTasks,
    request: async (_, options) => options?.method === "POST"
      ? { job: { ...job, status: "canceled", content: "Two" } } : nextRead
  });
  t.after(() => controller.clear());
  async function read(next) {
    nextRead = next ? { jobs: [next] } : { error: "offline" };
    assert.equal(typeof tick, "function");
    tick();
    await new Promise(resolve => setImmediate(resolve));
  }
  await controller.load(scope, Promise.resolve({ jobs: [job] }));
  state.messages = controller.mergeMessages(state.messages);
  context.replyBodyHtml(state.messages[1]); // Initial HTML is already present.
  await read({ ...job, completed: 2 });
  assert.deepEqual(controls, []);
  view = "page";
  context.resumeStudyWorkspace();
  assert.match(controls[0], /2\/20/);
  assert.deepEqual(paints, []);
  assert.equal(send.dataset.action, "stop-study-task");
  await read({ ...job, completed: 2, content: "Two" });
  assert.deepEqual(paints, ["Two"]);
  assert.equal(controls.length, 1);
  await read(null);
  assert.match(controls.at(-1), /进度暂时无法更新/);
  await read({ ...job, completed: 2, content: "Two" });
  assert.doesNotMatch(controls.at(-1), /进度暂时无法更新/);
  await controller.action(job.id, "cancel");
  assert.match(controls.at(-2), /disabled/);
  assert.match(controls.at(-1), /任务已停止/);
  assert.equal(send.dataset.action, "send-chat");
  assert.deepEqual(paints, ["Two"]);
  assert.equal(chat.scrollTop, 42);
});
