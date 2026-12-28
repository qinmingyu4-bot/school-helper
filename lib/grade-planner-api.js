"use strict";
const crypto = require("node:crypto");

function courseIdOf(segment) {
  try { return decodeURIComponent(segment); }
  catch { throw Object.assign(new Error("课程编号无效。"), {statusCode:400}); }
}

// Only the authenticated session supplies the owner. Keep token, origin and
// course checks ahead of every write or chargeable recognition request.
function createGradeApi({grades, db, aiUsage, readJson, sendJson, sendError, appBaseUrl, hashToken}) {
  return async function handleGrade(req, res, pathname, auth) {
    const userId = auth.user.id, csrfToken = hashToken(`grades:${auth.tokenHash}`);
    if (req.method === "GET") {
      if (pathname === "/api/grade-planner") {
        return sendJson(res, 200, { ...await grades.read(userId), csrfToken, userId });
      }
      const read = pathname.match(/^\/api\/grade-planner\/([^/]+)\/(locations|materials)$/);
      if (read) return sendJson(res, 200, await grades[read[2]](userId, courseIdOf(read[1])));
    }
    const supplied = String(req.headers["x-csrf-token"] || "");
    if (!/^[a-f0-9]{64}$/.test(supplied) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken))
      || req.headers.origin && req.headers.origin !== new URL(appBaseUrl(req)).origin) {
      return sendError(res, 403, "请重新打开成绩页面后再试。");
    }
    const write = pathname.match(/^\/api\/grade-planner\/([^/]+)(?:\/(recognize|extract-materials))?$/);
    if (!write) return sendError(res, 404, "成绩操作不存在。");
    const courseId = courseIdOf(write[1]);
    if (!await db.getCourse(userId, courseId)) return sendError(res, 404, "课程不存在。");
    if (!write[2] && req.method === "PUT") {
      const plan = await db.saveGradePlan(userId, courseId, await readJson(req, 300000));
      return sendJson(res, 200, { plan });
    }
    if (!write[2] || req.method !== "POST") return sendError(res, 405, "不支持此操作。");
    const extract = write[2] === "extract-materials";
    const body = await readJson(req, extract ? 16000 : 12 * 1024 * 1024);
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 90000);
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await aiUsage.run(userId, () => extract
        ? grades.extractMaterials(userId, courseId, body, controller.signal)
        : grades.recognize(userId, courseId, body, controller.signal));
      return sendJson(res, 200, result);
    } finally { clearTimeout(timeout); }
  };
}
module.exports = {createGradeApi};
