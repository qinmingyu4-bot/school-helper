"use strict";

// Browser and server use the same implementations. Keep existing public URLs stable.
exports.officeModel = require("../public/office-model");
exports.cheatsheetPrint = require("../public/cheatsheet-print");
exports.gradeLocations = require("../public/grade-locations");
exports.gradePlannerModel = require("../public/grade-planner-model");
exports.courseNotesModel = require("../public/course-notes-model");
