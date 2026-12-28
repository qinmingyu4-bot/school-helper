"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { stageClientAssets } = require("../scripts/stage-client-assets");

test("two synthetic clients retain both asset sets, refuse collisions and preserve unknown files", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sb-client-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  async function fixture(name) {
    const directory = path.join(root, name);
    const site = path.join(directory, "public");
    await fs.mkdir(site, { recursive: true });
    await fs.mkdir(path.join(directory, "lib"));
    await fs.copyFile(require.resolve("../lib/static-assets"), path.join(directory, "lib/static-assets.js"));
    await fs.writeFile(path.join(site, "app.js"), 'const VERSION = "' + name + '";');
    for (const page of ["index","login","landing","sample-course"]) {
      await fs.writeFile(path.join(site, page + ".html"), '<style>body { color: black; }</style><script src="/app.js"></script>');
    }
    return directory;
  }
  const old = await fixture("old"), next = await fixture("next");
  const assets = path.join(old, "public/assets");
  const { written } = await stageClientAssets(old, next);
  assert.equal(written, 12);
  assert.equal((await stageClientAssets(old, next)).pending, 0);
  const scripts = (await fs.readdir(assets)).filter(name => /^app\..+\.js$/.test(name));
  assert.equal(scripts.length, 2);
  const contents = await Promise.all(scripts.map(name => fs.readFile(path.join(assets, name), "utf8")));
  for (const version of ["old","next"]) assert.ok(contents.some(text => text.includes('"'+version+'"')));
  const file = path.join(assets, scripts[0]);
  await fs.writeFile(file, "changed");
  await assert.rejects(stageClientAssets(old, next), /mismatch/);
  assert.equal(await fs.readFile(file,"utf8"), "changed");
  await fs.writeFile(file, contents[0]);
  const unknown = path.join(assets, "unknown");
  await fs.writeFile(unknown, "keep");
  await assert.rejects(stageClientAssets(old, next), /Unrecognized/);
  assert.equal(await fs.readFile(unknown,"utf8"), "keep");
});
