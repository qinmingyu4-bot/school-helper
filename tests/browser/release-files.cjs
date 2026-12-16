"use strict";
const path = require("node:path");
const assert = require("node:assert/strict");

// Use the release's own asset builder for both historical and current bundles.
async function release(root) {
  const { createStaticAssets } = require(path.resolve(root,"lib/static-assets.js"));
  const assets = createStaticAssets(path.resolve(root,"public"), {
    ".html":"text/html; charset=utf-8", ".js":"application/javascript; charset=utf-8", ".css":"text/css; charset=utf-8"
  });
  await assets.prepare();
  const files = new Map();
  async function add(name) {
    const result = {};
    await assets.send({method:"GET",headers:{}}, {
      writeHead(status,headers) { assert.equal(status,200); result.contentType = headers["content-type"]; },
      end(body) { result.body = body; }
    },name,new URL(name,"http://localhost"));
    files.set(name==="/index.html" ? "/app" : name,result);
  }
  await add("/index.html");
  for (const name of files.get("/app").body.toString().match(/\/assets\/app\.[a-f0-9]{24}\.(?:js|css)/g) || []) await add(name);
  assert.equal(files.size,3);
  return files;
}

module.exports = { release };
