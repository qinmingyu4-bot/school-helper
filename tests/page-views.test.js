const { test } = require("node:test");
const assert = require("node:assert/strict");
const ui = require("../public/i18n");
const common = { ui, esc: value => String(value).replaceAll("<", "&lt;"), pageHeader: () => "", headerDailyEntry: () => "<button>daily</button>" };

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
    ...common, state, initials: String, listDraft: "", profile: () => ({}),
    dmAttachments: { files: () => [] },
    classmatePendingMessages: new Map([[JSON.stringify(["me", "a"]),
      { content: "pending-a", mine: true, pending: true, attachmentPreview: "preview-a" }]])
  };
  const { classmatesPage } = require("../public/classmates-page")(deps);
  assert.doesNotMatch(classmatesPage(), /class="request-box" open/);
  deps.requestsOpen = true;
  deps.listDraft = "TestID";
  assert.match(classmatesPage(), /value="TestID"/);
  assert.match(classmatesPage(), /class="request-box" open/);
  state.classmateChatOpen = true;
  assert.match(classmatesPage(), /<button>daily<\/button>/);
  state.classmateProfileOpen = true;
  assert.match(classmatesPage(), /<button>daily<\/button>/);
  state.classmateProfileOpen = false;
  assert.match(classmatesPage(), /pending-a.*preview-a[\s\S]+draft-a/);
  state.activeClassmateId = "b";
  assert.doesNotMatch(classmatesPage(), /pending-a|preview-a|draft-a/);
  assert.match(classmatesPage(), /draft-b/);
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
  assert.match(adminPage(), /id="adminUsersTitle"/);
  assert.match(adminPage(), /id="inviteRole"/);
  assert.match(adminPage(), /queue-view[\s\S]+usage-view/);
});
