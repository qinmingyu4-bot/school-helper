const workspace = require("./helpers/workspace");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { create } = require("../public/study-composer");
const fs = require("node:fs");
const vm = require("node:vm");
const modes = require("../public/study-modes");
const spaces = require("../public/chat-spaces");

function harness() {
  const events = {}, windowEvents = {};
  const input = { id: "chatInput", value: "未发送的草稿", scrollHeight: 44, style: {} };
  input.closest = (selector) => selector === ".workspace[inert]" && input.inert;
  let focused = false;
  const menu = { open: true, querySelector: () => ({ focus() { focused = true; } }) };
  let expanded = "false";
  const toggle = {
    contains: target => target === toggle,
    getAttribute: () => expanded,
    setAttribute: (_, value) => { expanded = value; },
    getClientRects: () => [true],
    focus: () => { focused = true; }
  };
  const root = {
    querySelector: (selector) => selector === "#chatInput" ? input
      : selector === ".study-actions-toggle" || (selector.startsWith(".study-actions-toggle[") && expanded === "true") ? toggle : null,
    querySelectorAll: () => menu.open ? [menu] : []
  };
  const window = { document: { addEventListener: (event, fn) => { events[event] = fn; }, querySelector: () => null },
    addEventListener: (event, fn) => { windowEvents[event] = fn; },
    getComputedStyle: () => ({ minHeight: "44px", maxHeight: "140px", borderTopWidth: "0px", borderBottomWidth: "0px" }) };
  return { input, menu, toggle, events, windowEvents, focused: () => focused, controller: create({ root, window }) };
}

test("shared composer grows complete lines, caps long text, shrinks after clearing and preserves drafts", () => {
  const h = harness(); h.controller.resize(); assert.equal(h.input.style.height, "44px");
  h.input.scrollHeight = 92; h.events.input({ target: h.input });
  assert.equal(h.input.style.height, "92px"); assert.equal(h.input.style.overflowY, "hidden");
  h.input.scrollHeight = 300; h.windowEvents.resize();
  assert.equal(h.input.style.height, "140px"); assert.equal(h.input.style.overflowY, "auto");
  assert.equal(h.input.value, "未发送的草稿");
  h.input.scrollHeight = 44; h.controller.resize(); assert.equal(h.input.style.height, "44px");
});

test("hidden mobile composers skip resize events until the workspace is visible again", () => {
  const h = harness();
  h.controller.resize();
  h.input.inert = true;
  h.input.scrollHeight = 92;
  h.windowEvents.resize();
  assert.equal(h.input.style.height, "44px");
  h.input.inert = false;
  h.controller.resize();
  assert.equal(h.input.style.height, "92px");
});

test("More remains usable inside, closes after an action/outside click and restores focus on Escape", () => {
  const h = harness();
  h.events.click({ target: { closest: (selector) => selector === ".quick-prompts-more" ? h.menu : null } });
  assert.equal(h.menu.open, true);
  h.events.click({ target: { closest: () => null } }); assert.equal(h.menu.open, false);
  h.menu.open = true; h.events.click({ target: { closest: () => h.menu } }); assert.equal(h.menu.open, false);
  h.menu.open = true; let prevented = false;
  h.events.keydown({ key: "Escape", target: { closest: () => h.menu }, preventDefault() { prevented = true; } });
  assert.equal(h.menu.open, false); assert.equal(h.focused(), true); assert.equal(prevented, true);
});

test("chat actions close on Escape and outside clicks", () => {
  const h = harness();
  h.events.click({ target: h.toggle });
  assert.equal(h.toggle.getAttribute("aria-expanded"), "true");
  let prevented = false;
  h.events.keydown({ key: "Escape", target: {}, preventDefault() { prevented = true; } });
  assert.equal(h.toggle.getAttribute("aria-expanded"), "false");
  assert.equal(h.focused(), true);
  assert.equal(prevented, true);
  h.events.click({ target: h.toggle });
  h.events.click({ target: { closest: () => null } });
  assert.equal(h.toggle.getAttribute("aria-expanded"), "false");
});

test("compact shortcuts retain every mode/general question with Cheatsheet creation confined to Tools", () => {
  const source = workspace.source("study/composer", "study/history", "core/events", "admin/membership");
  const functionSource = source.slice(source.indexOf("  function quickPromptsHtml()"), source.indexOf("  function sendButtonContent("));
  for (const mode of [...Object.keys(modes.modes), "general"]) {
    const context = workspace.context({ ui: require("../public/i18n"), state: { studyMode: mode }, isGeneralChat: () => mode === "general", studyModes: modes, chatSpaces: spaces, esc: (s) => String(s).replaceAll('"', "&quot;") });
    vm.runInContext(functionSource, context);
    const html = context.quickPromptsHtml();
    const prompts = mode === "general" ? spaces.prompts : [...modes.modes[mode].prompts, ...modes.globalPrompts];
    for (const [label, prompt] of prompts) { assert.ok(html.includes(label)); assert.ok(html.includes(prompt.replaceAll('"', "&quot;"))); }
    const direct = html.match(/<div class="quick-prompts-direct">([\s\S]*?)<\/div>/)[1];
    const menu = html.slice(html.indexOf('<div class="quick-prompts-menu">'));
    const count = markup => (markup.match(/data-action="quick-prompt"/g) || []).length;
    assert.equal(count(direct), Math.min(3, prompts.length));
    assert.equal(count(menu), prompts.length);
    for (const [, prompt] of prompts) assert.ok(menu.includes(prompt.replaceAll('"', "&quot;")));
    assert.ok(html.includes('class="quick-prompts-more"'));
    assert.ok(!html.includes('data-action="cheatsheet-pdf"'));
  }
});

test("Enter never submits during dictation, IME composition or task recovery, and still supports upload-only questions", () => {
  const source = workspace.source("study/composer", "study/history", "core/events", "admin/membership");
  const events = {}, target = { id: "chatInput", value: "draft" }, dictation = { active: true };
  const state = { page: "study", user: { id: "student" }, uploadFiles: [] };
  let clicks = 0;
  const context = workspace.context({
    state, dictation, studyTasks: null,
    activeStudyReply: () => null, activeStudyTask: () => null,
    document: { addEventListener: (type, fn) => { events[type] = fn; } },
    root: { querySelector: () => ({ click: () => clicks++ }) }
  });
  vm.runInContext(source.slice(source.indexOf("  function studySendBlocked()"), source.indexOf("  async function confirmStudyStatus(")), context);
  const start = source.indexOf("  const composingChatInputs =");
  vm.runInContext(source.slice(start, source.indexOf('  document.addEventListener("toggle",', start)), context);
  const enter = () => events.keydown({ key: "Enter", target, preventDefault() {} });
  enter();
  dictation.active = false;
  events.compositionstart({ target });
  enter();
  events.compositionend({ target });
  for (const status of ["checking", "retry", "unavailable"]) {
    state.studyStatus = status;
    enter();
  }
  state.studyStatus = "";
  for (const current of ["activeStudyReply", "activeStudyTask"]) {
    context[current] = () => ({ id: "running" });
    enter();
    assert.equal(context.studySendBlocked(), false, "a running task must still be stoppable");
    context[current] = () => null;
  }
  context.studyTasks = { retrying: () => true };
  enter();
  context.studyTasks = null;
  assert.equal(clicks, 0);
  enter();
  assert.equal(clicks, 1);
  target.value = "";
  enter();
  assert.equal(clicks, 1);
  state.uploadFiles.push({ name: "notes.pdf" });
  enter();
  assert.equal(clicks, 2);
});

test("thinking level respects account boundaries, legacy defaults and live membership changes", () => {
  const source = workspace.source("study/composer", "study/history", "core/events", "admin/membership");
  const studyThinking = require("../public/study-thinking");
  const options = Object.keys(studyThinking.levels).map(value => ({ value }));
  assert.deepEqual(options.map(item => item.value), ["low", "medium", "high", "xhigh", "max"]);
  const select = { options };
  const state = { user: { id: "one", role: "student", membershipTier: "plus" } };
  const context = workspace.context({
    studyThinking, state, membershipGeneration: 0, studyThinkingByAccount: new Map(),
    localStorage: { getItem: key => key === "studybridge.studyThinking.one" ? "max" : "auto" },
    $: id => id === "studyThinkingEffort" ? select : null,
    root: { querySelectorAll: () => [] }, appearanceController: { refreshMembership() {} }
  });
  vm.runInContext(source.slice(source.indexOf("  const studyThinkingStorageKey ="), source.indexOf("  function loadStudyMode(")), context);
  context.canUseAdvancedThinking = vm.runInContext("canUseAdvancedThinking", context);
  vm.runInContext(source.slice(source.indexOf("  function applyMembership("), source.indexOf("  function updateAdminMembershipLabels(")), context);
  assert.equal(context.studyThinkingEffort(), "max");
  context.applyMembership("standard");
  assert.equal(select.value, "high");
  assert.deepEqual(options.filter(item => item.disabled).map(item => item.value), ["xhigh", "max"]);
  const synced = [];
  context.StudyBridgeDocsStudy = { syncLevel() { synced.push(context.studyThinkingEffort()); } };
  context.applyMembership("pro");
  assert.equal(select.value, "max");
  assert.ok(options.every(item => !item.disabled));
  context.applyMembership("standard");
  assert.deepEqual(synced, ["max", "high"]);
  state.user.id = "two";
  assert.equal(context.studyThinkingEffort(), "medium");
});
