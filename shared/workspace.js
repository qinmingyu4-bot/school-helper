"use strict";

// Defer each browser-compatible rule until accessed. Node caches its implementation.
module.exports = {
  get officeModel() { return require("../public/office-model"); },
  get cheatsheetPrint() { return require("../public/cheatsheet-print"); },
  get gradeLocations() { return require("../public/grade-locations"); },
  get gradePlannerModel() { return require("../public/grade-planner-model"); },
  get courseNotesModel() { return require("../public/course-notes-model"); }
};
