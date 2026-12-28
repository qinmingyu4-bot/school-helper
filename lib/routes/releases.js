"use strict";
const { hashToken } = require("../security");
const { NEXT } = require("./dispatch");

function createReleasesRoute({
  privateBeta, sendJson, releaseInventory, teamWorkspace, requireAdminSession, sendError, feedbackJson,
  readJson, validReleaseMark, hostedBeta, mainReleaseReview, writeReleaseMark, releaseReviewHeaders,
  releaseReviewReport
}) {
  return async function route(req, res, url, method) {
    if (url.pathname === "/api/release-inventory" && method === "GET" && !privateBeta) {
      return sendJson(res, 200, releaseInventory.shipped());
    }
    if (url.pathname === "/api/admin/team") return teamWorkspace.handle(req, res, url, method);
    if (url.pathname === "/api/admin/release-queue" && (method === "GET" || method === "PUT")) {
      const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
      if (!auth) return;
      if (!await teamWorkspace.allowed(auth.user, "releases") ||
          method === "PUT" && !await teamWorkspace.allowed(auth.user, "accept")) {
        return sendError(res, 403, "Release review is unavailable.");
      }
      const csrfToken = hashToken("release-acceptance:" + auth.tokenHash);
      let mark;
      if (method === "PUT") {
        if (!feedbackJson(req) || req.headers["x-csrf-token"] !== csrfToken) return sendError(res, 403, "Refresh the release queue.");
        mark = await readJson(req, 2048);
        if (!validReleaseMark(mark)) return sendError(res, 400, "Invalid release update.");
      }
      if (hostedBeta) {
        let result;
        try { result = await mainReleaseReview(req, mark); }
        catch { return sendError(res, 503, "Main-site release review unavailable."); }
        if (result.fallback) return writeReleaseMark(res, mark, result.fallback);
        if (!mark && result.data.pending?.length) result.data.csrfToken = csrfToken;
        return sendJson(res, result.status, result.data, releaseReviewHeaders);
      }
      if (mark) return writeReleaseMark(res, mark);
      const report = await releaseReviewReport();
      if (report.pending?.length) report.csrfToken = csrfToken;
      return sendJson(res, 200, report, releaseReviewHeaders);
    }
    return NEXT;
  };
}

module.exports = { createReleasesRoute };
