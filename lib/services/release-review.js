"use strict";


function createReleaseReview({
  inspectReleaseQueue, db, sendError, sendJson
}) {
  const RELEASE_REVIEW_PATH = "/api/internal/beta-release-review";
  const releaseReviewHeaders = { "cache-control": "private, no-store" };

  function validReleaseMark(mark) {
    if (typeof mark?.id !== "string" || typeof mark.revision !== "string") return false;
    return Object.hasOwn(mark, "hidden")
      ? typeof mark.hidden === "boolean" && !Object.hasOwn(mark, "accepted")
      : typeof mark.accepted === "boolean";
  }

  async function releaseReviewReport(legacy = [], legacyHiddenIds = []) {
    const report = await inspectReleaseQueue();
    if (!report.pending?.length) return report;
    const previousMarks = new Set(legacy);
    const previousHidden = new Set(legacyHiddenIds);
    const [acceptedRevisions, hiddenIds] = await Promise.all([
      db.acceptedReleaseRevisions(report.pending.map(row => row.revision).filter(revision => previousMarks.has(revision))),
      db.hiddenReleaseIds(report.pending.map(row => row.id).filter(id => previousHidden.has(id)))
    ]);
    const accepted = new Set(acceptedRevisions), hidden = new Set(hiddenIds);
    return { ...report, pending: report.pending.map(row => ({
      ...row, accepted: accepted.has(row.revision), hidden: hidden.has(row.id)
    })) };
  }

  async function writeReleaseMark(res, mark, report) {
    report ||= await inspectReleaseQueue();
    if (report.unavailable) return sendError(res, 503, "Release inventory unavailable.");
    if (!report.pending?.some(row => row.id === mark.id && row.revision === mark.revision)) {
      return sendError(res, 409, "The pending update changed. Refresh the release queue.");
    }
    if (Object.hasOwn(mark, "hidden")) {
      await db.setReleaseHidden(mark.id, mark.hidden);
      return sendJson(res, 200, { hidden: mark.hidden }, releaseReviewHeaders);
    }
    await db.setReleaseAcceptance(mark.revision, mark.accepted);
    return sendJson(res, 200, { accepted: mark.accepted }, releaseReviewHeaders);
  }

  async function mainReleaseReview(req, mark) {
    let payload = { mark };
    if (!mark) {
      const [legacy, legacyHiddenIds] = await Promise.all([db.acceptedReleaseRevisions(), db.hiddenReleaseIds()]);
      payload = { legacy, legacyHiddenIds };
    }
    const response = await fetch(new URL(RELEASE_REVIEW_PATH, process.env.BETA_ROLE_ORIGIN), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + process.env.BETA_ROLE_KEY },
      body: JSON.stringify({ email: req.betaEmail, grant: req.betaAccess.grant, ...payload }),
      redirect: "error", signal: AbortSignal.timeout(4500)
    });
    if (response.ok) {
      const data = await response.json();
      const legacyVisibility = !mark && data.pending?.some(row => typeof row.hidden !== "boolean");
      if (legacyVisibility) {
        const hidden = new Set(payload.legacyHiddenIds);
        data.pending = data.pending.map(row => ({ ...row, hidden: row.hidden ?? hidden.has(row.id) }));
      }
      return { status: 200, data, legacyVisibility };
    }
    if (response.status === 409 || response.status === 403) return { status: response.status, data: await response.json() };
    if (response.status === 400 && mark && Object.hasOwn(mark, "hidden") &&
        (await response.json()).error === "Invalid acceptance mark.") {
      // The older main site still authorizes the reviewer and supplies the current queue.
      const current = await mainReleaseReview(req);
      if (current.status !== 200) return current;
      if (current.legacyVisibility || current.data.unavailable) return { fallback: current.data };
      return { status: 409, data: { error: "The pending update changed. Refresh the release queue." } };
    }
    throw new Error("Main-site release review unavailable");
  }

  return {
    validReleaseMark, mainReleaseReview, writeReleaseMark, releaseReviewHeaders, releaseReviewReport,
    RELEASE_REVIEW_PATH
  };
}

module.exports = { createReleaseReview };
