"use strict";
const trace = require("./request-trace");

function createCreativeApi({ creative, requireUser, readJson, sendJson, sendError }) {
  return async function handleCreative(req, res, url, method) {
    const user = await requireUser(req, res);
    if (!user) return;
    if (url.pathname === "/api/creative/capabilities" && method === "GET") return sendJson(res, 200, creative.capabilities());
    if (url.pathname === "/api/creative" && method === "GET") return sendJson(res, 200, { jobs: await creative.list(user.id) });
    if (url.pathname === "/api/creative" && method === "POST") {
      const job = await creative.create(user, await readJson(req));
      trace.link(job.id, "submit");
      return sendJson(res, 202, { job });
    }
    const match = url.pathname.match(/^\/api\/creative\/([\w-]+)(?:\/(cancel|files)(?:\/([\w-]+))?)?$/);
    if (!match) return sendError(res, 404, "Task not found.");
    const [, id, child, fileId] = match;
    if (child === "files" && fileId && method === "GET") {
      const file = await creative.file(user.id, id, fileId);
      const inline = url.searchParams.get("inline") === "1" && ["png", "mp4", "pdf"].includes(file.extension);
      res.writeHead(200, {
        "content-type": file.mime, "content-length": file.bytes.length,
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="download.${file.extension}"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, "%27")}`,
        "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'"
      });
      return res.end(file.bytes);
    }
    if (child === "cancel" && !fileId && method === "POST") {
      const job = await creative.cancel(user.id, id);
      trace.link(job.id, "cancel");
      return sendJson(res, 200, { job });
    }
    if (!child && method === "GET") {
      const job = await creative.get(user.id, id);
      return job ? sendJson(res, 200, { job: creative.publicJob(job) }) : sendError(res, 404, "Task not found.");
    }
    if (!child && method === "DELETE") { await creative.remove(user.id, id); return sendJson(res, 200, { ok: true }); }
    return sendError(res, 404, "Task not found.");
  };
}

module.exports = { createCreativeApi };
