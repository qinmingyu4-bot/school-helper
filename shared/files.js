"use strict";

// Defer each browser-compatible rule until accessed. Node caches its implementation.
module.exports = {
  get uploadLimits() { return require("../public/upload-limits"); },
  get directMessageAttachments() { return require("../public/direct-message-attachments"); }
};
