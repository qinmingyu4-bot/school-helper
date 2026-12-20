"use strict";

const oauth = require("./wechat-login");
const { normalizeEmail, createId, createSessionToken, hashToken, sessionCookie, returningBrowserCookie, SESSION_TTL_MS } = require("./security");
const { validEmail } = require("./email-verification");

function shareFragment(share) {
  if (!share || !/^office_[\w-]{1,80}$/.test(share.id) || !/^[\w-]{1,120}$/.test(share.ownerId) ||
    !["docs", "sheets", "slides"].includes(share.kind) || !/^[a-f0-9]{64}$/.test(share.token)) return "";
  return "#" + new URLSearchParams({ office: share.id, owner: share.ownerId, kind: share.kind, token: share.token });
}

function returnPath(input) {
  const query = new URLSearchParams();
  for (const key of ["page", "section", "scheduleItem", "classmateChat"]) {
    const value = input?.[key];
    if (typeof value === "string" && /^[\w-]{1,160}$/.test(value)) query.set(key, value);
  }
  if (input?.continue === "testing_server") return "/testing_server";
  return query.size ? "/app?" + query : "/app";
}

function wechatRoutes({ db, currentUser, accountSecurity, readJson, sendJson, sendError, sendRedirect, issueEmailCode, verifyEmailCode, hashPassword, validateInvite, signupRole }) {
  const emailLimits = require("./login-attempts").createLoginAttempts();
  return async function route(req, res, url) {
    const config = oauth.configuration(req);
    const callback = url.pathname === "/api/auth/wechat/callback";
    const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
    if (callback && req.method === "GET") {
      let details;
      let destination = "/login";
      const cookies = [oauth.clear()];
      try {
        if (!config) throw new Error("当前浏览器的微信登录尚未配置。");
        details = oauth.verify(config, url.searchParams.get("state"), req.headers.cookie);
        if (!["login", "bind", "reauth"].includes(details.mode)) throw new Error("微信授权已过期，请重新开始。");
        const auth = await currentUser(req);
        if ((auth?.tokenHash || "") !== details.session) throw new Error("登录账号已变更，请重新打开设置。");
        const key = await oauth.identity(config, url.searchParams.get("code"));
        let user = await db.findUserByWechat(key);
        if (details.mode === "bind") {
          if (!auth || (user && user.id !== auth.user.id)) throw new Error("微信已绑定账号，请使用原登录方式。");
          if (!user) await db.bindLoginIdentity(auth.user.id, "wechatKey", key);
          destination = "/app?wechatSettings=bound";
        } else {
          if (details.mode === "reauth" && (!auth || user?.id !== auth.user.id)) throw new Error("请使用当前账号绑定的微信。");
          if (req.betaEmail && user?.email !== req.betaEmail) throw new Error("请先使用内测账号登录并绑定微信。");
          if (!user) {
            const grant = await validateInvite(details.inviteCode, "");
            try {
              user = await db.createUser({ id: createId("user"), name: "StudyBridge Student", email: "", passwordHash: "",
                role: await signupRole("", grant.invite), authProvider: "wechat", wechatKey: key, profile: {},
                inviteCode: grant.invite?.code || "", inviteId: grant.invite?.id || "", preferences: { englishTerms: true } }, grant.invite);
            } catch (error) {
              if (error.statusCode !== 409 && error.statusCode !== 403) throw error;
              user = await db.findUserByWechat(key);
              if (!user) throw error;
            }
          }
          const token = createSessionToken();
          await db.createSession({ tokenHash: hashToken(token), userId: user.id, authMethod: "wechat",
            passwordVersion: Number(user.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
          cookies.push(sessionCookie(token), returningBrowserCookie());
          destination = details.mode === "reauth" ? "/app?wechatSettings=verified" : details.returnTo + details.fragment;
        }
      } catch (error) {
        const known = /^(微信|当前浏览器|请使用|请先使用|登录账号|Invitation code|Creator invitation)/.test(error.message);
        const message = known ? error.message : "微信授权未完成，请重试。";
        const query = new URLSearchParams({ authError: message });
        if (details && details.mode !== "login") query.set("wechatSettings", "error");
        else if (details?.returnTo?.startsWith("/app?")) {
          for (const [k, v] of new URLSearchParams(details.returnTo.slice(5))) query.set(k, v);
        } else if (details?.returnTo === "/testing_server") query.set("continue", "testing_server");
        destination = (query.has("wechatSettings") ? "/app?" : "/login?") + query + (details?.fragment || "");
      }
      return sendRedirect(res, destination, { ...headers, "set-cookie": cookies });
    }
    if (callback || req.method !== "POST") return sendError(res, 405, "Method not allowed.");
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") || req.headers["sec-fetch-site"] === "cross-site") return sendError(res, 403, "请在 StudyBridge 中操作。");
    const body = await readJson(req, 4096);
    const auth = await currentUser(req);
    const security = auth && accountSecurity(auth);
    const self = auth && body.userId === auth.user.id && req.headers["x-csrf-token"] === security.csrfToken;
    if (url.pathname === "/api/auth/wechat/start") {
      if (!config) return sendError(res, 503, "当前浏览器的微信登录尚未配置。");
      const mode = body.mode || "login";
      if (!["login", "bind", "reauth"].includes(mode)) return sendError(res, 400, "Invalid mode.");
      if (mode === "login" ? auth : !self) return sendError(res, 403, "登录账号已变更，请重新打开设置。");
      const flow = oauth.start(config, { mode, session: auth?.tokenHash || "", returnTo: returnPath(body.target), fragment: shareFragment(body.share),
        inviteCode: typeof body.inviteCode === "string" ? body.inviteCode.trim().slice(0, 128) : "" });
      return sendJson(res, 200, { location: flow.location }, { ...headers, "set-cookie": flow.cookie });
    }
    if (!config || !self || !auth.user.wechatKey || auth.user.email) return sendError(res, 403, "请重新打开账号安全后再试。");
    if (!security.recentWechat) return sendError(res, 403, "请先重新验证微信。");
    const email = normalizeEmail(body.email);
    if (!validEmail(email)) return sendError(res, 400, "请填写有效邮箱。");
    if (await db.findUserByEmail(email, { consistent: true })) return sendError(res, 409, "邮箱已绑定账号，请使用其他邮箱。");
    try {
      if (url.pathname === "/api/me/wechat/email-code") {
        const attempt = emailLimits.begin("", auth.user.id);
        if (!attempt.allowed) return sendJson(res, attempt.status, { error: "验证码发送请求过于频繁，请稍后再试。" }, { "retry-after": String(attempt.retryAfter) });
        try { await issueEmailCode(email, "link-email", auth.user.id); }
        finally { attempt.finish("failure"); }
        return sendJson(res, 200, { sent: true }, headers);
      }
      if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) return sendError(res, 400, "新密码需要 8–128 个字符。");
      await verifyEmailCode(email, "link-email", body.code, { binding: auth.user.id });
      await db.bindLoginIdentity(auth.user.id, "email", email, await hashPassword(body.password));
      return sendJson(res, 200, { email }, headers);
    } catch (error) {
      if (error.retryAfter) res.setHeader("retry-after", String(error.retryAfter));
      if (!error.status && !error.statusCode) throw error;
      return sendError(res, error.status || error.statusCode, error.message);
    }
  };
}

module.exports = { wechatRoutes, returnPath };
