"use strict";

const crypto = require("crypto");
const mailboxProviders = require("../mailbox-providers");
const { hashToken, parseCookies } = require("../security");
const NEXT = require("./next");

module.exports = function createMailboxRoutes({
  currentUser, db, mailbox, readJson, sendError, sendJson, sendRedirect, usage
}) {
  return async function routeMailbox(req, res, url, method) {
    if (url.pathname.startsWith("/api/mailbox")) {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "请先登录 StudyBridge，再管理邮箱授权。");
      usage.identify(auth.user, res);
      const csrfToken = hashToken(`mailbox:${auth.tokenHash}`);
      const respond = (data, status = 200) => sendJson(res, status, data, { "cache-control": "private, no-store" });
      if (url.pathname === "/api/mailbox" && method === "GET") {
        const before = String(url.searchParams.get("before") || "");
        if (before.length > 200) return sendError(res, 400, "邮件分页位置无效。");
        return respond({ ...await mailbox.status(auth.user.id, before), csrfToken });
      }
      const connection = url.pathname.match(/^\/api\/mailbox\/(gmail|outlook)\/(start|callback|disconnect|sync|analysis)$/);
      if (connection?.[2] === "callback" && method === "GET") {
        const provider = connection[1];
        let result = "failed";
        try {
          const state = mailboxProviders.verifyOAuth(provider, auth, url.searchParams.get("state"), parseCookies(req.headers.cookie));
          if (url.searchParams.has("error")) result = "denied";
          else {
            const code = url.searchParams.get("code");
            if (!code || code.length > 10000) throw new Error("Missing authorization code");
            const transport = mailboxProviders.createProviders();
            const tokens = await transport.exchange(provider, code, state.verifier);
            await mailbox.connect(auth.user.id, provider, tokens, state.timeZone, state.mailboxGeneration);
            result = "connected";
          }
        } catch { /* Provider details and credentials never appear in redirects/logs. */ }
        return sendRedirect(res, `/app?page=email&mailbox=${result}`, { "set-cookie": mailboxProviders.oauthCookie(provider, ""), "cache-control": "no-store", "referrer-policy": "no-referrer" });
      }
      if (method === "POST") {
        const supplied = String(req.headers["x-csrf-token"] || "");
        if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || !/^[a-f0-9]{64}$/.test(supplied)
          || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken))) return sendError(res, 403, "请重新打开邮箱助手或设置后再试。");
        const body = await readJson(req);
        if (!body || typeof body !== "object" || Array.isArray(body)) return sendError(res, 400, "邮箱操作格式无效。");
        if (body.userId !== auth.user.id) return sendError(res, 409, "登录账号已改变，请重新打开邮箱助手。");
        if (connection) {
          const [, provider, action] = connection;
          if (action === "start") {
            if (body.consent !== true) return sendError(res, 400, "请先同意连接邮箱并授予读取权限。");
            const current = await db.getMailbox(auth.user.id, provider);
            const oauth = mailboxProviders.startOAuth(provider, { ...auth, mailboxGeneration: current?.bindingVersion || current?.generation || null }, body.timeZone || "UTC");
            res.setHeader("set-cookie", oauth.cookie);
            return respond({ url: oauth.url });
          }
          if (action === "analysis") return respond({ connection: await mailbox.setAnalysisEnabled(auth.user.id, provider, body.enabled) });
          if (action === "disconnect") { await mailbox.disconnect(auth.user.id, provider); return respond({ ok: true }); }
          if (action === "sync") { return respond({ connection: await mailbox.requestSync(auth.user.id, provider) }, 202); }
        }
        const draft = url.pathname.match(/^\/api\/mailbox\/drafts\/([^/]+)\/resolve$/);
        if (draft) {
          let id;
          try { id = decodeURIComponent(draft[1]); } catch { return sendError(res, 400, "邮件事项无效。"); }
          if (id.length > 200) return sendError(res, 400, "邮件事项无效。");
          return respond(await mailbox.resolve(auth.user.id, id, body));
        }
      }
      return sendError(res, 404, "邮箱操作不存在。");
    }

    return NEXT;
  };
};
