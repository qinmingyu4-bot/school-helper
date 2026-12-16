"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

// Cross-version runs are opt-in, using two separate checkouts in one temporary directory.
async function recoveryRoot() {
  const requested = process.env.STUDY_ROLLBACK_ROOT;
  if (requested === undefined) return root;
  assert.ok(path.isAbsolute(requested), "Use an absolute checkout path");
  const here = await fs.realpath(root), other = await fs.realpath(requested);
  const parent = path.dirname(here);
  assert.notEqual(other, here);
  assert.equal(path.dirname(other), parent);
  const temp = await fs.realpath(os.tmpdir());
  // The isolated runner overrides TMPDIR to a child of the temporary workspace.
  assert.ok(path.dirname(parent) === temp || path.dirname(parent) === await fs.realpath("/tmp"));
  for (const dir of [here, other]) {
    for (const file of [".env", ".env.beta"]) await assert.rejects(fs.lstat(path.join(dir, file)), { code: "ENOENT" });
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")).name, "studybridge-cloud");
    for (const module of ["database", "study-index", "study-jobs"]) {
      const file = path.join(dir, "lib", module + ".js");
      assert.equal(await fs.realpath(file), file);
    }
  }
  return other;
}

module.exports = { root, recoveryRoot };
