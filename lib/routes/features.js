"use strict";
const { NEXT } = require("./dispatch");

// These features already have dedicated API modules. Keep namespace matching
// here and continue to let those modules own their request and auth contracts.
function createFeatureRoutes({
  currentUser, usage, sendError, handleGrade, handleCreative, serviceHealth, sendJson,
  schedulePush, handleMailbox, handleCommunity, handleClassmates, lectureCaption, handleSchedule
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

  async function creative(req, res, url, method) {
    if (url.pathname === "/api/creative" || url.pathname.startsWith("/api/creative/")) {
      return handleCreative(req, res, url, method);
    }
    return NEXT;
  }

  async function health(req, res, url) {
    if (url.pathname !== "/api/health") return NEXT;
    const status = await serviceHealth();
    return sendJson(res, status.ok ? 200 : 503, { ...status, schedulePush: schedulePush.health() });
  }

  function communication(req, res, url, method) {
    if (url.pathname.startsWith("/api/mailbox")) return handleMailbox(req, res, url, method);
    if (url.pathname === "/api/community" || url.pathname.startsWith("/api/community/")) {
      return handleCommunity(req, res, url, method);
    }
    return NEXT;
  }

  function classroom(req, res, url, method) {
    if (/^\/api\/(?:classmates|classmate-requests)(?:\/|$)/.test(url.pathname)) {
      return handleClassmates(req, res, url, method);
    }

    if (method === "POST" && url.pathname === "/api/study/lecture-caption") return lectureCaption(req, res);

    if (url.pathname.startsWith("/api/schedule/") || url.pathname === "/api/study/transcribe") {
      return handleSchedule(req, res, url, method);
    }
    return NEXT;
  }

  return { grades, creative, health, communication, classroom };
}

module.exports = { createFeatureRoutes };
