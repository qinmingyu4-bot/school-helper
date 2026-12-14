const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildDesktopPreview } = require("../scripts/desktop-notes-preview.cjs");

test("the classroom preview renders its editor inside the current tools and schedule navigation", () => {
  const root = path.resolve(__dirname, "..");
  const comparison = fs.readFileSync(path.join(root, "previews/StudyBridge_Compact_Notes.html"), "utf8");
  const html = buildDesktopPreview(root, comparison);
  for (const selector of ['data-page="tools"', 'data-page="schedule"', 'id="courseNotesSlot"']) {
    assert.ok(html.includes(selector), "Preview is missing " + selector);
  }
  assert.ok(html.includes('data-action="daily-study-open"'), "Checklist entry missing from the tools preview");
});
