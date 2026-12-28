"use strict";

// Defer each browser-compatible rule until accessed. Node caches its implementation.
module.exports = {
  get chatSpaces() { return require("../public/chat-spaces"); },
  get chatStream() { return require("../public/chat-stream"); },
  get courseConversations() { return require("../public/course-conversations"); },
  get studyFormulas() { return require("../public/study-formulas"); },
  get studyModes() { return require("../public/study-modes"); },
  get studySourceLinks() { return require("../public/study-source-links"); },
  get studyThinking() { return require("../public/study-thinking"); },
  get learningStyle() { return require("../public/learning-style"); }
};
