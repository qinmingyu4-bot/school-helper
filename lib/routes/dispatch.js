"use strict";

// Only an explicit miss can reach a second owner. A redirect, a rejection
// or an open response stream may all return undefined.
const NEXT = Symbol("unmatched route");
function firstMatch(primary, fallback) {
  return async (req, res, url, method) => {
    const result = await primary(req, res, url, method);
    return result === NEXT ? fallback(req, res, url, method) : result;
  };
}

// Index once at startup. Domain handlers retain their own method, ownership
// and payload checks. A miss never searches an unrelated namespace.
function createApiDispatcher({
  grades, assistant, billing, office, creative, releases, health, auth, account,
  mailbox, community, admin, betaAuthority, classmates, schedule, lectureCaption, courses
}) {
  const groups = new Map([
    ["grade-planner", grades], ["product-help", assistant], ["billing", billing],
    ["office", office], ["creative", creative], ["release-inventory", releases],
    ["health", health], ["auth", auth], ["me", account], ["push", account],
    ["community", community], ["feedback", admin], ["admin", admin],
    ["internal", betaAuthority], ["classmates", classmates], ["classmate-requests", classmates],
    ["courses", courses], ["course-materials", courses], ["note-imports", courses], ["note-import", courses]
  ]);
  const adminRelease = firstMatch(releases, admin);
  const peerImage = firstMatch(account, classmates);
  function select(path, method) {
    if (!path.startsWith("/api/")) return;
    if (path === "/api/me/ai-usage") return assistant;
    if (path === "/api/admin/team" || path === "/api/admin/release-queue") return adminRelease;
    if (path.startsWith("/api/classmates/") && path.includes("/profile-images/")) return peerImage;
    if (path === "/api/study/lecture-caption" && method === "POST") return lectureCaption;
    if (path === "/api/study/transcribe" || path.startsWith("/api/schedule/")) return schedule;
    // Keep the existing mailbox API's prefix and error behavior.
    if (path.startsWith("/api/mailbox")) return mailbox;
    const handler = groups.get(path.slice(5).split("/", 1)[0]);
    // Historical note-import item URLs are case-insensitive. Keep other APIs exact.
    if (!handler && /^\/api\/note-imports\//i.test(path)) return courses;
    return handler;
  }
  return (req, res, url, method) => {
    const route = select(url.pathname, method);
    return route ? route(req, res, url, method) : NEXT;
  };
}

module.exports = { NEXT, firstMatch, createApiDispatcher };
