"use strict";


function createResponses({
  maxJsonBytes
}) {
  function sendJson(res, status, payload, headers = {}) {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
    res.end(JSON.stringify(payload));
  }

  function sendError(res, status, message) {
    sendJson(res, status, { error: message });
  }

  function sendRedirect(res, location, headers = {}) {
    res.writeHead(302, { location, ...headers });
    res.end();
  }

  async function readJson(req, maxBytes = maxJsonBytes) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) {
        const error = new Error("Request body is too large. Please upload fewer files at once, or keep each upload under the listed file limit.");
        error.statusCode = 413;
        throw error;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    if (!body) return {};
    try {
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      return parsed;
    } catch {
      const error = new Error("Request body must be a valid JSON object.");
      error.statusCode = 400;
      throw error;
    }
  }

  return {
    sendError, sendRedirect, sendJson, readJson
  };
}

module.exports = { createResponses };
