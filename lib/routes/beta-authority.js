"use strict";
const crypto = require("crypto");
const { normalizeEmail } = require("../security");
const { validEmail } = require("../email-verification");
const { NEXT } = require("./dispatch");

function createBetaAuthorityRoute({
  privateBeta, RELEASE_REVIEW_PATH, sendError, readJson, betaAccountAccess, validReleaseMark,
  writeReleaseMark, sendJson, releaseReviewReport, releaseReviewHeaders, betaSignInCodes
}) {
  return async function route(req, res, url, method) {
    if (!privateBeta && ["/api/internal/beta-role", "/api/internal/beta-sign-in", RELEASE_REVIEW_PATH].includes(url.pathname) && method === "POST") {
      const key = process.env.BETA_ROLE_KEY || "";
      const header = Buffer.from(req.headers.authorization || "");
      const expected = Buffer.from("Bearer " + key);
      if (key.length < 32 || header.length !== expected.length || !crypto.timingSafeEqual(header, expected)) return sendError(res, 403, "Forbidden");
      const releaseReview = url.pathname === RELEASE_REVIEW_PATH;
      const body = await readJson(req, releaseReview ? 65536 : 2048);
      if (releaseReview) {
        const email = normalizeEmail(body?.email);
        if (!validEmail(email) || typeof body?.grant !== "string") return sendError(res, 403, "Forbidden");
        const access = await betaAccountAccess(email);
        if (!access.grant || access.grant !== body.grant) return sendError(res, 403, "Beta access has changed.");
        if (Object.hasOwn(body, "mark")) {
          if (!validReleaseMark(body.mark)) return sendError(res, 400, "Invalid release update.");
          return writeReleaseMark(res, body.mark);
        }
        if (!Array.isArray(body.legacy) || (Object.hasOwn(body, "legacyHiddenIds") && !Array.isArray(body.legacyHiddenIds))) {
          return sendError(res, 400, "Invalid release marks.");
        }
        return sendJson(res, 200, await releaseReviewReport(body.legacy, body.legacyHiddenIds), releaseReviewHeaders);
      }
      if (url.pathname === "/api/internal/beta-sign-in") {
        const identity = betaSignInCodes.redeem(body.code, body.verifier);
        if (!identity) return sendError(res, 403, "Expired beta sign-in.");
        const access = await betaAccountAccess(identity.email);
        if (access.grant !== identity.grant) return sendError(res, 403, "Beta access has changed.");
        return sendJson(res, 200, { email: identity.email, name: identity.name, access }, { "cache-control": "no-store" });
      }
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return sendError(res, 400, "Invalid email");
      return sendJson(res, 200, await betaAccountAccess(email), { "cache-control": "no-store" });
    }
    return NEXT;
  };
}

module.exports = { createBetaAuthorityRoute };
