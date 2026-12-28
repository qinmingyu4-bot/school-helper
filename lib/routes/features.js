"use strict";
const { NEXT } = require("./dispatch");

function createFeatureRoutes({
  currentUser, usage, sendError, handleGrade, serviceHealth, sendJson, schedulePush
}) {
  async function grades(req, res, url) {
    if (url.pathname === "/api/grade-planner" || url.pathname.startsWith("/api/grade-planner/")) {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      usage.identify(auth.user, res);
      return handleGrade(req, res, url.pathname, auth);
    }
    return NEXT;
  }

  async function health(req, res, url) {
    if (url.pathname !== "/api/health") return NEXT;
    const status = await serviceHealth();
    return sendJson(res, status.ok ? 200 : 503, { ...status, schedulePush: schedulePush.health() });
  }

  return { grades, health };
}

module.exports = { createFeatureRoutes };
