const { clearSessionCookie, createSessionToken, hashToken, normalizeEmail, parseCookies } = require("./security");
const { validEmail } = require("./email-verification");
const { timingSafeEqual } = require("node:crypto");

const lifetime = 14 * 24 * 60 * 60;
const escape = (value) => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const emailField = '<input name="email" type="email" maxlength="254" autocomplete="email" required>';
const button = (label) => `<button>${label}</button>`;
const form = (action, contents) => `<form method="post" action="/beta/${action}">${contents}</form>`;
const hiddenEmail = (email) => `<input type="hidden" name="email" value="${escape(email)}">`;

function page(res, status, en, title, body) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'" });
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

function createBetaGate({ db, issueEmailCode, verifyEmailCode }) {
  const origin = new URL(process.env.APP_BASE_URL);
  const owner = process.env.BETA_OWNER_EMAIL;
  const secure = origin.protocol === "https:";
  const cookie = secure ? "__Host-sb_beta_access" : "sb_beta_access";
  const generation = (email) => email === owner ? "owner" : db.local.read(state => state.betaGrants?.[email]);

  const accessCookie = (value, age) => `${cookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;

  function ticket(email, grant) {
    const data = Buffer.from(JSON.stringify([email, Date.now() + lifetime * 1000])).toString("base64url");
    return data + "." + hashToken(`beta-access:${grant}:${data}`);
  }
  async function identity(req) {
    const token = parseCookies(req.headers.cookie)[cookie];
    if (!token || token.length > 1024) return null;
    const [data, signature, extra] = token.split(".");
    if (extra !== undefined || !/^[\da-f]{64}$/.test(signature || "")) return null;
    let values;
    try { values = JSON.parse(Buffer.from(data, "base64url").toString()); } catch { return null; }
    if (!Array.isArray(values)) return null;
    const [email, expires] = values;
    if (!validEmail(email) || !Number.isFinite(expires) || expires <= Date.now()) return null;
    const grant = await generation(email);
    if (!grant) return null;
    const expected = hashToken(`beta-access:${grant}:${data}`);
    return timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? email : null;
  }

  return async function gate(req, res) {
    const pathname = new URL(req.url, origin).pathname;
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("x-robots-tag", "noindex, nofollow");
    const fail = (status) => { res.writeHead(status); res.end(); };
    const redirect = (location) => { res.writeHead(303, { location }); res.end(); };
    if (req.headers.host !== origin.host) return fail(403);
    const user = await identity(req);
    const en = /^en\b/i.test(req.headers["accept-language"] || "");
    const t = (zh, english) => en ? english : zh;
    const entry = () => page(res, 200, en, t("进入测试版", "Enter the private beta"),
      `<p>${t("使用已获授权的邮箱接收验证码。", "Request a code at your approved email address.")}</p>` +
      form("code", `<label>${t("邮箱", "Email")}${emailField}</label>` + button(t("发送验证码", "Send code"))));
    const admin = "/beta/access";
    const leave = form("leave", button(t("退出测试版", "Leave beta")));
    const workspace = `<a href="/app">${t("打开测试版工作区", "Open the beta workspace")} →</a>`;
    if (req.method === "POST" && pathname === "/beta/leave") {
      if (req.headers.origin !== origin.origin) return fail(403);
      res.setHeader("set-cookie", [accessCookie("", 0), clearSessionCookie()]);
      return redirect("/beta");
    }
    if (req.method === "GET" && pathname === "/beta") {
      if (!user) return entry();
      if (user === owner) return redirect(admin);
      return page(res, 200, en, t("测试版访问", "Beta access"), workspace + leave);
    }
    if (req.method === "GET" && pathname === admin && user === owner) {
      const emails = await db.local.read(state => Object.keys(state.betaGrants || {}).sort());
      const rows = emails.map(email => "<li><span>" + escape(email) + "</span>" +
        form("revoke", hiddenEmail(email) + button(t("撤销", "Revoke"))) + "</li>").join("");
      return page(res, 200, en, t("测试人员", "Beta testers"),
        workspace +
        form("grant", `<label>${t("测试者邮箱", "Tester email")}${emailField}</label>` + button(t("授予访问权限", "Grant access"))) +
        (rows ? `<ul>${rows}</ul>` : `<p>${t("目前只有你可以进入测试版。", "Only you have access.")}</p>`) + leave);
    }
    if (req.method === "POST" && ["/beta/code", "/beta/enter", "/beta/grant", "/beta/revoke"].includes(pathname)) {
      if (req.headers.origin !== origin.origin) return fail(403);
      const manage = pathname === "/beta/grant" || pathname === "/beta/revoke";
      if (manage && user !== owner) return fail(403);
      const data = await readForm(req);
      const email = normalizeEmail(data?.get("email"));
      if (!validEmail(email) || /[<>,;:"()]/.test(email)) return fail(400);
      if (manage) {
        if (email === owner) return redirect(admin);
        await db.local.write(state => {
          state.betaGrants ||= {};
          if (pathname === "/beta/grant") state.betaGrants[email] ||= createSessionToken();
          else delete state.betaGrants[email];
        });
        return redirect(admin);
      }
      const grant = await generation(email);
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
      return redirect(email === owner ? admin : "/app");
    }
    if (pathname.startsWith("/beta/") && user) return fail(403);
    if (user) return true;
    if (req.method === "GET" && !pathname.startsWith("/api/") && req.headers.accept?.includes("text/html")) return redirect("/beta");
    return fail(403);
  };
}
module.exports = { createBetaGate };
