"use strict";
const path = require("path");
const { redirectBetaEntry } = require("../beta-entry");
const { createStaticAssets } = require("../static-assets");
const { returningBrowserCookie, parseCookies } = require("../security");

function createStatic({
  publicDir, privateBeta, betaOrigin, tokenPattern, sendError, currentUser, sendRedirect,
  betaAccountAccess, betaSignInCodes
}) {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".b64": "text/plain; charset=utf-8"
  };

  const staticAssets = createStaticAssets(publicDir, mimeTypes);

  const staticAssetExtensions = new Set([
    ".mjs", ".wasm", ".bcmap", ".pfb", ".ttf",
    ".css",
    ".js",
    ".json",
    ".map",
    ".png",
    ".jpg",
    ".jpeg",
    ".svg",
    ".ico",
    ".pdf",
    ".txt",
    ".webp",
    ".woff2",
    ".b64"
  ]);

  async function serveStatic(req, res) {
    const url = new URL(req.url, "http://localhost");
    if (!privateBeta && redirectBetaEntry(req, res, url.pathname, betaOrigin + "/beta")) return;
    if (!privateBeta && url.pathname === "/testing_server/authorize") {
      res.setHeader("cache-control", "no-store");
      res.setHeader("referrer-policy", "no-referrer");
      const challenge = url.searchParams.get("challenge") || "";
      if (req.method !== "GET" || !tokenPattern.test(challenge)) return sendError(res, 400, "请重新打开测试服入口。");
      const auth = await currentUser(req);
      if (!auth) return sendRedirect(res, "/login?continue=testing_server");
      const access = await betaAccountAccess(auth.user.email);
      if (!access.grant) return sendError(res, 403, "仅主站 Admin 和 Co-admin 可以进入测试服。Private beta requires Admin or Co-admin access.");
      const code = betaSignInCodes.issue(challenge, { email: auth.user.email, name: auth.user.name, grant: access.grant });
      return sendRedirect(res, betaOrigin + "/beta/callback?code=" + code);
    }
    let requested;
    try {
      requested = decodeURIComponent(url.pathname);
    } catch {
      return sendError(res, 400, "Invalid URL encoding.");
    }
    if (requested.includes("\0")) return sendError(res, 400, "Invalid path.");
    // Keep deep links ahead of the personalized home entry.
    const pageRedirect = (destination) => sendRedirect(res, `${destination}${url.search}`, { "cache-control": "no-store" });
    if (requested === "/" && (url.searchParams.has("authError") || url.searchParams.has("googleAuth"))) {
      return pageRedirect(url.searchParams.has("authError") ? "/login" : "/app");
    }
    if (requested === "/index.html" || requested === "/" && url.searchParams.has("page")) return pageRedirect("/app");
    if (requested === "/login.html") return pageRedirect("/login");
    if (requested === "/app/" || requested === "/login/") return pageRedirect(requested.slice(0, -1));
    if (requested === "/app" || requested === "/login") {
      const auth = await currentUser(req);
      if (requested === "/app" && !auth) return pageRedirect("/login");
      if (requested === "/login" && auth) return url.searchParams.get("continue") === "testing_server"
        ? sendRedirect(res, "/testing_server") : pageRedirect("/app");
      if (auth) res.setHeader("set-cookie", returningBrowserCookie());
      // Specialized callbacks and deep links keep the full authentication flow.
      requested = !auth && !url.search ? "/login.html" : "/index.html";
    } else if (requested === "/") {
      if (await currentUser(req)) {
        res.setHeader("set-cookie", returningBrowserCookie());
        return pageRedirect("/app");
      }
      if (parseCookies(req.headers.cookie || "").sb_returning === "1") return pageRedirect("/login");
      requested = "/landing.html";
    } else if (requested === "/sample-course" || requested === "/sample-course/") {
      requested = "/sample-course.html";
    }
    if (requested === "/grades.html" && !await currentUser(req)) return pageRedirect("/login");
    if (requested === "/grade-planner-preview.html" && process.env.NODE_ENV === "production") return sendError(res, 404, "Not found");
    const filePath = path.normalize(path.join(publicDir, requested));
    const relativePath = path.relative(publicDir, filePath);
    if (relativePath === ".." || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
      return sendError(res, 403, "Forbidden");
    }
    const extension = path.extname(filePath).toLowerCase();
    requested = "/" + relativePath.split(path.sep).join("/");
    try {
      return await staticAssets.send(req, res, requested, url);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "EISDIR") throw error;
      if (staticAssetExtensions.has(extension)) {
        return sendError(res, 404, `Static asset not found: ${requested}`);
      }
      return await staticAssets.send(req, res, "/index.html", url);
    }
  }

  return {
    serveStatic, staticAssets
  };
}

module.exports = { createStatic };
