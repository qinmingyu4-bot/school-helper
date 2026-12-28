"use strict";

const { membershipTier } = require("./membership");
const { STEPS, reportWindow, summarize, overview } = require("./usage-analytics");

function createAdminReportsApi({
  db, usage, feedback, aiCosts, alipay, withEffectiveRole, requireUser, requireAdminSession, readJson, sendJson, sendError, feedbackJson
}) {
  async function submit(req, res) {
    const user = await requireUser(req, res);
    if (!user) return;
    if (!feedbackJson(req)) return sendError(res, 403, "请在当前网站提交问题反馈。");
    return sendJson(res, 201, await feedback.submit(user, await readJson(req, 8192), req.headers["user-agent"]));
  }

  async function inbox(req, res, url, issueId) {
    const auth = await requireAdminSession(req, res);
    if (!auth) return;
    if (!issueId) return sendJson(res, 200, await feedback.list(url.searchParams.get("before") || ""));
    let id;
    try { id = decodeURIComponent(issueId); } catch { return sendError(res, 400, "无效的反馈编号。"); }
    if ((req.method || "GET") === "GET") {
      const issue = await feedback.get(id);
      return issue ? sendJson(res, 200, { issue }) : sendError(res, 404, "问题反馈不存在。");
    }
    if (!feedbackJson(req)) return sendError(res, 403, "请在当前网站管理问题反馈。");
    const body = await readJson(req, 2048);
    if (body?.actorId !== auth.user.id) return sendError(res, 409, "登录账号已改变，请重新打开开发者端。");
    return sendJson(res, 200, { issue: await feedback.update(id, body.action, auth.user) });
  }

  async function costs(req, res, url) {
    if (!await requireAdminSession(req, res)) return;
    return sendJson(res, 200, await aiCosts.periodReport(url.searchParams.get("period") || "7"));
  }

  async function report(req, res, url, userId) {
    const auth = await requireAdminSession(req, res);
    if (!auth) return;
    const period = url.searchParams.get("days") ?? "7";
    if (!["7", "30"].includes(period)) return sendError(res, 400, "Choose a 7-day or 30-day range.");
    const window = reportWindow(Number(period), await usage.started());
    const data = await db.usageReport(window.calendar, userId);
    if (!data) return sendError(res, 404, "Account not found.");
    if (!userId) return sendJson(res, 200, overview(data.rows, data.users, window));
    const { user, rows, steps, activity } = data;
    const paidMembershipExpiresAt = await alipay.entitlement(userId);
    const totals = summarize(rows);
    const seen = activity?.userId === userId ? activity.lastSeenAt : null;
    const lastSeenAt = [seen, totals.lastActiveAt].filter(Boolean).sort().at(-1) || null;
    console.info(JSON.stringify({ event: "admin-user-usage-read", actorId: auth.user.id, userId, days: window.days }));
    return sendJson(res, 200, {
      ...window, ...totals, aiCosts: await aiCosts.report(window.from, window.through, userId),
      user: { name: user.name, createdAt: user.createdAt, membershipTier: membershipTier({ ...withEffectiveRole(user), paidMembershipExpiresAt }), lastSeenAt },
      steps: STEPS.map(key => ({ key, at: steps[key] || null })),
      errors: rows.flatMap(row => row.errors).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12)
    });
  }

  return { submit, inbox, costs, report };
}

module.exports = { createAdminReportsApi };
