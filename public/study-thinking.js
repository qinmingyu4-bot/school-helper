(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeThinking = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const levels = {
    low: { label: "快速", maxOutputTokens: 4096 },
    medium: { label: "标准", maxOutputTokens: 8192 },
    high: { label: "深入", maxOutputTokens: 10240 },
    xhigh: { label: "深度", maxOutputTokens: 12288, plusOnly: true },
    max: { label: "极限", maxOutputTokens: 16384, plusOnly: true }
  };

  function canUseAdvanced(role, tier) {
    return role === "admin" || role === "co-admin" || tier === "plus" || tier === "pro";
  }

  return { levels, defaultLevel: "medium", highestFreeLevel: "high", canUseAdvanced };
});
