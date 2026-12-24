"use strict";

const crypto = require("crypto");
const { hashToken } = require("../security");
const { isAdminRole } = require("../membership");
const NEXT = require("./next");

module.exports = function createBillingRoutes({
  aiUsage, alipay, billing, creative, currentUser, productHelp, readJson, requireUser, sendError, sendJson
}) {
  return async function routeBilling(req, res, url, method) {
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

    if (["/api/billing/webhook", "/api/billing/alipay/webhook"].includes(url.pathname) && method === "POST") {
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 256 * 1024) return sendError(res, 413, "订阅通知过大。");
        chunks.push(chunk);
      }
      const provider = url.pathname === "/api/billing/alipay/webhook" ? alipay : billing;
      return sendJson(res, 200, await provider.webhook(Buffer.concat(chunks), req.headers["stripe-signature"]), { "cache-control": "no-store" });
    }
    if (url.pathname === "/api/billing" || url.pathname.startsWith("/api/billing/")) {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "登录已过期，请重新登录。");
      if (method === "POST" && isAdminRole(auth.user.role) &&
          ["/api/billing/checkout", "/api/billing/pass-checkout", "/api/billing/alipay/checkout"].includes(url.pathname)) {
        return sendError(res, 403, "管理员和 Co-admin 无需购买会员。");
      }
      const csrfToken = hashToken(`billing:${auth.tokenHash}`);
      const respond = (value) => sendJson(res, 200, value, { "cache-control": "private, no-store" });
      if (url.pathname === "/api/billing/alipay" && method === "GET") return respond({ alipay: { ...await alipay.status(auth.user.id), csrfToken } });
      if (url.pathname.startsWith("/api/billing/alipay/")) {
        const action = url.pathname.slice("/api/billing/alipay/".length);
        if (method !== "POST" || !["checkout", "refresh", "cancel"].includes(action)) return sendError(res, 404, "支付宝操作不存在。");
        const supplied = String(req.headers["x-csrf-token"] || "");
        if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || !/^[a-f0-9]{64}$/.test(supplied) ||
            !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken)) || req.headers.origin && req.headers.origin !== alipay.origin) return sendError(res, 403, "请重新打开当前网站的付款设置。");
        const body = await readJson(req, 4096);
        if (body.userId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请重新打开设置。");
        if (action === "checkout") return respond(await alipay.checkout(auth.user, body));
        if (Object.keys(body).some((key) => key !== "userId")) return sendError(res, 400, "支付宝操作格式无效。");
        const value = action === "refresh" ? await alipay.refresh(auth.user.id) : await alipay.cancel(auth.user.id);
        return respond({ alipay: { ...value, csrfToken } });
      }
      if (url.pathname === "/api/billing" && method === "GET") return respond({ billing: { ...await billing.status(auth.user.id), csrfToken } });
      const action = url.pathname.slice("/api/billing/".length);
      if (method !== "POST" || !["checkout", "pass-checkout", "pass-cancel", "portal", "refresh", "cancel", "resume"].includes(action)) return sendError(res, 404, "订阅操作不存在。");
      const supplied = String(req.headers["x-csrf-token"] || "");
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || !/^[a-f0-9]{64}$/.test(supplied) ||
          !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken))) return sendError(res, 403, "请重新打开订阅设置后再试。");
      const origin = req.headers.origin;
      if (origin && origin !== billing.origin) return sendError(res, 403, "请在当前网站操作订阅。");
      const body = await readJson(req, 4096);
      if (body.userId !== auth.user.id) return sendError(res, 409, "登录账号已变更，请重新打开设置。");
      if (action === "checkout") return respond(await billing.checkout(auth.user, body));
      if (action === "pass-checkout") return respond(await billing.passCheckout(auth.user, body));
      if (Object.keys(body).some((key) => key !== "userId")) return sendError(res, 400, "订阅操作格式无效。");
      if (action === "portal") return respond(await billing.portal(auth.user.id));
      const value = action === "pass-cancel" ? await billing.passCancel(auth.user.id) : action === "refresh" ? await billing.refresh(auth.user.id) : await billing.changeRenewal(auth.user.id, action === "cancel");
      return respond({ billing: { ...value, csrfToken } });
    }

    return NEXT;
  };
};
