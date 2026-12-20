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

const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const { stageClientAssets } = require("../scripts/stage-client-assets");
async function checkCrossing(label, earlier, later) {
  // Read HTML before switching servers and delay both browser resources.
  let current = earlier;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try { await current.send(req, res, url.pathname, url); }
    catch (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const expected = new Map();
    for (const name of names) {
      const html = await (await fetch(base + "/" + name + ".html")).text();
      for (const file of html.match(/\/assets\/[\w-]+\.[a-f0-9]{24}\.(?:js|css)/g)) {
        expected.set(file, (await read(earlier, file)).data);
      }
    }
    assert.equal(expected.size, 8);
    current = later;
    for (const [file, bytes] of expected) {
      const res = await fetch(base + file);
      assert.equal(res.status, 200);
      assert.ok(bytes.equals(Buffer.from(await res.arrayBuffer())));
      const cached = await fetch(base + file, { headers: { "if-none-match": res.headers.get("etag") } });
      assert.equal(cached.status, 304);
    }
    assert.equal((await fetch(base + "/assets/app.000000000000000000000000.js")).status, 404);
    console.log("32H", label, "all 8 exact responses, 8 ETags, unknown 404");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
async function main() {
  assert.equal(process.argv.length, 4);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb-assets-"));
  const now = path.join(tmp, "after");
  try {
    for (const item of ["lib/static-assets.js", "public"]) {
      await fs.cp(path.resolve(item), path.join(now, item), { recursive: true });
    }
    for (const [i, original] of process.argv.slice(2).entries()) {
      const root = path.join(tmp, String(i));
      await fs.cp(original, root, { recursive: true });
      const before = await snapshot(root), after = await snapshot(now);
      const prefix = i ? "guard" : "public";
      const miss = await compare(prefix + "-forward", before, after);
      assert.equal(miss, await compare(prefix + "-reverse", after, before));
      const retained = path.join(root, "public/assets");
      const dry = await stageClientAssets(root, now, { check: true });
      assert.equal(dry.pending, 8 + miss);
      await assert.rejects(fs.stat(retained), { code: "ENOENT" });
      const result = await stageClientAssets(root, now);
      assert.equal(result.written, dry.pending);
      assert.equal((await stageClientAssets(root, now)).pending, 0);
      await fs.cp(retained, path.join(now, "public/assets"), { recursive: true });
      assert.equal((await stageClientAssets(now, root)).pending, 0);
      await checkCrossing(prefix + "-forward", before, await snapshot(now));
      await checkCrossing(prefix + "-reverse", after, await snapshot(root));
      const names = await fs.readdir(retained);
      const first = path.join(retained, names[0]);
      const unknown = path.join(retained, "unknown.txt");
      await fs.writeFile(unknown, "leave intact");
      await assert.rejects(stageClientAssets(root, now), /Unrecognized/);
      assert.equal(await fs.readFile(unknown, "utf8"), "leave intact");
      await fs.unlink(unknown);
      await fs.writeFile(first, "bad");
      await assert.rejects(stageClientAssets(root, now), /mismatch/);
      assert.equal(await fs.readFile(first, "utf8"), "bad");
      await fs.unlink(first);
      await fs.symlink(path.join(retained, names[1]), first);
      await assert.rejects(stageClientAssets(root, now), /Unsafe/);
      await fs.rm(path.join(now, "public/assets"), { recursive: true });
    }
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}
main().catch(e=>{ console.error(e); process.exitCode = 1; });
