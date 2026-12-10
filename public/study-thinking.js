(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeThinking = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const levels = {
    low: { label: "快速" },
    medium: { label: "标准" },
    high: { label: "深入" },
    xhigh: { label: "深度", plusOnly: true },
    max: { label: "极限", plusOnly: true }
  };

  function canUseAdvanced(role, tier) {
    return role === "admin" || role === "co-admin" || tier === "plus" || tier === "pro";
  }

  return { levels, defaultLevel: "medium", highestFreeLevel: "high", canUseAdvanced };
});
