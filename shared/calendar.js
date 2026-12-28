"use strict";

// Browser and server use the same implementations. Keep existing public URLs stable.
exports.scheduleImport = require("../public/schedule-import");
exports.scheduleManagement = require("../public/schedule-management");
exports.dailyChecklist = require("../public/daily-checklist");
exports.schoolAutocomplete = require("../public/school-autocomplete");
