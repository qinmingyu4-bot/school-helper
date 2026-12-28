"use strict";

// Defer each browser-compatible rule until accessed. Node caches its implementation.
module.exports = {
  get feedbackContext() { return require("../public/feedback-context"); },
  get appearance() { return require("../public/appearance"); },
  get markdown() { return require("../public/markdown"); },
  get sampleCourseContent() { return require("../public/sample-course-content"); }
};
