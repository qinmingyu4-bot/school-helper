"use strict";
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { openStore, start, services } = require("./monitor");
const { history, periods } = require("./history");

const files = new Map();
for (const name of ["index.html", "status.css", "status.js", "bridge.svg"]) {
  files.set("/" + name, path.join(__dirname, "site", name));
}
for (const name of [
  "brand/book-bridge-monochrome.svg",
  "brand/icon-monochrome.svg",
  "typography.css",
  "fonts/inter-variable-4.1.woff2",
  "fonts/noto-sans-sc-gb2312-v2.004.woff2",
]) {
  files.set("/" + name, path.join(__dirname, "../public", name));
}
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const reply = (res, code, data) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
};
const invalid = (status) => {
  throw Object.assign(Error("Invalid report"), { status });
};

async function report(req, db, origin) {
  if (req.headers.origin !== origin || req.headers["sec-fetch-site"] === "cross-site") invalid(403);
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") invalid(415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) invalid(413);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    invalid(400);
  }
  const { service, kind, description, email = "", website } = body || {};
  if (
    website ||
    ![...services, "other"].includes(service) ||
    !["slow", "down", "error", "other"].includes(kind) ||
    typeof description !== "string" ||
    description.trim().length < 5 ||
    description.length > 1000 ||
    typeof email !== "string" ||
    email.length > 254 ||
    (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ||
    /[\x00-\x08\x0b-\x1f\x7f]/.test(description.replaceAll("\r", "") + email)
  )
    invalid(400);
  const now = Date.now();
  // An optional loopback reverse proxy must overwrite X-Real-IP, never append to it.
  const ip =
    req.socket.remoteAddress === "127.0.0.1" && process.env.STATUS_PROXY === "1"
      ? req.headers["x-real-ip"]
      : req.socket.remoteAddress;
  if (!require("node:net").isIP(ip)) invalid(403);
  const sender = crypto.createHmac("sha256", salt).update(ip).digest("hex");
  const quota = db
    .prepare("SELECT COUNT(*) AS total, SUM(sender=?) AS own FROM reports WHERE created > ?")
    .get(sender, now - 3600000);
  if (quota.own >= 5 || quota.total >= 200) invalid(429);
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO reports (id,created,service,kind,description,email,sender) VALUES(?,?,?,?,?,?,?)",
  ).run(id, now, service, kind, description.trim(), email, sender);
  return { id: id.slice(0, 8).toUpperCase() };
}
const salt = crypto.randomBytes(32);

function createServer(db, origin) {
  const read = history(db);
  const cache = new Map();
  return http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
    );
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "POST" && url.pathname === "/api/reports") {
        return reply(res, 201, await report(req, db, origin || "http://127.0.0.1:" + req.socket.localPort));
      }
      if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, {});
      if (url.pathname === "/api/status") {
        const range = url.searchParams.get("range") || "live";
        if (!Object.hasOwn(periods, range)) return reply(res, 400, {});
        let result = cache.get(range);
        if (!result || Date.now() - result.now >= 5000) {
          result = read(range);
          cache.set(range, result);
        }
        return reply(res, 200, result);
      }
      const file = files.get(
        ["/", "/status", "/status/"].includes(url.pathname) ? "/index.html" : url.pathname,
      );
      if (!file) return reply(res, 404, {});
      const ext = path.extname(file);
      const bytes = await fs.promises.readFile(file);
      res.writeHead(200, {
        "Content-Type": types[ext],
        "Cache-Control": ext === ".woff2" ? "public, max-age=604800" : "no-cache",
      });
      res.end(bytes);
    } catch (error) {
      reply(res, error.status || 500, { error: "Request failed" });
    }
  });
}

if (require.main === module) {
  const db = openStore();
  const port = Number(process.env.STATUS_PORT || 4396);
  const origin = process.env.STATUS_ORIGIN || "http://127.0.0.1:" + port;
  createServer(db, origin).listen(port, "127.0.0.1", () => {
    console.log("StudyBridge Status " + origin);
    if (process.env.STATUS_WEB_ONLY !== "1") start(db);
  });
}
module.exports = { createServer };
