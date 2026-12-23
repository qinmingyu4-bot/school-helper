"use strict";

const releaseInventory = require("../release-queue");
const { hashToken } = require("../security");
const NEXT = require("./next");

module.exports = function createReleasesRoutes({
  feedbackJson, hostedBeta, mainReleaseReview, privateBeta, readJson, releaseReviewHeaders,
  releaseReviewReport, requireAdminSession, schedulePush, sendError, sendJson, serviceHealth,
  validReleaseMark, writeReleaseMark
}) {
  return async function routeReleases(req, res, url, method) {
    if (url.pathname === "/api/release-inventory" && method === "GET" && !privateBeta) {
      return sendJson(res, 200, releaseInventory.shipped());
    }
    if (url.pathname === "/api/admin/release-queue" && (method === "GET" || method === "PUT")) {
      const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
      if (!auth) return;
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
    if (url.pathname === "/api/health") {
      const health = await serviceHealth();
      return sendJson(res, health.ok ? 200 : 503, { ...health, schedulePush: schedulePush.health() });
    }

    return NEXT;
  };
};
