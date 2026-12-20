"use strict";

const crypto = require("node:crypto");
const { parseCookies } = require("./security");

const callbackPath = "/api/auth/wechat/callback";
const expired = () => new Error("微信授权已过期，请重新开始。");
function configuration(req, env = process.env) {
  // Credentials alone are never release approval. Keep the two switches non-interchangeable.
  if (env.STUDYBRIDGE_WECHAT_LOGIN !== (env.STUDYBRIDGE_PRIVATE_BETA === "true" ? "beta" : "public")) return null;
  const inside = /MicroMessenger/i.test(req.headers["user-agent"] || "");
  const appId = inside ? env.WECHAT_OA_APP_ID : env.WECHAT_WEB_APP_ID;
  const secret = inside ? env.WECHAT_OA_APP_SECRET : env.WECHAT_WEB_APP_SECRET;
  // Cross-app identities require both apps to belong to the same Open Platform account.
  const namespace = env.WECHAT_UNION_NAMESPACE;
  if (!appId || !secret || (!inside && !namespace)) return null;
  try {
    const redirect = new URL(callbackPath, env.APP_BASE_URL || env.PUBLIC_BASE_URL);
    if (redirect.protocol !== "https:" && !(env.NODE_ENV !== "production" && ["127.0.0.1", "localhost"].includes(redirect.hostname))) return null;
    return { inside, appId, secret, namespace, redirect: redirect.href };
  } catch { return null; }
}

function cookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-sb_wechat" : "sb_wechat";
}
function cookie(value, seconds) {
  return cookieName() + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + seconds + (process.env.NODE_ENV === "production" ? "; Secure" : "");
}
function sign(body, config) {
  return crypto.createHmac("sha256", config.secret).update("wechat-browser:" + body).digest("base64url");
}
function start(config, details, now = Date.now()) {
  const state = crypto.randomBytes(24).toString("hex");
  const payload = Buffer.from(JSON.stringify({ ...details, state, appId: config.appId, expires: now + 600000 })).toString("base64url");
  const url = new URL(config.inside ? "https://open.weixin.qq.com/connect/oauth2/authorize" : "https://open.weixin.qq.com/connect/qrconnect");
  url.search = new URLSearchParams({ appid: config.appId, redirect_uri: config.redirect, response_type: "code",
    scope: config.inside ? (config.namespace ? "snsapi_userinfo" : "snsapi_base") : "snsapi_login", state }).toString();
  url.hash = "wechat_redirect";
  return { location: url.href, cookie: cookie(payload + "." + sign(payload, config), 600) };
}
function verify(config, state, header, now = Date.now()) {
  const value = parseCookies(header)[cookieName()] || "";
  const [body, tag] = value.split(".");
  if (!body || !tag || !/^[a-zA-Z0-9_-]{43}$/.test(tag) || !crypto.timingSafeEqual(Buffer.from(tag), Buffer.from(sign(body, config)))) throw expired();
  const data = JSON.parse(Buffer.from(body, "base64url"));
  if (data.state !== state || data.appId !== config.appId || data.expires <= now) throw expired();
  return data;
}
async function identity(config, code, request = fetch) {
  if (!code || code.length > 512 || code === "authdeny") throw new Error("微信授权未完成，请重试。");
  async function read(path, query) {
    const url = new URL(path, "https://api.weixin.qq.com");
    url.search = new URLSearchParams(query).toString();
    try {
      const response = await request(url, { signal: AbortSignal.timeout(8000), redirect: "error" });
      if (response.ok) {
        const data = await response.json();
        if (!data.errcode) return data;
      }
    } catch { /* Provider URLs contain credentials. Never log them. */ }
    throw new Error("微信授权未完成，请重试。");
  }
  const token = await read("/sns/oauth2/access_token", { appid: config.appId, secret: config.secret, code, grant_type: "authorization_code" });
  if (!token.access_token || typeof token.openid !== "string" || !token.openid) throw expired();
  let subject = token.openid;
  if (config.namespace) {
    let union = token.unionid;
    if (!union) {
      const profile = await read("/sns/userinfo", { access_token: token.access_token, openid: token.openid });
      if (profile.openid === token.openid) union = profile.unionid;
    }
    if (typeof union !== "string" || !union) throw new Error("微信暂未返回跨端账号标识，请联系管理员。");
    subject = union;
  }
  return crypto.createHash("sha256").update(JSON.stringify(config.namespace ? ["union", config.namespace, subject] : ["openid", config.appId, subject])).digest("hex");
}

module.exports = { configuration, start, verify, identity, clear: () => cookie("", 0) };
