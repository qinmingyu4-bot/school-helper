"use strict";

// Defer each browser-compatible rule until accessed. Node caches its implementation.
module.exports = {
  get scheduleImport() { return require("../public/schedule-import"); },
  get scheduleManagement() { return require("../public/schedule-management"); },
  get dailyChecklist() { return require("../public/daily-checklist"); },
  get schoolAutocomplete() { return require("../public/school-autocomplete"); }
};
