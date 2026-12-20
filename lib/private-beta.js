const { clearSessionCookie, hashToken, normalizeEmail, parseCookies } = require("./security");
const { validEmail } = require("./email-verification");
const wx = require("./wechat-login");
const { randomBytes, timingSafeEqual } = require("node:crypto");

const lifetime = 14 * 24 * 60 * 60;
const escape = (value) => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const emailField = '<input name="email" type="email" maxlength="254" autocomplete="email" required>';
const button = (label) => `<button>${label}</button>`;
const form = (action, contents) => `<form method="post" action="/beta/${action}">${contents}</form>`;
const hiddenEmail = (email) => `<input type="hidden" name="email" value="${escape(email)}">`;

function page(res, status, en, title, body, nonce = "") {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'" + (nonce ? "; script-src 'nonce-" + nonce + "'" : "") });
  res.end(`<!doctype html><html lang="${en ? "en" : "zh-CN"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · StudyBridge</title><style>
:root{color-scheme:light dark;font:16px/1.6 system-ui,"PingFang SC",sans-serif}*{box-sizing:border-box}
body{margin:0;color:CanvasText;background:Canvas}main{width:min(100% - 40px,440px);margin:clamp(40px,12vh,116px) auto}
header{font-size:19px;font-weight:600;letter-spacing:-.045em;border-bottom:1px solid GrayText;padding-bottom:14px}
h1{font-size:26px;letter-spacing:-.035em;margin:28px 0 12px}p{margin:12px 0}form{margin:18px 0}
label{display:grid;gap:6px}input,button{font:inherit;border:1px solid GrayText;border-radius:6px;padding:8px 12px}
input{width:100%;background:Canvas;color:CanvasText}button{background:CanvasText;color:Canvas;cursor:pointer;margin-top:12px}
a{color:inherit}ul{list-style:none;padding:0}li{border-bottom:1px solid GrayText;padding:8px 0;display:flex;align-items:center;justify-content:space-between;gap:10px}li span{overflow-wrap:anywhere}li form,li button{margin:0}li button{color:CanvasText;background:Canvas;font-size:14px}
</style><main><header>StudyBridge</header><h1>${title}</h1>${body}</main></html>`);
}

async function readForm(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") return null;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 4096) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

const { randomToken, challengeFor, tokenPattern } = require("./beta-sign-in");

function createBetaGate({ endSession, openMainSession, openWechatSession, lookupAccess, syncAccount, issueEmailCode, verifyEmailCode }) {
  const origin = new URL(process.env.APP_BASE_URL);
  const secure = origin.protocol === "https:";
  const cookie = secure ? "__Host-sb_beta_access" : "sb_beta_access";

  const accessCookie = (value, age) => `${cookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;

  function ticket(email, grant) {
    const data = Buffer.from(JSON.stringify([email, Date.now() + lifetime * 1000, grant])).toString("base64url");
    return data + "." + hashToken(`beta-role-ticket:${data}`);
  }
  async function identity(req) {
    const token = parseCookies(req.headers.cookie)[cookie];
    if (!token || token.length > 1024) return null;
    const [data, signature, extra] = token.split(".");
    if (extra !== undefined || !/^[\da-f]{64}$/.test(signature || "")) return null;
    const expected = hashToken(`beta-role-ticket:${data}`);
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
    let values;
    try { values = JSON.parse(Buffer.from(data, "base64url").toString()); } catch { return null; }
    if (!Array.isArray(values)) return null;
    const [email, expires, grant] = values;
    if (!validEmail(email) || !Number.isFinite(expires) || expires <= Date.now() || !grant) return null;
    const access = await lookupAccess(email);
    if (syncAccount) await syncAccount(email, access);
    return access.grant === grant ? { email, access } : null;
  }

  return async function gate(req, res) {
    const pathname = new URL(req.url, origin).pathname;
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("x-robots-tag", "noindex, nofollow");
    const fail = (status) => { res.writeHead(status); res.end(); };
    const redirect = (location) => { res.writeHead(303, { location }); res.end(); };
    if (req.headers.host !== origin.host) return fail(403);
    const en = /^en\b/i.test(req.headers["accept-language"] || "");
    const t = (zh, english) => en ? english : zh;
    const entry = () => page(res, 200, en, t("进入测试版", "Enter the private beta"),
      `<p>${t("使用管理员或 Co-admin 账号的邮箱接收验证码。", "Use the email address of your Admin or Co-admin account.")}</p>` +
      form("code", `<label>${t("邮箱", "Email")}${emailField}</label>` + button(t("发送验证码", "Send code"))));
    const leave = form("leave", button(t("退出测试版", "Leave beta")));
    const workspace = `<a href="/app">${t("打开测试版工作区", "Open the beta workspace")} →</a>`;
    const query = new URL(req.url, origin).searchParams;
    const provider = openWechatSession && req.method === "GET" && ["/beta", "/beta/wechat", "/beta/wechat/start", "/api/auth/wechat/callback"].includes(pathname)
      ? wx.configuration(req) : null;
    if (provider?.inside) {
      const chooser = (message = "") => {
        const nonce = randomBytes(16).toString("base64");
        // Redirects retain the original fragment. Keep a shared document in this tab while visiting WeChat or the main site.
        const preserveShare = `<script nonce="${nonce}">try {const p=new URLSearchParams(location.hash.slice(1));if(p.has("office")) sessionStorage.setItem("office.pending-share",JSON.stringify({id:p.get("office"),ownerId:p.get("owner"),kind:p.get("kind"),token:p.get("token")}));} catch {}</script>`;
        return page(res, 200, en, t("微信登录测试服", "WeChat beta sign-in"),
          (message ? `<p role="status">${message}</p>` : "") +
          `<p><a href="/beta?via=main">${t("首次使用：登录已有内测账号并绑定微信", "First visit: sign in to your beta account and link WeChat")}</a></p>` +
          `<p><a href="/beta/wechat/start">${t("已绑定：使用微信登录", "Already linked: sign in with WeChat")}</a></p>` + preserveShare, nonce);
      };
      if (pathname === "/beta/wechat" || (pathname === "/beta" && !query.has("via"))) return chooser();
      if (pathname === "/beta/wechat/start") {
        const flow = wx.start(provider, { mode: "beta-login" });
        res.setHeader("set-cookie", flow.cookie);
        return redirect(flow.location);
      }
      if (pathname === "/api/auth/wechat/callback") {
        let flow;
        try { flow = wx.verify(provider, query.get("state"), req.headers.cookie); } catch { /* Normal gate still applies. */ }
        if (flow?.mode === "beta-login") {
          res.setHeader("set-cookie", wx.clear());
          try {
            const key = await wx.identity(provider, query.get("code"));
            const login = await openWechatSession(key);
            if (!login) return chooser(t("请先用已有内测账号绑定微信，或确认内测资格。", "Link WeChat to an eligible beta account first."));
            res.setHeader("set-cookie", [wx.clear(), accessCookie(ticket(login.email, login.grant), lifetime), login.session]);
            return redirect("/app");
          } catch {
            return chooser(t("微信授权或内测资格验证未完成，请重试。", "WeChat or beta access verification did not complete. Please retry."));
          }
        }
      }
    }
    if (openMainSession && req.method === "GET" && pathname === "/beta/signed-out") {
      return page(res, 200, en, t("已退出测试服", "Signed out of the beta"),
        `<a href="/beta">${t("使用主站账号重新进入", "Enter again with StudyBridge")}</a>`);
    }
    if (req.method === "POST" && pathname === "/beta/leave") {
      if (req.headers.origin !== origin.origin) return fail(403);
      await endSession(req);
      res.setHeader("set-cookie", [accessCookie("", 0), clearSessionCookie()]);
      return redirect(openMainSession ? "/beta/signed-out" : "/beta");
    }
    if (openMainSession && req.method === "GET" && ["/beta", "/login", "/login/", "/beta/callback"].includes(pathname)) {
      const verifierCookie = secure ? "__Host-sb_beta_verifier" : "sb_beta_verifier";
      const browserCookie = (value, age) => `${verifierCookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;
      res.setHeader("referrer-policy", "no-referrer");
      if (pathname === "/beta/callback") {
        const verifier = parseCookies(req.headers.cookie)[verifierCookie] || "";
        const code = new URL(req.url, origin).searchParams.get("code") || "";
        const login = tokenPattern.test(verifier) && tokenPattern.test(code) && await openMainSession(code, verifier);
        if (!login) return page(res, 403, en, t("请重新进入测试服", "Open the beta again"), `<a href="/beta">${t("使用主站账号继续", "Continue with StudyBridge")}</a>`);
        res.setHeader("set-cookie", [accessCookie(ticket(login.email, login.grant), lifetime), login.session, browserCookie("", 0)]);
        return redirect(openWechatSession && wx.configuration(req)?.inside ? "/app?wechatSettings=link" : "/app");
      }
      const verifier = randomToken();
      res.setHeader("set-cookie", browserCookie(verifier, 120));
      const authorize = new URL("/testing_server/authorize", process.env.BETA_ROLE_ORIGIN);
      authorize.searchParams.set("challenge", challengeFor(verifier));
      return redirect(authorize.href);
    }
    const user = await identity(req);
    if (req.method === "GET" && pathname === "/beta") {
      if (!user) return entry();
      return page(res, 200, en, t("测试版访问", "Beta access"), workspace + leave);
    }
    if (req.method === "GET" && pathname === "/beta/access") return redirect("/beta");
    if (req.method === "POST" && ["/beta/code", "/beta/enter"].includes(pathname)) {
      if (req.headers.origin !== origin.origin) return fail(403);
      const data = await readForm(req);
      const email = normalizeEmail(data?.get("email"));
      if (!validEmail(email) || /[<>,;:"()]/.test(email)) return fail(400);
      const { grant } = await lookupAccess(email);
      const codeForm = (message, status) => page(res, status, en, t("验证邮箱", "Verify email"),
        `<p role="status">${message}</p>` + form("enter", hiddenEmail(email) +
        `<label>${t("六位验证码", "Six-digit code")}<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>` +
        button(t("进入测试版", "Enter beta"))) + `<a href="/beta">${t("重新获取验证码", "Request another code")}</a>`);
      if (pathname === "/beta/code") {
        if (grant) {
          try { await issueEmailCode(email, "private-beta", grant); }
          catch (error) {
            if (error.status !== 429) return page(res, 503, en, t("邮件发送失败", "Email unavailable"), `<a href="/beta">${t("重试", "Try again")}</a>`);
          }
        }
        return codeForm(t("如果此邮箱已获授权，请查收验证码。", "If this address has access, check your email for a code."), 200);
      }
      try {
        if (!grant) throw new Error("Denied");
        await verifyEmailCode(email, "private-beta", data.get("code"), { binding: grant });
      } catch {
        return codeForm(t("验证未通过，请检查邮箱和验证码。", "Check your email address and code."), 403);
      }
      res.setHeader("set-cookie", [accessCookie(ticket(email, grant), lifetime), clearSessionCookie()]);
      return redirect("/app");
    }
    if (pathname.startsWith("/beta/") && user) return fail(403);
    if (user) {
      req.betaEmail = user.email;
      req.betaAccess = user.access;
      if (openMainSession && req.method === "POST" && pathname === "/api/auth/logout") {
        req.clearBetaAccessCookie = accessCookie("", 0);
      }
      return true;
    }
    if (req.method === "GET" && !pathname.startsWith("/api/") && req.headers.accept?.includes("text/html")) return redirect("/beta");
    return fail(403);
  };
}
module.exports = { createBetaGate };
