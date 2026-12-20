"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const names = ["index", "login", "landing", "sample-course"];
async function snapshot(root) {
  const assets = require(path.join(root, "lib/static-assets")).createStaticAssets(path.join(root, "public"), {});
  await assets.prepare();
  return assets;
}
async function read(assets, file) {
  const result = {};
  try {
    await assets.send({ method:"GET", headers:{} }, {
      writeHead(status, headers) { Object.assign(result, { status, headers }); },
      end(data) { result.data = data; }
    }, file, new URL(file,"https://example.test"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    result.status = 404;
  }
  return result;
}
async function compare(label, from, to) {
  let missed = 0;
  for (const name of names) {
    const html = await read(from, "/" + name + ".html");
    const files = html.data.toString().match(/\/assets\/[\w-]+\.[a-f0-9]{24}\.(?:js|css)/g);
    assert.equal(files.length,2);
    for (const file of files) {
      const before = await read(from, file);
      const after = await read(to, file);
      if (after.status === 404) missed++;
      else assert.ok(before.data.equals(after.data));
      console.log("32H",label,file,after.status);
    }
  }
  console.log("32H",label,"missing",missed,"of 8");
  return missed;
}
async function main() {
  const now = await snapshot(process.cwd());
  for (const [i, root] of process.argv.slice(2).entries()) {
    const prev = await snapshot(root);
    const prefix = i ? "guard" : "public";
    await compare(prefix + "-forward", prev, now);
    await compare(prefix + "-reverse", now, prev);
  }
}
main().catch(e=>{ console.error(e); process.exitCode = 1; });
