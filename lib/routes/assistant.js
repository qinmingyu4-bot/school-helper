"use strict";
const { NEXT } = require("./dispatch");

function createAssistantRoute({
  requireUser, creative, aiUsage, alipay, sendJson, sendError, productHelp, readJson
}) {
  return async function route(req, res, url, method) {
    if (req.url.split("?")[0] === "/api/me/ai-usage" && req.method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      await creative.reconcile(user.id);
      const usage = await aiUsage.status(user.id);
      const payment = usage.unlimited ? null : await alipay.status(user.id).catch(() => null);
      return sendJson(res, 200, { usage: { ...usage, canUpgrade: usage.tier === "standard" && Boolean(payment?.canCheckout && payment.realCharges),
        upgradePrice: { currency: "CAD", amount: payment?.passes?.plans?.find((plan) => plan.id === "month")?.amount || 1999, days: 30 } } }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/product-help" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || req.headers["sec-fetch-site"] === "cross-site") return sendError(res, 403, "Please use StudyBridge / 请在本站使用帮助。");
      const body = await readJson(req, 32768);
      try {
        return sendJson(res, 200, await productHelp(user.id, body), { "cache-control": "private, no-store" });
      } catch (error) { return sendError(res, error.status || 503, error.message); }
    }
    return NEXT;
  };
}

module.exports = { createAssistantRoute };
