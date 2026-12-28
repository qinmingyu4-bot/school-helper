const workspaceTest = require("./helpers/workspace");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");
const source = workspaceTest.source("app", "core/sidebar", "account/profile", "core/render", "study/directory", "study/materials", "study/summary", "study/workspace", "schedule/upcoming", "study/composer", "study/history", "study/replies", "study/send", "core/boot", "core/events", "core/scroll", "schedule/drafts", "tools/workspace", "admin/dashboard", "core/text", "schedule/items");
const loaders = workspaceTest.source("study/history", "schedule/calendar") +
  workspaceTest.section("app", "  async function loadPage(", "  const handlers =");

test("Study puts the expandable allowance card between Main chat and My courses", () => {
  const directory = source.slice(source.indexOf("  function studySidebarHtml()"), source.indexOf("  function studyCourseDialog("));
  const studyPage = source.slice(source.indexOf("  function studyPage()"), source.indexOf("  function upcomingBanner("));
  const markup = vm.runInContext(`${directory}\nstudySidebarHtml()`, workspaceTest.context({
    ui: require("../public/i18n"), state: { mode: "student", courses: [], activeCourseId: "course" },
    courseChats: { visibleCourses: (courses) => courses }, chatSpaces: require("../public/chat-spaces"),
    isGeneralChat: () => false, esc: (value) => String(value ?? ""),
    usageView: { disclosureHtml: () => "<details data-usage-disclosure></details>" },
    learningStyleStatus: () => "", prefBox: () => "", learningStyle: { summary: () => "" },
    getLearningStyleEditor: () => ({ saver: { snapshot: () => ({ draft: {} }) } })
  }));
  assert.match(markup, /directory-main-chat[\s\S]*?<\/button>\s*<details data-usage-disclosure><\/details>\s*<div class="directory-section-title"/);
  assert.doesNotMatch(studyPage, /usageView|open-ai-usage|data-usage-summary/);
});

test("hidden mobile Study coalesces incoming reply paints and restores the final text on reopen", () => {
  let view = "menu", queries = 0, composerResizes = 0, removed = false;
  const paints = [];
  const content = {};
  const body = { querySelector: (selector) => selector === ".reply-content" ? content : { remove: () => { removed = true; } } };
  const message = { setAttribute() {}, querySelector: () => body };
  const chat = { scrollHeight: 200, scrollTop: 0, clientHeight: 100 };
  const send = { dataset: { action: "send-chat" }, setAttribute() {} };
  const context = workspaceTest.context({
    deferredStudyReply: null, deferredStudyTasks: false, studyTasks: null, dictation: { active: true },
    state: { page: "study", mode: "student", busy: false },
    mobileNavigation: { snapshot: () => ({ active: true, view, panel: false }) },
    classmateNotifications: { reconcileToast() {} }, studyComposer: { resize: () => composerResizes++ },
    studyReplyKey: () => "alice/chat", activeStudyReply: () => null, updateStudySummaryButton() {},
    ui: require("../public/i18n"), window: { StudyBridgeMarkdown: { renderInto: (_node, text) => paints.push(text) } },
    root: { querySelector(selector) { queries++; return selector === ".study-workspace .chat-area" ? chat
      : selector === ".compose-row .send" ? send : selector.endsWith(" > div") ? null : message; } }
  });
  vm.runInContext(source.slice(source.indexOf("  function studySendBlocked()"),source.indexOf("  async function confirmStudyStatus(")),context);
  vm.runInContext(source.slice(source.indexOf("  function studyWorkspaceVisible()"), source.indexOf("  function mergeStudyReply(")), context);
  const reply = { key: "alice/chat", user: { clientReplyId: "q" }, assistant: { content: "First", pending: true, clientReplyId: "a" } };
  context.scheduleStudyReply(reply);
  reply.assistant.content += " and final";
  reply.assistant.pending = false;
  context.updateStudyReply(reply);
  assert.equal(queries, 0);
  assert.deepEqual(paints, []);
  view = "page";
  context.resumeStudyWorkspace();
  assert.deepEqual(paints, ["First and final"]);
  assert.equal(send.disabled, true, "Completing an AI reply must not enable send during dictation");
  assert.equal(removed, true);
  assert.equal(composerResizes, 1);
  assert.equal(context.deferredStudyReply, null);
});

function harness(defer = []) {
  const requests = [], notices = [], renders = [];
  const storage = new Map(), drafts = new Map();
  const state = { user: { id: "alice", name: "Alice" }, mode: "student", page: "profile", tool: "docs",
    courses: [{ id: "kept", name: "Saved course" }], activeCourseId: "general", activeConversationId: "default",
    conversationCourseId: "general", courseConversations: {}, expandedCourses: {}, courseConversationErrors: {}, scheduleItems: [],
    communityChannel: "all", communityChoices: {}, activeClassmateId: "", classmateChatOpen: false };
  let formDraft = "";
  const context = workspaceTest.context({ ui: require("../public/i18n"), scheduleReads: require("../public/schedule-reads"), scheduleImport: require("../public/schedule-import"),
    AbortController, window: { setTimeout, clearTimeout },
    state, URLSearchParams, root: { querySelector: () => null }, studyTasks: null, esc: (value) => String(value ?? ""),
    studyDrafts: drafts, studyReplyKey: (user = state.user.id, course = state.activeCourseId, conversation = state.activeConversationId) => JSON.stringify([user, course, conversation]),
    $: () => ({ value: formDraft, dataset:{draftKey:context.studyReplyKey()} }), mobileNavigation: { closeStudyPanel() {} },
    setPage(page) {
      if (page === "tools" && state.tool === "email") { page = "email"; state.tool = "docs"; }
      state.page = state.mode === "admin" ? "admin" : ["study", "schedule", "tools", "email", "profile", "community", "classmates", "grades", "menu"].includes(page) ? page : "study";
    },
    render() { renders.push(state.page); formDraft = ""; },
    updateStudyMaterials() {}, updateStudySchedule() {},
    updateCourseFolder(id) { renders.push(`folder:${id}:${state.expandedCourses[id]}`); },
    setToast: (message) => notices.push(message), syncClassmatesLive: () => {},
    communityQuery: () => "channel=all", communityValue: () => "",
    officeTools: { supports: () => true }, creativeTools: { load: async () => {} }, creativeContext: () => ({}),
    mailboxView: { load: async () => { requests.push({ path: "/api/mailbox" }); } },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }, isGeneralChat: () => state.activeCourseId === "general",
    chatSpaces: { general: { id: "general" } }, courseChats: require("../public/course-conversations"),
    loadStudyMode: () => {}, activeStudyReply: () => null, mergeStudyReply: (messages) => messages,
    api(path) {
      const request = { path };
      requests.push(request);
      if (defer.includes(path)) return new Promise((resolve, reject) => Object.assign(request, { resolve, reject }));
      return Promise.resolve({ courses: [], documents: [], messages: [], items: [], conversations: [{ id: "default" }], classmates: [] });
    }
  });
  const roles = source.slice(source.indexOf("  const isAdmin ="), source.indexOf("  const profile ="));
  vm.runInContext(source.slice(source.indexOf("  async function apiWithTimeout("),source.indexOf("  async function confirmWorkspaceSession(")),context);
  vm.runInContext(`var pageLoadGeneration = 0, classmatesGeneration = 0;\n${roles}${loaders}`, context);
  context.courseFolderLoads = vm.runInContext("courseFolderLoads", context);
  vm.runInContext(source.slice(source.indexOf("  function courseFolderHtml("), source.indexOf("  // Patch only the folder:")), context);
  return { state, context, requests, notices, renders, storage, drafts, type: (text) => { formDraft = text; }, draft: () => formDraft };
}

test("feature switches keep desktop sidebar scroll, scoped to the account and mode", () => {
  const sidebarHtml = source.slice(source.indexOf("  function sidebarHtml("), source.indexOf("  // Keep the main icons"));
  const avatarHtml = source.slice(source.indexOf("  function profileAvatarHtml("), source.indexOf("  function profilePage("));
  const capture = source.slice(source.indexOf("    const previousAdminWorkspace ="), source.indexOf("    const previousSchedule ="));
  const restore = source.slice(source.indexOf('    const sidebar = root.querySelector(".sidebar");', source.indexOf("  function render()")), source.indexOf('    const chat = root.querySelector(".study-workspace .chat-area");', source.indexOf("  function render()")));
  const state = { user: { id: "alice", name: "Alice" }, mode: "student", page: "grades" };
  let sidebar, workspace = { scrollTop: 0 }, mobile = false;
  const context = workspaceTest.context({
    state, ui: require("../public/i18n"), esc: (value) => String(value ?? ""),
    dictation: { sync() {} },
    dailyChecklist: require("../public/daily-checklist"), profile: () => ({}), profileSbId: () => "alice", brandMarkHtml: () => "", initials: () => "A",
    navButton: () => "", canAccessAdminConsole: () => false, isAdmin: () => false,
    usageView: { disclosureHtml: () => "" },
    window: { scrollX: 0, scrollY: 0, scrollTo() {} },
    mobileNavigation: { snapshot: () => ({ active: mobile }) },
    root: { querySelector: (selector) => selector === ".sidebar" ? sidebar : selector === ".workspace" ? workspace : null },
    mount(nextSidebar) {
      const tag = nextSidebar.match(/<aside[^>]*>/)[0];
      sidebar = { scrollTop: 0, scrollHeight: 720, clientHeight: 480, dataset: {
        sidebarContext: tag.match(/data-sidebar-context="([^"]*)"/)?.[1],
        sidebarPage: tag.match(/data-sidebar-page="([^"]*)"/)?.[1],
      } };
      workspace = { scrollTop: 0 };
    }
  });
  context.window.StudyBridgeI18n = context.ui;
  vm.runInContext(fs.readFileSync(require.resolve("../public/storage-quota.js"), "utf8"), context);
  context.storageView = context.window.StudyBridgeStorage.create({ getUser: () => state.user });
  vm.runInContext(`${sidebarHtml}${avatarHtml}
    function renderSidebar() {
      ${capture}
      mount(sidebarHtml());
      ${restore}
    }
  `, context);
  assert.match(context.sidebarHtml(), /data-action="open-storage"/);
  context.mount(context.sidebarHtml());
  sidebar.scrollTop = 205;
  for (const page of ["schedule", "schedule", "tools"]) {
    state.page = page;
    context.renderSidebar();
    assert.equal(sidebar.scrollTop, 205);
  }

  state.user = { id: "bob", name: "Bob" };
  context.renderSidebar();
  assert.equal(sidebar.scrollTop, 0);
  sidebar.scrollTop = 150;
  state.mode = "admin";
  state.page = "admin";
  assert.doesNotMatch(context.sidebarHtml(), /data-action="open-storage"/);
  context.renderSidebar();
  assert.equal(sidebar.scrollTop, 0);

  mobile = true;
  state.mode = "student";
  state.page = "schedule";
  context.renderSidebar();
  sidebar.scrollTop = 205;
  workspace.scrollTop = 180;
  context.renderSidebar();
  assert.equal(sidebar.scrollTop, 205);
  assert.equal(workspace.scrollTop, 180);
  state.page = "tools";
  context.renderSidebar();
  assert.equal(sidebar.scrollTop, 0);
  assert.equal(workspace.scrollTop, 0);
});

test("a chat summary opens its saved Docs file once and leaves later navigation alone", async () => {
  const summaryRoute = "/api/courses/general/chat-summary";
  const logic = source.slice(source.indexOf("  function canSummarizeStudyChat()"), source.indexOf("  function studyPage()"));
  for (const navigateAway of [false, true]) {
    const h = harness([summaryRoute]);
    const button = { setAttribute() {} }, invalidated = [];
    Object.assign(h.context, {
      activeStudyTask: () => null, studyHistoryPending: () => false, studySummaries: new Set(),
      root: { querySelector: () => button }, crypto: require("node:crypto"),
    });
    h.context.officeTools.invalidate = (id) => invalidated.push(id);
    h.state.page = "study";
    h.state.messages = [{ id: "saved-turn", content: "A saved study message." }];
    vm.runInContext(logic, h.context);
    h.state.studyStatus="retry";
    assert.equal(h.context.canSummarizeStudyChat(),false);
    h.state.studyStatus="";
    const pending = h.context.summarizeStudyChat();
    await h.context.summarizeStudyChat();
    assert.equal(h.requests.length, 1);
    assert.equal(button.disabled, true);
    if (navigateAway) await h.context.loadPage("profile");
    h.requests[0].resolve({ project: { id: "office_summary", name: "Saved summary" } });
    await pending;
    assert.deepEqual(invalidated, ["alice"]);
    assert.equal(h.state.page, navigateAway ? "profile" : "tools");
    if (!navigateAway) {
      assert.equal(h.state.tool, "docs");
      assert.equal(h.state.toolView, "edit");
      assert.equal(h.state.officeEntry.id, "office_summary");
      assert.equal(h.requests.length, 1, "Opening the saved project does not reload Study courses");
    }
  }
});

test("late study responses cannot overwrite courses or redraw a newly edited profile", async () => {
  const h = harness(["/api/courses"]);
  const old = h.context.loadPage("study");
  await h.context.loadPage("profile");
  h.type("Unsaved profile name");
  const renders = h.renders.length;
  h.requests[0].resolve({ courses: [{ id: "stale", name: "Old response" }] });
  await old;
  assert.equal(h.draft(), "Unsaved profile name");
  assert.equal(h.renders.length, renders);
  assert.equal(h.state.courses[0].id, "kept");
  assert.equal(h.requests.length, 1, "obsolete loads must stop before issuing more requests");
});

test("a late course directory does not redraw an Office file card or opening editor", async () => {
  const h = harness(["/api/courses"]);
  h.state.tool = "slides";
  const pending = h.context.loadPage("tools");
  h.state.toolView = "edit";
  h.state.officeEntry = { id: "slides-first", key: "open" };
  h.requests[0].resolve({ courses: [{ id: "refreshed" }] });
  await pending;
  assert.deepEqual(h.renders, ["tools"]);
  assert.equal(h.state.officeEntry.id, "slides-first");
  assert.equal(h.state.courses[0].id, "refreshed");
  assert.equal(h.state.busy, false);
});

test("late tools and admin results cannot change the current page or its loading state", async () => {
  for (const [page, role, path] of [
    ["tools", "student", "/api/courses"],
    ["admin", "admin", "/api/admin/overview"],
    ["admin", "co-admin", "/api/admin/team?days=7"]
  ]) {
    const h = harness([path, "/api/schedule/items"]);
    h.state.user.role = role;
    let queueChecks = 0;
    h.context.teamWorkspace = { get: () => h.context.api("/api/admin/team?days=7") };
    h.context.refreshReleaseQueue = () => { queueChecks++; };
    if (page === "admin") h.state.mode = "admin";
    if (role === "admin") h.state.adminSection = "users";
    const old = h.context.loadPage(page);
    assert.equal(queueChecks, 0, "release access must be verified first");
    h.state.mode = "student";
    const current = h.context.loadPage("schedule");
    const renders = h.renders.length;
    assert.equal(h.requests[0].path, path);
    h.requests[0].resolve({ courses: [{ id: "stale" }], users: [{ id: "stale" }] });
    await old;
    assert.equal(h.state.busy, true, "old completion must not dismiss the new page's loading indicator");
    assert.equal(h.renders.length, renders);
    assert.equal(h.state.courses[0].id, "kept");
    assert.equal(h.state.admin, undefined);
    h.requests.find((request) => request.path === "/api/schedule/items").resolve({ courses: [{ id: "current" }], items: [] });
    await current;
    assert.equal(h.state.busy, false);
  }
});

test("obsolete failures and account changes cannot redraw pages or publish stale data", async () => {
  const h = harness(["/api/courses"]);
  const old = h.context.loadPage("study");
  await h.context.loadPage("profile");
  h.type("Keep this draft");
  h.requests[0].reject(new Error("Old request failed"));
  await old;
  assert.deepEqual(h.notices, []);
  assert.equal(h.draft(), "Keep this draft");

  const next = h.context.loadPage("study");
  h.state.user = { id: "bob" };
  h.requests[1].resolve({ courses: [{ id: "alice-private-course" }] });
  await next;
  assert.equal(h.state.courses[0].id, "kept");
});

test("out-of-order calendar loads retain the latest response", async () => {
  const h = harness(["/api/schedule/items"]);
  const old = h.context.loadPage("schedule");
  const current = h.context.loadPage("schedule");
  h.requests[1].resolve({ courses: [{ id: "current" }], items: [{ id: "new-event" }] });
  await current;
  h.requests[0].resolve({ courses: [{ id: "stale" }], items: [{ id: "stale-event" }] });
  await old;
  assert.equal(h.state.courses[0].id, "current");
  assert.equal(h.state.scheduleItems[0].id, "new-event");
});

test("normalized saved routes load the page that is actually shown", async () => {
  const h = harness();
  await h.context.loadPage("removed-old-route");
  assert.equal(h.state.page, "study");
  assert.ok(h.requests.some((request) => request.path === "/api/courses"));
  const email = harness();
  await email.context.loadPage("email");
  assert.equal(email.state.page, "email");
  assert.equal(email.requests[0].path, "/api/mailbox");
  const legacy = harness(); legacy.state.tool = "email";
  await legacy.context.loadPage("tools");
  assert.equal(legacy.state.page, "email");
  assert.equal(legacy.state.tool, "docs");
});

test("entering Study opens main chat and keeps the remembered course conversation", async () => {
  const h = harness();
  Object.assign(h.state, { activeCourseId: "kept", activeConversationId: "saved", uploadFiles: [], docs: [], messages: [] });
  h.storage.set("studybridge.chatSpace.alice", "kept");
  h.storage.set("studybridge.conversation.alice.kept", "saved");
  const api = h.context.api;
  h.context.api = path => path === "/api/courses" ? Promise.resolve({ courses: [{ id: "kept" }] })
    : path.endsWith("/conversations") ? Promise.resolve({ conversations: [{ id: "saved" }] }) : api(path);
  await h.context.loadPage("study");
  assert.equal(h.state.activeCourseId, "general");
  assert.ok(h.requests.some(r => r.path === "/api/courses/general/messages?conversationId=default"));
  assert.ok(!h.requests.some(r => r.path.includes("/kept/")));
  await h.context.selectCourse("kept");
  assert.equal(h.state.activeConversationId, "saved");
});

test("late conversation and document loads cannot repopulate abandoned study state", async () => {
  const h = harness(["/api/courses/kept/conversations"]);
  h.state.page = "study";
  h.state.activeCourseId = h.state.conversationCourseId = "kept";
  h.context.api = (path) => {
    if (path === "/api/courses") return Promise.resolve({ courses: [{ id: "kept" }] });
    const request = { path };
    h.requests.push(request);
    return new Promise((resolve, reject) => Object.assign(request, { resolve, reject }));
  };
  const old = h.context.loadPage("study");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(h.requests.some(request => request.path === "/api/courses/kept/conversations"));
  await h.context.loadPage("profile");
  h.requests.find(request => request.path.endsWith("/conversations")).resolve({ conversations: [] });
  await old;
  assert.equal(h.requests.length, 2, "an abandoned page must not create an unnecessary conversation beyond its speculative reads");
  assert.equal(h.state.courseConversations.kept, undefined);

  const docs = harness(["/api/courses/kept/documents?summary=1", "/api/courses/kept/messages?conversationId=default"]);
  docs.state.page = "study";
  docs.state.activeCourseId = docs.state.conversationCourseId = "kept";
  const api = docs.context.api;
  docs.context.api = (path) => path === "/api/courses" ? Promise.resolve({ courses: [{ id: "kept" }] }) : api(path);
  const loading = docs.context.loadPage("study");
  await new Promise((resolve) => setImmediate(resolve));
  await docs.context.loadPage("profile");
  docs.type("Keep profile input");
  docs.requests.find((request) => request.path.endsWith("/documents?summary=1")).resolve({ documents: [{ id: "stale-doc" }] });
  docs.requests.find((request) => request.path.includes("/messages?")).resolve({ messages: [{ id: "stale-message" }] });
  await loading;
  assert.equal(docs.state.docs.length, 0);
  assert.equal(docs.state.messages.length, 0);
  assert.equal(docs.draft(), "Keep profile input");
});


test("course arrows reopen immediately and remain usable when the list request fails", async () => {
  const h = harness(["/api/courses/kept/conversations"]);
  h.state.page = "study"; h.state.expandedCourses.kept = true;
  h.state.courseConversations.kept = [{id:"saved",title:"Keep this chat"}];
  h.type("Keep my unsent question");
  await h.context.toggleCourseFolder("kept");
  assert.equal(h.state.expandedCourses.kept,false);
  const opening = h.context.toggleCourseFolder("kept");
  assert.equal(h.state.expandedCourses.kept,true,"opening must not wait for the server");
  h.requests[0].reject(new Error("Offline"));await opening;
  assert.equal(h.state.expandedCourses.kept,true);
  assert.equal(h.state.courseConversationErrors.kept,true);
  assert.equal(h.state.courseConversations.kept[0].id,"saved");
  assert.equal(h.draft(),"Keep my unsent question");
  const retry=h.context.toggleCourseFolder("kept",true);
  h.requests[1].resolve({conversations:[{id:"fresh"}]});await retry;
  assert.equal(h.state.courseConversationErrors.kept,undefined);
  assert.equal(h.state.courseConversations.kept[0].id,"fresh");
});

test("rapid course toggles follow the last click and reject stale list responses", async () => {
  const h=harness(["/api/courses/kept/conversations"]);h.state.page="study";
  const first=h.context.toggleCourseFolder("kept");
  await h.context.toggleCourseFolder("kept");
  const last=h.context.toggleCourseFolder("kept");
  h.requests[1].resolve({conversations:[{id:"latest"}]});await last;
  h.requests[0].resolve({conversations:[{id:"old"}]});await first;
  assert.equal(h.state.expandedCourses.kept,true);
  assert.equal(h.state.courseConversations.kept[0].id,"latest");
  await h.context.toggleCourseFolder("kept");
  const pending=h.context.toggleCourseFolder("kept");
  await h.context.toggleCourseFolder("kept");
  h.requests[2].resolve({conversations:[{id:"closed"}]});await pending;
  assert.equal(h.state.expandedCourses.kept,false);
  assert.equal(h.state.courseConversations.kept[0].id,"latest");
});

test("late course folder loads cannot update another page, account or deleted course", async () => {
  for(const change of [h=>{h.state.user={id:"bob"};},h=>{h.state.page="profile";},h=>{h.state.courses=[];}]) {
    const h=harness(["/api/courses/kept/conversations"]);h.state.page="study";
    const pending=h.context.toggleCourseFolder("kept");change(h);
    const renders=h.renders.length;
    h.requests[0].resolve({conversations:[{id:"private"}]});await pending;
    assert.equal(h.state.courseConversations.kept,undefined);
    assert.equal(h.renders.length,renders);
  }
});

test("feature loading failures preserve the signed-in user and current workspace", async () => {
  for (const [page, path] of [["tools", "/api/courses"], ["study", "/api/courses"], ["schedule", "/api/schedule/items"]]) {
    for (const status of [401, 429, 503]) {
      const h = harness([path]);
      const loading = h.context.loadPage(page);
      h.requests.find((request) => request.path === path).reject(Object.assign(new Error("Request failed"), { status }));
      await loading;
      assert.equal(h.state.user.id, "alice");
      assert.equal(h.state.page, page);
      assert.equal(h.state.busy, false);
      assert.ok(h.notices.includes("Request failed"));
    }
  }
});

test("course heading and current conversation preserve history and drafts even when requests would fail", async () => {
  const h = harness(["/api/courses"]);
  Object.assign(h.state, { page: "study", activeCourseId: "kept", conversationCourseId: "kept",
    activeConversationId: "default", messages: [{ id: "history", content: "Saved question" }], docs: [], uploadFiles: [] });
  h.state.expandedCourses.kept = true;
  h.storage.set("studybridge.conversation.alice.kept", "stale-other-chat");
  h.type("Unsent question");
  const history = h.state.messages;
  await h.context.selectCourse("kept");
  await h.context.selectConversation("kept", "default");
  assert.equal(h.state.activeConversationId, "default");
  assert.equal(h.state.messages, history);
  assert.equal(h.draft(), "Unsent question");
  assert.equal(h.requests.length, 0);
  assert.equal(h.renders.length, 0);
});

test("switching conversations loads their own history and remembers resolved stale IDs", async () => {
  const h = harness();
  Object.assign(h.state, { page: "study", activeCourseId: "kept", conversationCourseId: "kept",
    messages: [{ id: "default-history" }], uploadFiles: [] });
  h.context.api = async (path) => {
    h.requests.push({ path });
    if (path === "/api/courses") return { courses: [{ id: "kept" }] };
    if (path.endsWith("/conversations")) return { conversations: [{ id: "default" }, { id: "second" }] };
    if (path.includes("/messages?")) return { messages: [{ id: path.endsWith("=second") ? "second-history" : "default-history", conversationId: path.endsWith("=second") ? "second" : "default" }] };
    return { documents: [], items: [] };
  };
  await h.context.selectConversation("kept", "second");
  assert.equal(h.state.messages[0].id, "second-history");
  await h.context.selectConversation("kept", "default");
  assert.equal(h.state.messages[0].id, "default-history");
  await h.context.selectConversation("kept", "deleted-chat");
  assert.equal(h.state.activeConversationId, "default");
  assert.equal(h.storage.get("studybridge.conversation.alice.kept"), "default");
  assert.equal(h.state.messages[0].id, "default-history");
});

test("reselecting a chat during loading does not invalidate the pending history request", async () => {
  const h = harness(["/api/courses"]);
  h.state.uploadFiles = [];
  const loading = h.context.selectConversation("general", "default");
  await h.context.selectCourse("general");
  await h.context.selectConversation("general", "default");
  assert.equal(h.requests.length, 1);
  h.requests[0].resolve({ courses: [] });
  await loading;
  assert.ok(h.requests.some((request) => request.path === "/api/courses/general/messages?conversationId=default"));
  assert.equal(h.state.busy, false);
});

test("an empty chat after a failed load can still be retried by selecting it", async () => {
  const h = harness(["/api/courses"]);
  Object.assign(h.state, { page: "study", messages: [], uploadFiles: [], busy: false });
  const retry = h.context.selectConversation("general", "default");
  assert.equal(h.requests.length, 1);
  h.requests[0].resolve({ courses: [] });
  await retry;
  assert.equal(h.state.busy, false);
});


test("an unvisited course immediately shows default chat, without reviving a known deleted default", () => {
  const h = harness(); h.state.expandedCourses.kept = true;
  assert.match(h.context.courseFolderHtml({ id: "kept", name: "New course" }), /data-conversation="default"/);
  h.state.courseConversations.kept = [];
  assert.doesNotMatch(h.context.courseFolderHtml({ id: "kept", name: "New course" }), /data-conversation="default"/);
});

test("course switch restores its cached history immediately and failed refresh remains retryable", async () => {
  const h = harness();
  Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  h.context.api = async (path) => {
    if (path === "/api/courses") return { courses: [{ id: "ap" }, { id: "rsm" }] };
    if (path.endsWith("/conversations")) return { conversations: [{ id: "default" }] };
    if (path.includes("/messages?")) return { messages: [{ id: path.includes("/ap/") ? "ap-history" : "rsm-history" }] };
    return { documents: [], items: [] };
  };
  await h.context.selectCourse("ap");
  await h.context.selectCourse("rsm");
  const normal = h.context.api;
  let reject;
  h.context.api = (path) => path.includes("/ap/messages?") ? new Promise((_, fail) => { reject = fail; }) : normal(path);
  const returning = h.context.selectCourse("ap");
  assert.equal(h.state.messages[0].id, "ap-history", "restore before any network response");
  assert.equal(h.state.studyHistoryLoading, true);
  await new Promise(resolve => setImmediate(resolve));
  reject(new Error("Offline")); await returning;
  assert.equal(h.state.messages[0].id, "ap-history");
  assert.equal(h.state.studyHistoryError, "Offline");
  h.context.api = normal;
  await h.context.selectCourse("ap");
  assert.equal(h.state.studyHistoryError, "");
  assert.equal(h.state.messages[0].id, "ap-history");
});

test("default list is updated before slow history and schedule finish, and repeated clicks do not restart loading", async () => {
  const h = harness(); Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  let resolveHistory;
  h.context.api = async (path) => {
    h.requests.push({ path });
    if (path === "/api/courses") return { courses: [{ id: "kept" }] };
    if (path.endsWith("/conversations")) return { conversations: [{ id: "default" }] };
    if (path.includes("/messages?")) return new Promise(resolve => { resolveHistory = resolve; });
    return { documents: [], items: [] };
  };
  const loading = h.context.selectCourse("kept");
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(h.renders.includes("folder:kept:true"));
  assert.equal(h.state.studyHistoryLoading, true);
  await h.context.selectConversation("kept", "default");
  assert.equal(h.requests.filter(r => r.path === "/api/courses").length, 0);
  resolveHistory({ messages: [] }); await loading;
  assert.equal(h.state.studyHistoryLoading, false);
  assert.equal(h.state.studyHistoryError, "");
});

test("overlapping empty-course selections share creation and use the default title", async () => {
  const h = harness(); let finish; const writes = [];
  h.context.api = (path, options) => { writes.push(options); return new Promise(resolve => { finish = resolve; }); };
  const a = h.context.createEmptyCourseChat("kept"), b = h.context.createEmptyCourseChat("kept");
  assert.equal(a, b); assert.equal(writes.length, 1); assert.equal(writes[0].body.title, "默认对话");
  finish({ conversation: { id: "replacement" } }); await a;
});

test("malformed conversation responses do not create a replacement chat", async () => {
  const h = harness(); Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  h.context.api = async (path, options) => {
    assert.notEqual(options?.method, "POST");
    return path === "/api/courses" ? { courses: [{ id: "kept" }] } : {};
  };
  await h.context.selectCourse("kept");
  assert.ok(h.state.studyHistoryError);
  assert.equal(h.state.courseConversations.kept, undefined);
});

test("a loaded empty default chat is stable on repeated course and conversation clicks", async () => {
  const h = harness(); Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  await h.context.selectCourse("kept");
  const count = h.requests.length, renders = h.renders.length;
  await h.context.selectCourse("kept");
  await h.context.selectConversation("kept", "default");
  assert.equal(h.requests.length, count);
  assert.equal(h.renders.length, renders);
  assert.equal(h.state.studyHistoryLoading, false);
});

test("slow materials and calendar do not block history or discard a draft on arrival", async () => {
  const h = harness(["/api/courses/kept/documents?summary=1", "/api/schedule/items"]);
  Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  let materials = 0, schedule = 0;
  h.context.updateStudyMaterials = () => materials++;
  h.context.updateStudySchedule = () => schedule++;
  await h.context.selectCourse("kept");
  assert.equal(h.state.busy, false, "chat is ready even while optional requests are unresolved");
  assert.equal(h.state.studyHistoryLoading, false);
  assert.equal(h.state.studyDocsLoading, true);
  assert.equal(h.requests.some(r => r.path === "/api/courses"), false, "known course selection avoids reloading the entire directory");
  h.type("Keep typing"); const renders = h.renders.length;
  h.requests.find(r => r.path.endsWith("/documents?summary=1")).resolve({ documents: [{ id: "material" }] });
  h.requests.find(r => r.path === "/api/schedule/items").resolve({ items: [] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.docs[0].id, "material");
  assert.equal(h.state.studyDocsLoading, false);
  assert.equal(h.draft(), "Keep typing"); assert.equal(h.renders.length, renders);
  assert.equal(materials, 2); assert.equal(schedule, 1);
});

test("confirmed material deletion updates both chats and rejects an older materials response", async () => {
  const h = harness(["/api/courses/kept/documents?summary=1"]);
  const docs = [{ id: "remove", title: "Lecture.pdf" }, { id: "keep", title: "Notes" }];
  const messages = [{ id: "history" }];
  Object.assign(h.state, { page: "study", activeCourseId: "kept", activeConversationId: "second",
    studyHistoryKey: h.context.studyReplyKey("alice", "kept", "second"), docs, messages });
  h.context.rememberStudyHistory();
  h.state.activeConversationId = "default";
  h.state.studyHistoryKey = h.context.studyReplyKey();
  h.context.rememberStudyHistory();
  h.type("Unsent question");

  h.context.courseMaterials = () => h.state.docs;
  h.context.$ = () => ({ open: true, querySelectorAll: () => [], querySelector: () => null });
  const read = h.context.api;
  h.context.api = async (path, options) => {
    if (options?.method !== "DELETE") return read(path);
    h.requests.push({ path, method: options.method });
    return { ok: true };
  };
  h.context.studyCourseDialog = async () => null;
  await h.context.deleteStudyMaterial("remove");
  assert.equal(h.state.docs, docs);
  assert.equal(h.requests.length, 0);

  const loading = h.context.loadStudyMaterials("kept", () => true);
  h.context.studyCourseDialog = ({ submit }) => submit();
  await h.context.deleteStudyMaterial("remove");
  assert.deepEqual(h.requests[1], { path: "/api/courses/kept/documents/remove", method: "DELETE" });
  h.requests[0].resolve({ documents: docs });
  await loading;
  assert.deepEqual(Array.from(h.state.docs, doc => doc.id), ["keep"]);
  assert.equal(h.state.messages, messages);
  assert.equal(h.draft(), "Unsent question");
  assert.equal(h.renders.length, 0);

  h.state.activeConversationId = "second";
  h.context.restoreStudyHistory();
  assert.deepEqual(Array.from(h.state.docs, doc => doc.id), ["keep"]);
});

test("material and calendar failures leave chat usable and material retry recovers independently", async () => {
  const h = harness(["/api/courses/kept/documents?summary=1", "/api/schedule/items"]);
  Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  await h.context.selectCourse("kept");
  h.requests.find(r => r.path.endsWith("/documents?summary=1")).reject(new Error("Unavailable"));
  h.requests.find(r => r.path === "/api/schedule/items").reject(new Error("Unavailable"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.studyDocsError, true);
  assert.equal(h.state.studyHistoryError, ""); assert.equal(h.state.busy, false);
  h.context.api = async () => ({ documents: [{ id: "recovered" }] });
  h.type("My question"); const renders = h.renders.length;
  await h.context.loadStudyMaterials("kept", () => true);
  assert.equal(h.state.studyDocsError, false); assert.equal(h.state.docs[0].id, "recovered");
  assert.equal(h.draft(), "My question"); assert.equal(h.renders.length, renders);
});

test("directory, history and task state start together and task restoration makes no second request", async () => {
  const h = harness(); Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  const pending = new Map();
  h.context.api = (path) => {
    h.requests.push({ path });
    if (/\/conversations$|\/messages\?|\/study-jobs\?/.test(path)) return new Promise(resolve => pending.set(path, resolve));
    return Promise.resolve({ documents: [], items: [] });
  };
  h.context.studyTasks = require("../public/study-tasks").create({ request: h.context.api,
    getContext: () => ({ userId: h.state.user.id, courseId: h.state.activeCourseId, conversationId: h.state.activeConversationId }) });
  const loading = h.context.selectCourse("kept");
  assert.equal(pending.size, 3, "all three critical reads are in flight before any result arrives");
  pending.get("/api/courses/kept/messages?conversationId=default")({ messages: [{ id: "saved" }] });
  pending.get("/api/courses/kept/study-jobs?conversationId=default")({ jobs: [] });
  pending.get("/api/courses/kept/conversations")({ conversations: [{ id: "default" }] });
  await loading;
  assert.equal(h.state.messages[0].id, "saved");
  assert.equal(h.requests.filter(r => r.path.includes("/study-jobs?")).length, 1);
  assert.equal(h.state.busy, false);
  h.context.studyTasks.clear();
});

test("failed speculative reads for a deleted saved chat cannot replace the resolved default history", async () => {
  const h = harness(); Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  h.context.api = async path => {
    if (path.endsWith("/conversations")) return { conversations: [{ id: "default" }] };
    if (path.includes("conversationId=deleted")) throw new Error("Conversation not found");
    if (path.includes("/messages?")) return { messages: [{ id: "default-history" }] };
    return { documents: [], items: [] };
  };
  await h.context.selectConversation("kept", "deleted");
  assert.equal(h.state.activeConversationId, "default");
  assert.equal(h.state.messages[0].id, "default-history");
  assert.equal(h.state.studyHistoryError, "");
});

test("fallback from a deleted conversation restores only the destination draft attachments", async () => {
  const h = harness();
  Object.assign(h.state, { uploadFiles: [], docs: [], messages: [] });
  const key = id => h.context.studyReplyKey("alice", "kept", id);
  const oldFile = { name: "private.txt" }, correctFile = { name: "course.txt" };
  h.drafts.set(key("removed"), { files: [oldFile], references: [{ number: 2 }] });
  h.drafts.set(key("default"), { files: [correctFile], references: [{ number: 4 }] });
  await h.context.selectConversation("kept", "removed");
  assert.equal(h.state.activeConversationId, "default");
  assert.equal(h.state.uploadFiles.length, 1);
  assert.equal(h.state.uploadFiles[0], correctFile);
  assert.equal(h.drafts.get(key("default")).references[0].number, 4);
  assert.equal(h.drafts.get(key("removed")).files[0], oldFile);
});

test("a delayed directory read cannot hide a conversation after creation", async () => {
  const h = harness(["/api/courses/kept/conversations"]);
  const first = h.context.refreshCourseConversations("kept");
  const afterCreate = h.context.refreshCourseConversations("kept");
  const previous = { id: "default", title: "First conversation" };
  const chats = [previous, { id: "second", title: "Second conversation" }];
  h.requests[1].resolve({ conversations: chats });
  await afterCreate;
  h.requests[0].resolve({ conversations: [previous] });
  assert.deepEqual(await first, chats);
  assert.deepEqual(h.state.courseConversations.kept, chats);
});

test("the course header offers older chats with the sidebar closed and restores the selected history when the course reopens after reload", async () => {
  const h = harness();
  const chats = [{ id: "default", title: "Default chat" }, { id: "earlier", title: "Earlier discussion" }, { id: "new", title: "New chat" }];
  function api(path) {
    if (path === "/api/courses") return Promise.resolve({ courses: [{ id: "kept" }] });
    if (path.endsWith("/conversations")) return Promise.resolve({ conversations: chats });
    if (path.includes("/messages?")) return Promise.resolve({ messages: path.endsWith("=earlier") ? [{ id: "old-message", conversationId: "earlier" }] : [] });
    return Promise.resolve({ documents: [], items: [] });
  }
  Object.assign(h.state, { messages: [], docs: [], uploadFiles: [] });
  h.context.api = api;
  await h.context.selectConversation("kept", "new");
  h.state.expandedCourses.kept = false;
  h.state.courseConversations.other = [{ id: "another-course", title: "Private chat" }];
  const picker = h.context.courseHistoryPicker("kept");
  assert.match(picker, /data-course-history="kept"/);
  assert.match(picker, /value="earlier"[^>]*>Earlier discussion</);
  assert.doesNotMatch(picker, /another-course/);
  assert.match(picker, /value="new" disabled/);
  const change = source.slice(source.indexOf('    if (event.target.matches?.("[data-course-history]"))'), source.indexOf('    if (event.target.matches?.("[data-user-level]"))'));
  h.context.event = { target: { matches: () => true, dataset: { courseHistory: "kept" }, value: "earlier" } };
  vm.runInContext('(function () {' + change + '})()', h.context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.activeConversationId, "earlier");
  assert.deepEqual(h.state.messages, [{ id: "old-message", conversationId: "earlier" }]);
  const fresh = harness();
  fresh.context.api = api;
  fresh.context.localStorage = h.context.localStorage;
  Object.assign(fresh.state, { activeCourseId: "", messages: [], docs: [], uploadFiles: [] });
  await fresh.context.loadPage("study");
  assert.equal(fresh.state.activeCourseId, "general");
  await fresh.context.selectCourse("kept");
  assert.equal(fresh.state.activeCourseId, "kept");
  assert.equal(fresh.state.activeConversationId, "earlier");
  assert.deepEqual(fresh.state.messages, [{ id: "old-message", conversationId: "earlier" }]);
});

test("Study upcoming preview filters before taking three and keeps empty filters reversible", () => {
  const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const items = ["EVENT", "DDL", "LEC", "TUT", "DDL", "DDL", "DDL", "DDL"].map((kind, i) => ({
    kind, title: kind + i, timeZone: "UTC", startsAt: new Date(Date.now() + (i + 1) * 86400000).toISOString()
  }));
  const state = { user: { id: "one" }, scheduleItems: items.slice().reverse() };
  const previous = { dataset: { owner: "one" }, open: true, querySelector: () => ({ open: true }) };
  const render = vm.runInContext([
    section("  function dueText(", "  function formatInlineText("),
    workspaceTest.source("schedule/items"),
    section("  const upcomingTypes =", "  const studyModeStorageKey"),
    "upcomingBanner"
  ].join("\n"), workspaceTest.context({
    state, ui: require("../public/i18n"), scheduleImport: require("../public/schedule-import"),
    formatDate: String, esc: String, $: () => previous,
    localStorage: { getItem: key => key.endsWith(".one") ? "DDL" : null }
  }));
  const filtered = render();
  assert.doesNotMatch(filtered, /EVENT0|LEC2|TUT3/);
  assert.match(filtered, /DDL1[\s\S]*DDL4[\s\S]*DDL5[\s\S]*DDL6[\s\S]*study-upcoming-more[\s\S]*DDL7/);
  assert.equal(filtered.match(/后截止/g).length, 5);
  assert.equal(filtered.match(/<details[^>]* open>/g).length, 2);
  state.user.id = "two";
  assert.doesNotMatch(render(), /<details[^>]* open>/);
  assert.equal(render("unsupported"), render("ALL"));
  const preview = render().split("study-upcoming-more")[0];
  assert.equal(preview.match(/<li>/g).length, 3);
  assert.equal(preview.match(/data-countdown=/g).length, 4);
  assert.equal(preview.match(/后开始/g).length, 3);
  for (const kind of ["LEC", "TUT", "EVENT"]) {
    assert.match(render(kind), new RegExp("<b>" + kind));
    assert.equal(render(kind).match(/data-countdown=/g).length, 1);
  }
  state.scheduleItems = [
    ...items.slice(1),
    { ...items[0], untimed: true },
    { ...items[0], startsAt: new Date(Date.now() - 86400000).toISOString() }
  ];
  assert.match(render("EVENT"), /当前筛选下没有安排[\s\S]*studyUpcomingType[\s\S]*全部类型/);
});

test("only the next Study or Calendar visit may consume a fresh same-account menu preview", async () => {
  const path="/api/schedule/items";
  for (const dest of ["study","schedule"]) {
    const h=harness([path]);
    await h.context.loadPage("menu",{entryMenu:true});
    assert.deepEqual(h.requests.map(r=>r.path),[path]);
    assert.equal(h.state.busy,false);
    const moving=h.context.loadPage(dest);
    h.requests[0].resolve({courses:[{id:"from-calendar"}],items:[{title:"Preview"}]});
    await moving;
    assert.equal(h.requests.filter(r=>r.path===path).length,1);
    assert.equal(h.state.scheduleItems[0].title,"Preview");
    assert.equal(h.state.courses[0]?.id,dest==="study"?undefined:"from-calendar");
    const next=h.context.loadPage("schedule");
    assert.equal(h.requests.filter(r=>r.path===path).length,2);
    h.requests.at(-1).resolve({items:[]});
    await next;
  }
});
test("a failed, expired, edited or other-account preview never replaces the latest calendar", async () => {
  const path="/api/schedule/items";
  for(const cause of ["fail","stale","write","user","intermediate"]) {
    const h=harness([path]);
    await h.context.loadPage("menu",{entryMenu:true});
    if (cause==="fail") { h.requests[0].reject(new Error("Offline")); await new Promise(resolve=>setImmediate(resolve)); }
    if (cause==="stale") h.state.menuSchedule.at-=11000;
    if (cause==="write") h.state.dailyWriteRevision=5;
    if (cause==="user") h.state.user={id:"other"};
    if (cause==="intermediate") await h.context.loadPage("grades");
    const next=h.context.loadPage("schedule");
    assert.equal(h.requests.filter(r=>r.path===path).length,2,cause);
    h.requests.at(-1).resolve({items:[{title:"Current"}]});
    await next;
    h.requests[0].resolve({items:[{title:"Obsolete"}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.state.scheduleItems[0].title,"Current");
  }
});

function statusHarness() {
  const h=harness();
  Object.assign(h.state,{uploadFiles:[],messages:[],docs:[]});
  const getContext=()=>({userId:h.state.user.id,courseId:h.state.activeCourseId,conversationId:h.state.activeConversationId});
  h.context.studyTasks=require("../public/study-tasks").create({getContext,request:(path)=>h.context.studyRead(path)});
  return h;
}

test("unknown task status blocks submission, retries one read only and respects an existing job", async () => {
  const h=statusHarness(), reads=[];
  const original=h.context.api;
  let resolve;
  h.context.api=(path,options)=>{
    if (!path.includes("study-jobs?")) return original(path,options);
    assert.equal(options.method,undefined);
    assert.equal(options.cache,"no-store");
    reads.push(path);
    return reads.length===1 ? Promise.reject(Error("network")) : new Promise(done=>{resolve=done;});
  };
  try {
    await h.context.loadPage("study");
    assert.equal(h.state.studyStatus,"retry");
    assert.equal(h.state.busy,false);
    assert.equal(h.context.studySendBlocked(),true);
    const count=h.requests.length;
    const retry=h.context.retryStudyStatus();
    await h.context.retryStudyStatus();
    assert.equal(h.state.studyStatus,"checking");
    assert.equal(reads.length,2);
    assert.equal(h.context.studySendBlocked(),true);
    resolve({jobs:[{id:"running",status:"running",messageId:"m",assistantId:"a",content:"..."}]});
    await retry;
    assert.equal(h.state.studyStatus,"");
    assert.equal(h.context.studyTasks.active().id,"running");
    assert.equal(h.requests.length,count);
    assert.equal(reads[0],reads[1]);
  } finally { h.context.studyTasks.clear(); }
});

test("late status retry cannot affect a different account, page or a newer visit",async ()=>{
  for(const next of ["account","page","reopen"]) {
    const h=statusHarness(), original=h.context.api;
    let resolve, calls=0;
    h.context.api=(path,options)=>{
      if (!path.includes("study-jobs?")) return original(path,options);
      calls++;
      if(calls===1) return Promise.resolve({jobs:null});
      if(calls===2) return new Promise(done=>{resolve=done;});
      return Promise.resolve({jobs:[]});
    };
    try {
      await h.context.loadPage("study");
      const retry=h.context.retryStudyStatus();
      if(next==="account")h.state.user={id:"bob"};
      if(next==="page")await h.context.loadPage("profile");
      else await h.context.loadPage("study");
      const frames=h.renders.length;
      resolve({jobs:[{id:"old",status:"running"}]});
      await retry;
      assert.equal(h.renders.length,frames);
      assert.ok(!h.context.studyTasks.active());
      if(next!=="page") assert.equal(h.context.studySendBlocked(),false);
    } finally {h.context.studyTasks.clear();}
  }
});

test("bounded startup GETs keep history and status retries distinct and never duplicate writes",async ()=>{
  for(const blocked of ["/api/courses","/messages?","/study-jobs?","/conversations"]) {
    const h=statusHarness(), original=h.context.api, timers=new Map();
    h.context.window.setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;};
    h.context.window.clearTimeout=fn=>timers.delete(fn);
    let expired=false, writes=0;
    h.context.api=(path,options)=>{
      if(options?.method) writes++;
      if(!expired && (blocked==="/api/courses" ? path===blocked : path.includes(blocked))) {
        return new Promise((_,reject)=>options.signal.addEventListener("abort",()=>{expired=true;reject(Error("timeout"));},{once:true}));
      }
      if(path.includes("study-jobs?"))return Promise.resolve({jobs:[]});
      return original(path,options);
    };
    try {
      const loading=blocked==="/conversations" ? h.context.selectCourse("kept") : h.context.loadPage("study");
      await new Promise(resolve=>setImmediate(resolve));
      if(blocked==="/study-jobs?") {
        [...timers].find(([,ms])=>ms===1200)[0]();
        assert.equal(h.state.studyStatus,"checking");
        assert.equal(h.state.studyHistoryLoading,false);
      }
      const slow=[...timers].filter(([,ms])=>ms===8000);
      assert.equal(slow.length,1,blocked);
      slow[0][0]();
      await loading;
      assert.ok(expired);
      assert.equal(h.context.studySendBlocked(),true);
      assert.equal(h.state.busy,false);
      if(blocked==="/study-jobs?")await h.context.retryStudyStatus();
      else {assert.ok(h.state.studyHistoryError);await h.context.loadPage("study");}
      assert.equal(h.context.studySendBlocked(),false);
      assert.equal(writes,0);
      assert.equal(timers.size,0);
    } finally { h.context.studyTasks.clear(); }
  }
});

test("missing task controller cannot silently unlock sending",async()=>{
  const h=harness();
  await h.context.loadPage("study");
  assert.equal(h.state.studyStatus,"unavailable");
  assert.equal(h.context.studySendBlocked(),true);
  assert.equal(h.state.busy,false);
});

// Drive the real action, navigation and task handlers. Only the dialog, DOM and
// transport are stand-ins. Pause exactly one response, never the next visit.
function directoryActionHarness(t, hold = "") {
  const h = statusHarness(), { context: c, state } = h;
  const directory = "/api/courses/kept/conversations", selection = "studybridge.conversation.alice.kept";
  const oldKey = c.studyReplyKey("alice", "kept", "old");
  const siblingKey = c.studyReplyKey("alice", "kept", "sibling");
  const file = { name: "sibling-only.txt" }, focuses = [], calls = [];
  let chats = [{ id: "old", title: "Old" }, { id: "sibling", title: "Sibling" }];
  Object.assign(state, { page: "study", activeCourseId: "kept", activeConversationId: "old",
    conversationCourseId: "kept", courseConversations: { kept: chats }, expandedCourses: { kept: true },
    studyHistoryKey: oldKey, messages: [{ id: "old-message" }], uploadFiles: [{ name: "old-only.txt" }] });
  h.storage.set(selection, "old");
  c.localStorage.removeItem = key => h.storage.delete(key);
  c.courseChats = require("../public/course-conversations");
  c.conversationEditor = require("../public/conversation-editor");
  // Use the application key, including its treatment of an unresolved destination.
  c.studyReplyKey = vm.runInContext(source.slice(source.indexOf("  const studyReplyKey ="), source.indexOf("  const activeStudyReply =")) + "studyReplyKey", c);
  c.studyDrafts = require("../public/study-drafts").create(() => state.user?.id, () => c.localStorage);
  c.studyDrafts.set(oldKey, { text: "Old draft", files: state.uploadFiles }, true);
  c.studyDrafts.set(siblingKey, { text: "Preserved", files: [file] }, true);
  c.studyReplies = new Map();
  c.studyCourseDialog = ({ submit }) => submit();
  c.syncCourseUploadControls = () => {};
  c.studyCourseActions = require("../public/study-course-actions")(c);
  c.$ = id => ({ value: id === "conversationRename" ? "Changed title" : h.draft(),
    dataset: { draftKey: c.studyReplyKey() }, focus() { focuses.push(id); }, select() {} });
  c.rememberStudyHistory();
  t.after(() => c.studyTasks.clear());
  vm.runInContext(workspaceTest.actions("study/chat-actions") + "\nonActions(studyCourseActions.actions);", c);
  let release;
  c.api = async (path, options = {}) => {
    const method = options.method || "GET";
    calls.push({ method, path });
    const result = {};
    if (method === "POST" && path === directory) {
      result.conversation = { id: "new", title: options.body.title };
      chats = [result.conversation, ...chats];
    } else if (method === "PATCH" && path === directory + "/old") {
      result.conversation = { id: "old", title: options.body.title };
      chats = [result.conversation, chats[1]];
    } else if (method === "DELETE" && path === directory + "/old") {
      chats = chats.filter(row => row.id !== "old");
      result.ok = true;
    } else if (method === "GET" && path === directory) result.conversations = chats;
    else if (method === "GET" && path.includes("/messages?")) {
      const id = new URLSearchParams(path.split("?")[1]).get("conversationId");
      result.messages = [{ id: id + "-message", conversationId:id }];
    } else if (method === "GET") return { courses: state.courses, documents: [], jobs: [], items: [] };
    else throw Error("Unexpected write " + path);
    if (!release && method === hold) await new Promise((resolve, reject) => {
      release = error => error ? reject(error) : resolve();
    });
    return result;
  };
  return { ...h, calls, file, focuses, oldKey, siblingKey, selection,
    act: (action, conversation = "old") => c.handleAction({ dataset: { action, id: "kept", conversation } }),
    async paused() {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(typeof release, "function", "waiting for " + hold + " response");
      return release;
    },
    writes: () => calls.filter(call => call.method !== "GET").map(call => call.method),
    reads: () => calls.filter(call => call.method === "GET" && call.path === directory).length,
    oldCached: () => vm.runInContext("studyHistoryCache", c).has(oldKey)
  };
}

test("creating a conversation normally opens it once and focuses its composer", async t => {
  const h = directoryActionHarness(t);
  await h.act("new-conversation");
  assert.deepEqual(h.notices, []);
  assert.deepEqual(h.writes(), ["POST"]);
  assert.equal(h.state.activeConversationId, "new");
  assert.equal(h.state.messages[0].id, "new-message");
  assert.deepEqual(h.focuses, ["chatInput"]);
});

test("a late creation cannot redirect a different page, chat, visit or account", async t => {
  for (const target of ["menu", "general", "return", "account"]) {
    const h = directoryActionHarness(t, "POST"), { state, context: c } = h;
    const create = h.act("new-conversation"), release = await h.paused();
    if (target === "menu") await c.loadPage("menu");
    if (target === "general" || target === "return") await c.selectConversation("general", "default");
    if (target === "return") await c.selectConversation("kept", "old");
    if (target === "account") state.user = { id: "bob" };
    const page = state.page, key = c.studyReplyKey(), history = state.messages;
    release();
    await create;
    assert.deepEqual(h.writes(), ["POST"]);
    assert.equal(state.page, page, target);
    assert.equal(c.studyReplyKey(), key, target);
    assert.equal(state.messages, history, target);
    assert.deepEqual(h.focuses, [], target);
    assert.deepEqual(h.notices, [], target);
    assert.equal(h.storage.has("studybridge.conversation.bob.kept"), false);
  }
});

test("leaving while a newly created chat loads does not transfer focus to the next chat", async t => {
  const h = directoryActionHarness(t, "GET");
  const create = h.act("new-conversation"), release = await h.paused();
  await h.context.selectConversation("general", "default");
  release();
  await create;
  assert.deepEqual(h.notices, []);
  assert.equal(h.state.activeCourseId, "general");
  assert.deepEqual(h.focuses, []);
  assert.deepEqual(h.writes(), ["POST"]);
});

test("saving a title cannot close a different conversation's newer rename editor", async t => {
  for (const hold of ["PATCH", "GET"]) {
    const h = directoryActionHarness(t, hold);
    await h.act("rename-conversation");
    const save = h.act("save-conversation-name"), release = await h.paused();
    await h.act("rename-conversation", "sibling");
    const newer = h.state.renamingConversation;
    newer.title = "Work in progress";
    release();
    await save;
    assert.equal(h.state.renamingConversation, newer);
    assert.equal(newer.title, "Work in progress");
    assert.deepEqual(h.notices, []);
    assert.deepEqual(h.writes(), ["PATCH"]);
  }
});

test("deleting the current chat reads the directory once and never caches deleted history again", async t => {
  const h = directoryActionHarness(t);
  assert.equal(h.oldCached(), true);
  await h.act("delete-conversation");
  assert.deepEqual(h.notices, []);
  assert.deepEqual(h.writes(), ["DELETE"]);
  assert.equal(h.reads(), 1);
  assert.equal(h.state.activeConversationId, "sibling");
  assert.equal(h.storage.get(h.selection), "sibling");
  assert.equal(h.state.messages[0].id, "sibling-message");
  assert.equal(h.oldCached(), false);
  assert.equal(h.context.studyDrafts.get(h.oldKey), undefined);
  assert.equal(h.context.studyDrafts.get(h.siblingKey).text, "Preserved");
  assert.equal(h.state.uploadFiles.length, 1);
  assert.equal(h.state.uploadFiles[0], h.file);
  assert.equal(h.context.studySendBlocked(), false);
});

test("after deletion a late directory read respects the menu and a newer saved chat choice", async t => {
  for (const target of ["menu", "sibling"]) {
    const h = directoryActionHarness(t, "GET");
    const deletion = h.act("delete-conversation"), release = await h.paused();
    if (target === "menu") await h.context.loadPage("menu");
    else await h.context.selectConversation("kept", "sibling");
    const history = h.state.messages;
    release();
    await deletion;
    assert.deepEqual(h.writes(), ["DELETE"]);
    assert.deepEqual(h.notices, []);
    assert.equal(h.state.page, target === "menu" ? "menu" : "study");
    if (target === "sibling") {
      assert.equal(h.state.activeConversationId, "sibling");
      assert.equal(h.storage.get(h.selection), "sibling");
      assert.equal(h.state.messages, history);
      assert.equal(h.state.uploadFiles[0], h.file);
    }
    assert.equal(h.oldCached(), false);
  }
});

test("a failed directory read after confirmed deletion cannot leave the removed chat sendable", async t => {
  const h = directoryActionHarness(t, "GET");
  const deletion = h.act("delete-conversation"), release = await h.paused();
  release(Error("directory unavailable"));
  await deletion;
  assert.deepEqual(h.writes(), ["DELETE"]);
  assert.ok(h.state.page !== "study" || h.context.studyReplyKey() !== h.oldKey || h.context.studySendBlocked());
});

test("deleting the last chat returns to main without creating a new chat or loading deleted data", async t => {
  const h = directoryActionHarness(t);
  const original = h.context.api;
  h.context.api = async (url, options) => {
    const result = await original(url, options);
    return result.conversations ? { conversations: [] } : result;
  };
  await h.act("delete-conversation");
  assert.deepEqual(h.writes(), ["DELETE"]);
  assert.equal(h.reads(), 1);
  assert.equal(h.state.activeCourseId, "general");
  assert.equal(h.state.activeConversationId, "default");
  assert.ok(h.calls.every(call => !call.path.includes("conversationId=old")));
  assert.equal(h.oldCached(), false);
  assert.deepEqual(h.notices, []);
});

test("a pending or failed deletion refresh never mounts a cached default chat or its attachments", async t => {
  const h = directoryActionHarness(t, "GET"), { context: c } = h;
  vm.runInContext(source.slice(source.indexOf("  function bindChatFileLibrary("), source.indexOf("  const dictation =")), c);
  const key = c.studyReplyKey("alice", "kept", "default");
  c.studyDrafts.set(key, { text: "Other draft", files: [{ name: "other.txt" }] }, true);
  vm.runInContext("studyHistoryCache", c).set(key, { messages: [{ id: "other" }], docs: [] });
  const deletion = h.act("delete-conversation"), release = await h.paused();
  function noDestination() {
    assert.notEqual(c.studyReplyKey(), key);
    c.bindChatFileLibrary({ querySelector() { assert.fail("must not mount another file library"); } });
    assert.equal(h.state.messages.length, 0);
    assert.equal(h.state.uploadFiles.length, 0);
    assert.equal(c.studySendBlocked(), true);
    assert.equal(c.studyDrafts.get(key).text, "Other draft");
  }
  noDestination();
  release(Error("offline"));
  await deletion;
  noDestination();
  await c.loadPage("study");
  assert.equal(h.state.activeConversationId, "sibling");
  assert.equal(h.state.uploadFiles[0], h.file);
  assert.deepEqual(h.writes(), ["DELETE"]);
});

test("automatic selection after a deletion cannot supersede a newer explicit creation", async t => {
  const h = directoryActionHarness(t, "GET");
  const deletion = h.act("delete-conversation"), releaseRead = await h.paused();
  const original = h.context.api;
  let releaseWrite;
  h.context.api = async (path, options) => {
    const data = await original(path, options);
    if (options?.method === "POST") await new Promise(resolve => { releaseWrite = resolve; });
    return data;
  };
  const creation = h.act("new-conversation");
  await new Promise(resolve => setImmediate(resolve));
  releaseRead();
  await deletion;
  releaseWrite();
  await creation;
  assert.deepEqual(h.writes(), ["DELETE", "POST"]);
  assert.equal(h.state.activeConversationId, "new");
  assert.deepEqual(h.focuses, ["chatInput"]);
  assert.deepEqual(h.notices, []);
});

test("a quick return to Study invalidates both the previous timer and its in-flight poll", async t => {
  const context = { userId: "alice", courseId: "general", conversationId: "default" };
  const status = "/api/courses/general/study-jobs?conversationId=default";
  const history = "/api/courses/general/messages?conversationId=default";
  const task = { id: "job", messageId: "q", assistantId: "a", status: "running", revision: 2, content: "2/20" };
  for (const inFlight of [false, true]) {
    const h = harness([status, history]), timers = new Set(), events = [];
    const runtime = {
      setTimeout(fn) { timers.add(fn); return fn; },
      clearTimeout(fn) { timers.delete(fn); }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../public/study-tasks"), "utf8"), runtime);
    Object.assign(h.state, { page: "study", messages: [{ id: "q" }], docs: [], studyHistoryKey: h.context.studyReplyKey() });
    const tasks = h.context.studyTasks = runtime.StudyBridgeStudyTasks.create({
      request: url => h.context.studyRead(url), getContext: () => context,
      visible: () => h.state.page === "study" && h.state.mode === "student",
      onChange() { events.push(tasks.active()?.revision); }
    });
    t.after(() => tasks.clear());
    await tasks.load(context, Promise.resolve({ jobs: [task] }));
    const [scheduled] = timers;
    assert.equal(typeof scheduled, "function");
    if (inFlight) { timers.delete(scheduled); scheduled(); }
    await h.context.loadPage("menu");
    assert.equal(timers.size, 0, "leaving Study removes its poll timer");
    const returning = h.context.loadPage("study");
    await new Promise(resolve => setImmediate(resolve));
    if (!inFlight) scheduled(); // A callback already queued when the old timer was cleared.
    const reads = h.requests.filter(r => r.path === status);
    assert.equal(reads.length, Number(inFlight) + 1, "one new status read");
    if (inFlight) {
      reads[0].resolve({ jobs: [{ ...task, revision: 3, content: "old" }] });
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(events, [2], "the previous visit cannot emit progress during re-entry");
    h.requests.find(r => r.path === history).resolve({ messages: [{ id: "q" }] });
    reads.at(-1).resolve({ jobs: [{ ...task, status: "completed", revision: 4, content: "20/20" }] });
    await returning;
    assert.equal(h.state.messages[1].content, "20/20");
    assert.equal(h.state.studyStatus, "");
    assert.equal(timers.size, 0);
  }
});

test("leaving Study clears the slow-status notice and old cleanup cannot cancel the next notice", async t => {
  const h = statusHarness(), notices = new Set(), reads = [], api = h.context.api;
  t.after(() => h.context.studyTasks.clear());
  h.context.window.setTimeout = (fn, ms) => { if (ms === 1200) notices.add(fn); return fn; };
  h.context.window.clearTimeout = fn => notices.delete(fn);
  h.context.api = (path, options) => path.includes("/study-jobs?")
    ? new Promise(resolve => reads.push(resolve)) : api(path, options);
  const first = h.context.loadPage("study");
  await new Promise(resolve => setImmediate(resolve));
  const [stale] = notices;
  assert.equal(typeof stale, "function");
  await h.context.loadPage("menu");
  assert.equal(notices.size, 0);
  const second = h.context.loadPage("study");
  await new Promise(resolve => setImmediate(resolve));
  reads[0]({ jobs: [] });
  await first;
  stale();
  assert.equal(h.state.studyStatus, "pending");
  assert.equal(notices.size, 1);
  [...notices][0]();
  assert.equal(h.state.studyStatus, "checking");
  reads[1]({ jobs: [] });
  await second;
  assert.equal(notices.size, 0);
  assert.equal(h.state.studyStatus, "");
});

test("leaving Study releases temporary scroll listeners before fonts settle", async () => {
  const h = harness(), handlers = new Map(), fonts = Promise.withResolvers();
  h.state.page = "study";
  h.context.document = { fonts: { status: "loading", ready: fonts.promise } };
  vm.runInContext(source.slice(source.indexOf("  function keepLatestAfterFontLoad("),source.indexOf("  const syncScheduleTimeZone")),h.context);
  const list = { scrollHeight: 80, clientHeight: 70, scrollTop: 10, isConnected: true, classList: {contains: () => false},
    addEventListener(type, fn) { handlers.set(type, fn); },
    removeEventListener(type, fn) { if (handlers.get(type) === fn) handlers.delete(type); } };
  h.context.keepLatestAfterFontLoad(list, true);
  assert.equal(handlers.size,4);
  await h.context.loadPage("menu");
  assert.equal(handlers.size,0);
  fonts.resolve();
  await fonts.promise;
  assert.equal(list.scrollTop,10);
});

test("the cached task can still be stopped once if history fails on return", async t => {
  const history = "/api/courses/general/messages?conversationId=default";
  const h = harness([history]), { state, context } = h;
  const scope = { userId:"alice",courseId:"general",conversationId:"default" };
  const job = { id:"job",messageId:"q",assistantId:"a",status:"running",revision:2,content:"2/20" };
  const posts = [], response = Promise.withResolvers();
  Object.assign(state,{ page:"study", messages:[{id:"q"}], docs:[], studyHistoryKey:context.studyReplyKey() });
  const ctl = context.studyTasks = require("../public/study-tasks").create({
    getContext:()=>scope, visible:()=>state.page === "study" && state.mode === "student",
    onChange:()=>{ state.messages = ctl.mergeMessages(state.messages); },
    request(path,options) { posts.push([path,options?.method,options?.body?.action]); return response.promise; }
  });
  t.after(()=>ctl.clear());
  await ctl.load(scope,Promise.resolve({jobs:[job]}));
  await context.loadPage("profile");
  const back = context.loadPage("study");
  await new Promise(resolve=>setImmediate(resolve));
  h.requests.find(r=>r.path===history).reject(Error("history unavailable"));
  await back;
  assert.ok(state.studyHistoryError && context.studySendBlocked());
  assert.match(ctl.html(state.messages[1].studyTask),/study-task-cancel/);
  const first = ctl.action(job.id,"cancel");
  await ctl.action(job.id,"cancel");
  assert.deepEqual(posts,[["/api/courses/general/study-jobs/job","POST","cancel"]]);
  response.resolve({job:{...job,revision:3,status:"canceled"}});
  await first;
  assert.equal(state.messages[1].studyTask.status,"canceled");
  assert.ok(context.studySendBlocked());
  await ctl.action(job.id,"retry");
  await ctl.action(job.id,"cancel");
  assert.equal(posts.length,1);
});

test("one conversation change writes one selection, with no extra traffic on reselection", async () => {
  const h = harness();
  Object.assign(h.state,{ uploadFiles:[], docs:[], messages:[] });
  let writes = 0;
  h.context.localStorage.setItem = (key,id) => { writes++; h.storage.set(key,id); };
  h.context.studyTasks = require("../public/study-tasks").create({
    request:h.context.api, getContext:()=>({userId:"alice",courseId:"kept",conversationId:"default"})
  });
  const api = h.context.api;
  h.context.api = async path => ({ ...await api(path), jobs:[] });
  await h.context.selectCourse("kept");
  await h.context.selectConversation("kept","default");
  h.context.studyTasks.clear();
  const actual = [h.requests.length, h.renders.filter(page=>page==="study").length, writes];
  assert.deepEqual(actual,[5,3,1],"reads, full renders and persisted selections");
});

for (const conflict of [{userId:"bob"},{courseId:"other"},{conversationId:"other"}]) {
  test("the latest page rejects a mismatched "+Object.keys(conflict)[0]+" before caching it", async () => {
    const h = harness();
    Object.assign(h.state, {uploadFiles:[],docs:[],messages:[]});
    const api = h.context.api;
    h.context.api = async path => path.includes("/messages?") ? {messages:[{id:"private", ...conflict}]} : api(path);
    await h.context.selectCourse("kept");
    assert.ok(h.state.studyHistoryError);
    assert.equal(h.state.messages.length,0);
    assert.equal(vm.runInContext("studyHistoryCache",h.context).has(h.context.studyReplyKey()),false);
    h.context.api = api;
    await h.context.selectCourse("kept");
    assert.equal(h.state.studyHistoryError,"");
  });
}

test("a stale composer cannot replace the selected conversation's draft during navigation", () => {
  const h=harness();
  Object.assign(h.state,{uploadFiles:[],docs:[],messages:[]});
  const key = h.context.studyReplyKey();
  h.drafts.set(key,{text:"keep",files:[]});
  h.context.$ = () => ({dataset:{draftKey:"earlier"},value:"stale"});
  h.context.switchStudyChat("kept","default");
  assert.equal(h.drafts.get(key).text,"keep");
});

test("A to B to A uses the newest visit even if B fails and the first A finishes last",async () => {
  const a="/api/courses/kept/messages?conversationId=default", b=a.replace("kept","other");
  const h=harness([a,b]);
  Object.assign(h.state,{uploadFiles:[],docs:[],messages:[]});
  h.state.courses.push({id:"other"});
  const first=h.context.selectCourse("kept"), second=h.context.selectCourse("other"), last=h.context.selectCourse("kept");
  const [old,failed,latest]=h.requests.filter(r=>r.path===a||r.path===b);
  latest.resolve({messages:[{id:"latest"}]});
  await last;
  failed.reject(Error("stale"));
  old.resolve({messages:[{id:"old"}]});
  await Promise.all([first,second]);
  assert.equal(h.state.messages[0].id,"latest");
  assert.deepEqual(h.notices,[]);
  assert.equal(h.requests.filter(r=>r.path===a).length,2);
});

function notificationHarness(defer) {
  const h = harness(defer);
  const c = h.context;
  c.scheduleCalendarView = { buildModel: ({items})=>({rows:[{startDay:items[0].startsAt.slice(0,10)}]}) };
  c.classmatesSyncQueued = false;
  c.loadClassmates = require("../public/classmates-page")({state:h.state, api:(...args)=>c.api(...args)}).loadClassmates;
  vm.runInContext(source.slice(source.indexOf("  function openPushLink("),
    source.indexOf('  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message"')), c);
  return Object.assign(h, {open:query=>c.openPushLink(new URL("https://example.test/app?"+query))});
}

test("schedule notification reads once and selects the date from that same fresh snapshot", async () => {
  const h=notificationHarness();
  h.context.api=async path=>{
    h.requests.push(path);
    return {items:[{id:"due",startsAt:"2026-11-18T10:00"}],courses:[{id:"fresh"}]};
  };
  await h.open("page=schedule&scheduleItem=due");
  assert.deepEqual(h.requests,["/api/schedule/items"]);
  assert.equal(h.state.scheduleSelectedDate,"2026-11-18");
  assert.equal(h.state.courses[0].id,"fresh");
});

for (const [query,url] of [["scheduleItem=due","/api/schedule/items"],["page=classmates&classmateChat=chat","/api/classmates?view=workspace"]]) {
  test("a late notification cannot take back navigation or edit another visit "+url, async () => {
    const pending=[url];
    const h=notificationHarness(pending);
    const opened=h.open(query);
    await h.context.loadPage("profile");
    pending.length=0;
    h.requests[0].resolve({items:[{id:"due",startsAt:"2026-11-18T10:00"}],classmates:[{id:"chat"}]});
    await opened;
    assert.equal(h.state.page,"profile");
    assert.equal(h.state.scheduleItems.length,0);
    assert.equal(h.state.activeClassmateId,"");
    assert.equal(h.requests.length,1);
  });
}

test("classmate push loads the directory only once and only reads a current contact",async()=>{
  for (const present of [false,true]) {
    const h=notificationHarness();
    h.context.api=async path=>{
      h.requests.push(path);
      return path.endsWith("/messages") ? {messages:[{id:"new"}]} : {classmates:present?[{id:"chat"}]:[]};
    };
    await h.open("page=classmates&classmateChat=chat");
    assert.deepEqual(h.requests,present?["/api/classmates?view=workspace","/api/classmates/chat/messages"]:["/api/classmates?view=workspace"]);
    assert.equal(h.state.activeClassmateId,present?"chat":"");
    assert.equal(h.state.directMessages.length,present?1:0);
  }
});

test("Study changes share the pending calendar only, keep chat reads separate and refresh after settlement", async () => {
  const path = "/api/schedule/items", h = harness([path]);
  const calendars = () => h.requests.filter(row => row.path === path);
  Object.assign(h.state, { page: "study", uploadFiles: [], docs: [], messages: [] });
  h.state.courses.push({ id: "second" });
  await h.context.selectCourse("kept");
  await h.context.selectCourse("second");
  assert.equal(calendars().length, 1);
  for (const id of ["kept","second"]) {
    assert.equal(h.requests.filter(r => r.path.startsWith("/api/courses/" + id + "/messages?")).length, 1);
  }
  calendars()[0].resolve({ items: [{ title: "Current" }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.scheduleItems[0].title, "Current");
  assert.equal(h.state.activeCourseId, "second");
  await h.context.selectCourse("kept");
  assert.equal(calendars().length, 2);
  calendars()[1].reject(Error("offline"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.studyScheduleRead, null);
});

test("edits, expiry, leaving Study and manual refresh invalidate a pending calendar", async () => {
  const path = "/api/schedule/items";
  for (const reason of ["manage","import","mailbox","expiry","exit","refresh","account"]) {
    const h = harness([path]), calendars = () => h.requests.filter(row => row.path === path);
    Object.assign(h.state, { page: "study", uploadFiles: [], docs: [], messages: [] });
    h.state.courses.push({ id: "second" });
    await h.context.selectCourse("kept");
    if (reason === "account") h.state.user = { id: "other" };
    if (reason === "expiry") h.state.studyScheduleRead.at -= 11000;
    if (reason === "exit") await h.context.loadPage("profile");
    if (["manage","import","mailbox"].includes(reason)) {
      h.context.scheduleReads.afterWrite(h.state, reason === "mailbox" ? "/api/mailbox/drafts/a/resolve" : "/api/schedule/" + reason);
    }
    if (reason === "refresh") await h.context.loadPage("study");
    else await h.context.selectCourse("second");
    assert.equal(calendars().length, 2, reason);
    const latest = h.state.studyScheduleRead;
    calendars()[0].resolve({ items: [{ title: "Stale" }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.state.studyScheduleRead, latest);
    assert.equal(h.state.scheduleItems.length, 0);
    calendars()[1].resolve({ items: [{ title: "New" }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.state.scheduleItems[0].title, "New");
  }
});

test("one rename editor sends one PATCH and one directory refresh even after repeated submission", async t => {
  const h = directoryActionHarness(t, "PATCH");
  await h.act("rename-conversation");
  const first = h.act("save-conversation-name"), release = await h.paused();
  const second = h.act("save-conversation-name");
  release();
  await Promise.all([first, second]);
  assert.deepEqual(h.writes(), ["PATCH"]);
  assert.equal(h.reads(), 1);
  assert.equal(h.state.renamingConversation, null);
});

test("an unsuccessful rename can be retried without reopening the editor", async t => {
  const h = directoryActionHarness(t, "PATCH");
  await h.act("rename-conversation");
  const first = h.act("save-conversation-name"), release = await h.paused();
  release(Error("offline"));
  await first;
  assert.equal(h.state.renamingConversation.id, "old");
  await h.act("save-conversation-name");
  assert.deepEqual(h.writes(), ["PATCH", "PATCH"]);
  assert.equal(h.reads(), 1);
  assert.equal(h.state.renamingConversation, null);
});

test("typing a new title during a save leaves that edit in place", async t => {
  const h = directoryActionHarness(t, "PATCH");
  await h.act("rename-conversation");
  const first = h.act("save-conversation-name"), release = await h.paused();
  h.context.$ = () => ({ value: "New draft" });
  release();
  await first;
  assert.equal(h.state.renamingConversation.title, "New draft");
  await h.act("save-conversation-name");
  assert.equal(h.state.renamingConversation, null);
  assert.deepEqual(h.writes(), ["PATCH","PATCH"]);
});

test("manual calendar and learning plan writes also invalidate an in-flight menu preview", async () => {
  const reads = require("../public/schedule-reads");
  const state = { user: { id: "a" }, scheduleItems: [] };
  const api = async () => ({ items: [{ title: "obsolete" }] });
  for (const path of ["/api/courses/c/documents","/api/courses/c/learning-loop/plan","/api/courses/c/learning-loop/submit"]) {
    const preview = state.menuSchedule = reads.start(state, api);
    const finish = reads.load(state, api, x => x, { preview });
    reads.afterWrite(state, "/api/courses/c/documents", { type: "Note" });
    assert.equal(state.menuSchedule, preview);
    reads.afterWrite(state, path, { type: "Schedule" });
    await finish;
    assert.equal(state.menuSchedule, null);
    assert.deepEqual(state.scheduleItems, []);
  }
});

test("saving a pasted material once preserves new work and refreshes only the material summary", async t => {
  const h = directoryActionHarness(t), c = h.context, saving = Promise.withResolvers();
  const inputs = { docText: { value: "First note" }, docTitle: { value: "First" } }, calls = [];
  c.$ = id => inputs[id];
  c.learningLoop = { refresh() {}, offer() {} };
  c.api = async (path, options = {}) => {
    calls.push([options.method || "GET",path]);
    if (options.method === "POST") return saving.promise;
    return { documents: [{ id: "saved" }], courses:h.state.courses, messages:[], conversations:[{id:"old"}], jobs:[], items:[] };
  };
  const first = h.act("save-doc"), second = h.act("save-doc");
  inputs.docText.value = "Next note";
  inputs.docTitle.value = "Next";
  saving.resolve({ ok: true });
  await Promise.all([first, second]);
  assert.equal(inputs.docText.value, "Next note");
  assert.equal(inputs.docTitle.value, "Next");
  assert.deepEqual(calls, [["POST","/api/courses/kept/documents"], ["GET","/api/courses/kept/documents?summary=1"]]);
  assert.deepEqual(h.state.docs, [{ id: "saved" }]);
});

test("an older material list cannot replace the refresh started after saving", async () => {
  const path = "/api/courses/kept/documents?summary=1";
  const h = harness([path]);
  h.state.activeCourseId = "kept";
  const before = h.context.loadStudyMaterials("kept", () => true);
  const after = h.context.loadStudyMaterials("kept", () => true);
  h.requests[0].resolve({documents:[]}); await before;
  assert.equal(h.state.studyDocsLoading, true);
  h.requests[1].resolve({documents:[{id:"new"}]}); await after;
  assert.deepEqual(h.state.docs,[{id:"new"}]);
  assert.equal(h.state.studyDocsLoading,false);
});

for (const action of ["archive-course", "delete-course"]) {
  test(action + " cannot redirect or clear the next account on a late response", async t => {
    const h = directoryActionHarness(t), c = h.context, saving = Promise.withResolvers();
    c.api = () => saving.promise;
    const pages = [];
    c.loadPage = async page => pages.push(page);
    const pending = h.act(action);
    h.state.user = {id:"bob"};
    h.state.page = "schedule";
    saving.resolve({ ok: true });
    await pending;
    assert.equal(h.state.expandedCourses.kept,true);
    assert.equal(h.state.activeCourseId,"kept");
    assert.deepEqual(pages,[]);
    assert.deepEqual(h.notices,[]);
  });
}

for (const action of ["archive-course", "delete-course"]) {
  test(action + " protects the original account before sending the confirmation", async t => {
    const h = directoryActionHarness(t);
    h.context.studyCourseDialog = async ({ submit }) => {
      h.state.user = {id:"bob"};
      assert.throws(submit,/登录状态已变更/);
      return null;
    };
    await h.act(action);
    assert.deepEqual(h.writes(),[]);
    assert.equal(h.state.expandedCourses.kept,true);
    assert.deepEqual(h.notices,[]);
  });

  test(action + " leaves navigation alone and distinguishes archiving from deleting drafts", async t => {
    const h = directoryActionHarness(t), c = h.context, saving = Promise.withResolvers();
    const archive = action === "archive-course", pages = [];
    c.api = (url, options) => {
      assert.equal(url,"/api/courses/kept" + (archive ? "/archive" : ""));
      assert.equal(options.method,archive ? "PUT" : "DELETE");
      if (archive) assert.deepEqual(options.body,{archived:true});
      return saving.promise;
    };
    c.loadPage = async page => pages.push(page);
    const pending = h.act(action);
    h.state.page = "schedule";
    saving.resolve({ ok:true });
    await pending;
    assert.deepEqual(pages,[]);
    assert.equal(h.state.page,"schedule");
    assert.equal(h.state.courses.length,0);
    assert.equal(Boolean(c.studyDrafts.get(h.siblingKey)),archive);
    assert.equal(h.oldCached(),archive);
    assert.deepEqual(h.notices,[]);
  });
}

test("a failed note write leaves the dialog ready for a single explicit retry", async t => {
  const h = directoryActionHarness(t), c = h.context;
  const fields = {docText:{value:"Hello"},docTitle:{value:"Title"}};
  c.$ = id => fields[id];
  c.learningLoop = { refresh() {}, offer() {} };
  let writes = 0;
  c.api = async (url, options) => {
    if (!options) return { documents:[{id:"doc"}] };
    assert.deepEqual(options.body,{title:"Title",text:"Hello",type:"Note"});
    if (++writes === 1) throw Error("write failed");
    return {ok:true};
  };
  await h.act("save-doc");
  assert.equal(writes,1);
  assert.equal(fields.docText.value,"Hello");
  assert.equal(fields.docTitle.value,"Title");
  assert.equal(c.studyCourseActions.saving(),false);
  assert.deepEqual(h.notices,["write failed"]);
  await h.act("save-doc");
  assert.equal(writes,2);
  assert.equal(fields.docText.value,"");
  assert.equal(fields.docTitle.value,"");
  assert.deepEqual(h.state.docs,[{id:"doc"}]);
});

test("manual admin refresh uses the probe result without reading system status twice",async()=>{
  const h = harness();
  h.state.mode="admin"; h.state.page="admin"; h.state.adminSection="system"; h.state.user.role="admin"; h.state.admin={};
  const calls = [], status = {ai:{configured:true}};
  h.context.refreshReleaseQueue=()=>{};
  h.context.api=async path=>{
    calls.push(path);
    if (path === "/api/admin/system-status?probe=1") return status;
    return path === "/api/admin/overview" ? {users:[]} : {};
  };
  const {adminActions} = require("../public/admin-page")({...h.context,isAdmin:()=>h.state.user.role==="admin",getVisit:()=>vm.runInContext("pageLoadGeneration", h.context)});
  await adminActions["admin-refresh"]({dataset:{}});
  assert.deepEqual(calls.filter(path=>path.startsWith("/api/admin/system-status")),["/api/admin/system-status?probe=1"]);
  assert.equal(h.state.status,status);
  assert.equal(calls.filter(path=>path==="/api/admin/overview").length,0);
  assert.equal(calls.filter(path=>path==="/api/admin/storage").length,0);
});

test("a receipt arriving between history prefetch and directory resolution stays with its conversation", async () => {
  for (const outcome of ["accepted", "observed", "rejected", "deleted"]) {
    const directory = "/api/courses/kept/conversations", history = "/api/courses/kept/messages?conversationId=second";
    const h = harness([directory, history]);
    Object.assign(h.state, { page: "study", messages: [], docs: [], uploadFiles: [] });
    vm.runInContext(source.slice(source.indexOf("  function reconcileStudyRows("), source.indexOf("  async function sendStudyChat(")), h.context);
    const key = h.context.studyReplyKey("alice", "kept", "second");
    const user = { role: "user", content: "same", conversationId: "second" };
    const assistant = { role: "assistant", pending: true, conversationId: "second" };
    const reply = { key, user, assistant }, pending = new Map([[key, reply]]);
    h.context.activeStudyReply = () => pending.get(h.context.studyReplyKey());
    const load = h.context.selectConversation("kept", "second");
    const prior = { ...user, id: "prior" };
    const rows = outcome === "observed" ? [prior, { ...user, id: "q" }, { ...assistant, id: "answer", pending: false, content: "final" }] : [prior];
    h.requests.find(r => r.path === history).resolve({ messages: rows });
    await new Promise(resolve => setImmediate(resolve));
    assistant.pending = false;
    if (outcome !== "rejected") {
      reply.started = true;
      user.id = "q";
      Object.assign(assistant, { id: "answer", studyJobId: "job" });
    }
    pending.delete(key);
    h.requests.find(r => r.path === directory).resolve({ conversations: [{ id: outcome === "deleted" ? "default" : "second" }] });
    await load;
    assert.equal(h.state.studyHistoryError, "");
    const expected = outcome === "deleted" ? [] : outcome === "rejected" ? ["prior"] : ["prior", "q", "answer"];
    assert.deepEqual(Array.from(h.state.messages, row => row.id), expected, outcome);
    if (outcome === "observed") assert.equal(h.state.messages.at(-1).content, "final");
    assert.equal(h.requests.filter(r => r.path === history).length, 1);
    h.state.messages = [];
    h.context.restoreStudyHistory();
    assert.deepEqual(Array.from(h.state.messages, row => row.id), expected, outcome);
  }
});

test("notes reads imports once across the two tools renders, and again after refresh, reentry or account change", async t => {
  const path = "/api/note-imports", h = harness([path]), c = h.context;
  const requests = () => h.requests.filter(row => row.path === path);
  const panel = {}, select = {}, tasks = [];
  let mounted;
  const slot = { replaceChildren(node) { mounted = node; node.isConnected = true; } };
  Object.assign(h.state, { tool: "notes", courses: [] });
  Object.assign(c, { setTimeout, clearTimeout, cheatsheetCourses: new Map(), readFiles() {}, officeTools: { supports: tool => ["docs", "sheets", "slides"].includes(tool) },
    document: { addEventListener() {}, getElementById: () => h.state.tool === "notes" ? slot : null },
    buildHost: () => ({ querySelector: field => field === "[data-imports]" ? panel : select }),
    render() {
      if (mounted) mounted.isConnected = false; // The shell replaced the slot.
      tasks.push(c.window.StudyBridgeCourseNotes.mount(c.creativeContext()));
    }
  });
  Object.assign(c.window, { StudyBridgeI18n: c.ui, addEventListener() {} });
  vm.runInContext(source.slice(source.indexOf("  function creativeContext()"), source.indexOf("  const { adminPage,")), c);
  const notes = fs.readFileSync(require.resolve("../public/course-notes"), "utf8");
  vm.runInContext(notes.replace("window.StudyBridgeCourseNotes={mount,openCourse};",
    "build=()=>{host=buildHost()};syncPickers=syncControls=()=>{};window.StudyBridgeCourseNotes={mount,openCourse};"), c);
  await c.loadPage("tools");
  await Promise.all(tasks);
  assert.equal(tasks.length, 2);
  t.diagnostic("Initial note-imports calls: " + requests().length);
  assert.equal(requests().length, 1);
  await c.loadPage("tools"); // Explicit reload while first request is still running.
  assert.equal(requests().length, 2);
  h.state.tool = "docs"; c.render();
  h.state.tool = "notes"; c.render();
  assert.equal(requests().length, 3);
  h.state.user = { id: "bob" }; c.render();
  await Promise.all(tasks);
  assert.equal(requests().length, 4);
  for (const [i, req] of [...requests().entries()].reverse()) {
    req.resolve({ imports: [{ id: String(i), name: i === 3 ? "Bob" : "Alice", state: "ready", courseId: "other" }] });
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.match(panel.innerHTML, /Bob/);
  assert.doesNotMatch(panel.innerHTML, /Alice/);
});
