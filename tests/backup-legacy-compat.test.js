"use strict";
const test = require("node:test");
const legacyLinks = require("./helpers/legacy-material-links");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const backup = require("../lib/local-backup");
const files = require("../lib/material-files");

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sb-legacy-source-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const file = path.join(base, "live", "data.json");
  const ref = await files.write(file, "a", "c", "doc", ["original"]);
  const state = {
    users: { a: { id: "a" } }, courses: {}, messages: {}, documents: {},
    materials: { "a#c#doc": { userId: "a", courseId: "c", id: "doc", file: ref } }
  };
  await fs.writeFile(file, JSON.stringify(state));
  const previous = path.join(base, "previous");
  const [{name}] = await legacyLinks(file, state, previous);
  const old = path.join(previous, name);
  const live = path.join(files.root(file), name);
  assert.equal((await fs.stat(live)).nlink, 2);
  const db = { local: { file, read: fn => fn(state) } };
  const daily = path.join(base, "new", "daily.json");
  return { base, db, file, name, live, old, daily, target: path.join(base, "restore") };
}

test("a valid linked material source yields independent daily and restored copies", async t => {
  const { base, db, file, name, old, daily, target } = await fixture(t);
  const inventory = await backup.preflight(file, base);
  assert.equal(inventory.materialFiles[0].name, name);
  await backup.dailySnapshot(db, daily);
  const saved = path.join(backup.layout(daily, true).materials, name);
  const restored = path.join(backup.layout(target).materials, name);
  assert.equal((await fs.stat(old)).nlink, 2);
  assert.equal((await fs.stat(saved)).nlink, 1);
  await fs.writeFile(old, '["modified"]');
  await backup.restore(daily, target, true);
  assert.equal((await fs.stat(restored)).nlink, 1);
  await fs.unlink(saved);
  assert.equal(await fs.readFile(restored, "utf8"), '["original"]');
});

for (const fault of ["same-size change", "missing", "symlink"]) {
  test("legacy material preflight and daily capture reject " + fault, async t => {
    const { base, db, file, old, live, daily } = await fixture(t);
    if (fault === "same-size change") await fs.writeFile(old, '["modified"]');
    else {
      await fs.unlink(live);
      if (fault === "symlink") await fs.symlink(old, live);
    }
    await assert.rejects(backup.preflight(file, base));
    await assert.rejects(backup.dailySnapshot(db, daily));
    assert.deepEqual(await fs.readdir(path.dirname(daily)), []);
  });
}

for (const kind of ["materials", "db", "manifest"]) {
  test("a hard-linked " + kind + " in a new backup prevents restore", async t => {
    const { base, db, name, daily, target } = await fixture(t);
    await backup.dailySnapshot(db, daily);
    const source = backup.layout(daily, true);
    const file = kind === "materials" ? path.join(source.materials, name) : source[kind];
    await fs.link(file, path.join(base, "alias"));
    await assert.rejects(backup.verify(daily, true), /inconsistent local backup/);
    await assert.rejects(backup.restore(daily, target, true), /inconsistent local backup/);
    await assert.rejects(fs.stat(target), { code: "ENOENT" });
  });
}
