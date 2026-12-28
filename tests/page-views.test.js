const { test } = require("node:test");
const assert = require("node:assert/strict");
const ui = require("../public/i18n");
const common = { ui, esc: value => String(value).replaceAll("<", "&lt;"), pageHeader: () => "" };

test("calendar and checklist share current drafts and live cancellation state", () => {
  const state = {
    scheduleManualDraft: { title: "<exam>" }, scheduleQuickText: "meeting",
    scheduleDrafts: [], scheduleVoicePhase: "idle", scheduleUploadFile: { name: "notes.pdf" }
  };
  const deps = {
    ...common, state, dailyChecklist: { entry: () => "", render: () => "checklist-only" },
    scheduleCalendarView: { renderParts: () => ({ calendar: "", agenda: "" }), courseManagementHtml: () => "" },
    scheduleMonthModel: () => ({ month: "2026-12", selectedDate: "2026-12-15" }),
    scheduleVoiceRecorder: { supported: false }, scheduleClockSignature: model => model.selectedDate
  };
  const { schedulePage } = require("../public/schedule-page")(deps);
  const initial = schedulePage();
  assert.match(initial, /&lt;exam>/);
  assert.match(initial, /data-action="cancel-schedule-parse" hidden/);
  assert.equal(state.scheduleClockSignature, "2026-12-15");
  state.scheduleImportBusy = true;
  deps.quickPending = true;
  assert.doesNotMatch(schedulePage(), /data-action="cancel-schedule-parse" hidden/);
  assert.match(schedulePage(), /data-action="remove-schedule-file"[^>]*disabled/);
  deps.quickPending = false;
  deps.extracting = true;
  assert.doesNotMatch(schedulePage(), /data-action="remove-schedule-file"[^>]*disabled/);
  state.dailyView = "today";
  assert.match(schedulePage(), /checklist-only/);
  assert.equal(state.scheduleQuickText, "meeting");
});

test("classmates reads the current request form and keeps pending messages in their own chat", () => {
  const state = {
    user: { id: "me" }, activeClassmateId: "a", directMessages: [],
    directMessageDrafts: { a: "draft-a", b: "draft-b" },
    classmates: { classmates: ["a", "b"].map(id => ({ id, peer: { name: id } })) }
  };
  const deps = {
    ...common, state, initials: String, profile: () => ({}),
    dmAttachments: { files: () => [] },
    classmatePendingMessages: new Map([[JSON.stringify(["me", "a"]),
      { content: "pending-a", mine: true, pending: true, attachmentPreview: "preview-a" }]])
  };
  const input = { value: "" }, box = { open: false };
  deps.$ = () => input;
  deps.root = { querySelector: () => box };
  const { classmatesPage, captureClassmateList } = require("../public/classmates-page")(deps);
  assert.doesNotMatch(classmatesPage(), /class="request-box" open/);
  box.open = true;
  input.value = "TestID";
  captureClassmateList();
  assert.match(classmatesPage(), /value="TestID"/);
  assert.match(classmatesPage(), /class="request-box" open/);
  state.classmateChatOpen = true;
  assert.match(classmatesPage(), /pending-a.*preview-a[\s\S]+draft-a/);
  state.activeClassmateId = "b";
  assert.doesNotMatch(classmatesPage(), /pending-a|preview-a|draft-a/);
  assert.match(classmatesPage(), /draft-b/);
  state.user = { id: "other" };
  state.classmateChatOpen = false;
  captureClassmateList();
  assert.doesNotMatch(classmatesPage(), /TestID|class="request-box" open/);
});

test("tools route keeps the file library, editor, generation and notes mounts separate", () => {
  const state = { tool: "notes" };
  const { toolsPage, toolsWorkspaceHtml } = require("../public/tools-page")({
    ...common, state, officeLibrary: { html: () => "library-view" },
    officeTools: { supports: tool => tool === "docs", html: tool => "editor-" + tool },
    creativeContext: () => state.tool, creativeTools: { videoEnabled: () => false, html: tool => "generate-" + tool }
  });
  assert.match(toolsPage(), /id="courseNotesSlot"/);
  assert.doesNotMatch(toolsPage(), /data-tool="video"/);
  state.tool = "docs";
  state.toolView = "library";
  assert.match(toolsWorkspaceHtml(), /library-view/);
  assert.doesNotMatch(toolsWorkspaceHtml(), /editor-docs/);
  state.toolView = "edit";
  assert.match(toolsWorkspaceHtml(), /office-view-library[\s\S]+editor-docs/);
  state.toolView = "generate";
  assert.match(toolsWorkspaceHtml(), /generate-docs/);
  state.tool = "cheatsheet";
  assert.match(toolsPage(), /generate-cheatsheet/);
});

test("the same console view rechecks access on each render without losing the release queue", () => {
  const state = { user: { role: "co-admin" }, admin: { quota: { remaining: 1, limit: 3 } } };
  const { adminPage } = require("../public/admin-page")({
    ...common, state, isAdmin: () => state.user.role === "admin",
    adminUsage: { html: () => "usage-view" }, feedbackView: { html: () => "feedback-view" },
    releaseQueueHtml: () => "queue-view"
  });
  assert.match(adminPage(), /queue-view/);
  assert.doesNotMatch(adminPage(), /usage-view|id="inviteRole"|id="adminUsersTitle"/);
  state.user.role = "admin";
  assert.match(adminPage(), /data-audience="overview"/);
  assert.doesNotMatch(adminPage(), /id="adminUsersTitle"|id="inviteRole"|usage-view|queue-view/);
  state.adminSection = "users";
  assert.match(adminPage(), /id="adminUsersTitle"/);
  assert.doesNotMatch(adminPage(), /id="inviteRole"/);
  for (const section of ["gifts", "invites"]) {
    state.adminSection = section;
    assert.match(adminPage(), /id="giftRecipient"/);
    assert.doesNotMatch(adminPage(), /inviteRole|邀请码/);
  }
  state.adminSection = "releases";
  assert.match(adminPage(), /queue-view/);
  state.adminSection = "usage";
  assert.match(adminPage(), /usage-view/);
});

test("pending file cleanup batches are visible only to the creator on a reporting local store", () => {
  const database = {mode:"local", ready:true, pendingFileCleanups:7};
  const state = {user:{role:"admin"}, admin:{}, adminSection:"system", status:{database}};
  const {adminPage} = require("../public/admin-page")({
    ...common, state, isAdmin:() => state.user.role === "admin", formatDate:() => "",
    adminUsage:{html:() => ""}, feedbackView:{html:() => ""}, releaseQueueHtml:() => ""
  });
  const label = /待清理文件批次\s*7/;
  assert.match(adminPage(), label);
  state.user.role = "co-admin";
  assert.doesNotMatch(adminPage(), label);
  state.user.role = "admin";
  database.mode = "dynamodb";
  assert.doesNotMatch(adminPage(), label);
  database.mode = "local";
  for (const count of [0, undefined, -1, 0.1, "7"]) {
    database.pendingFileCleanups = count;
    assert.doesNotMatch(adminPage(), /待清理文件批次/);
  }
  database.pendingFileCleanups = 7;
  const language = ui.getLanguage();
  try {
    ui.setLanguage("en");
    assert.match(adminPage(), /Pending file cleanup batches\s*7/);
  } finally { ui.setLanguage(language); }
});
