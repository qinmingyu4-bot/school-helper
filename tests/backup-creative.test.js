"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { planCreative } = require("../lib/backup-creative");

const hash = data => createHash("sha256").update(data).digest("hex");
const alice = hash("alice");
async function setup(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb-creative-backup-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "creative-files");
  const job = { userId: "alice", id: "job", status: "ready", files: [{ id: "final", size: 4 }], referenceFiles: [{ id: "ref" }] };
  const state = { users: { alice: { id: "alice" }, bob: { id: "bob" } }, creativeJobs: { job } };
  const put = async (name, data) => {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
    return file;
  };
  return { tmp, root, job, state, put };
}

test("creative manifest hashes every file by owner and path, sorts deterministically and preserves legacy content", async t => {
  const { root, state, put } = await setup(t);
  const sample = Buffer.alloc(256 * 1024 + 7, 42);
  const ref = await put(alice + "/job/ref", sample);
  await put("legacy/job/old.txt", "other");
  await put(alice + "/job/final", "text");
  const before = await fs.stat(ref);
  const list = await planCreative(root, state);
  assert.deepEqual(list, [
    { name: alice + "/job/final", owner: "alice", bytes: 4, sha256: hash("text") },
    { name: alice + "/job/ref", owner: "alice", bytes: sample.length, sha256: hash(sample) },
    { name: "legacy/job/old.txt", owner: null, bytes: 5, sha256: hash("other") }
  ]);
  assert.equal(before.mtimeMs, (await fs.stat(ref)).mtimeMs);
  assert.deepEqual(await planCreative(root, state), list);
  await put(alice + "/job/final", "diff");
  assert.notEqual((await planCreative(root, state))[0].sha256, list[0].sha256);
});

test("ready outputs and reference files must exist under the right owner, with matching metadata", async t => {
  const { root, state, put, job } = await setup(t);
  await assert.rejects(planCreative(root, state));
  await put(alice + "/job/final", "text");
  await put(hash("bob") + "/job/ref", "other user's file");
  await assert.rejects(planCreative(root, state));
  await put(alice + "/job/ref", "");
  await assert.rejects(planCreative(root, state));
  await put(alice + "/job/ref", "ok");
  assert.equal((await planCreative(root, state)).length, 3);
  job.files[0].size = 10;
  await assert.rejects(planCreative(root, state));
  job.files[0] = { id: "../final" };
  await assert.rejects(planCreative(root, state));
  job.files = [];
  await assert.rejects(planCreative(root, state));
});

test("older material-backed creative files can be restored without a creative directory", async t => {
  const { root, state } = await setup(t);
  const legacy = id => ({ id, userId: "alice", courseId: "_creative", value: { base64: Buffer.from("data").toString("base64") } });
  const ref = legacy("job#ref");
  state.materials = { "alice#_creative#job#final": legacy("job#final"), "alice#_creative#job#ref": ref };
  assert.deepEqual(await planCreative(root, state), []);
  ref.value.base64 = "broken";
  await assert.rejects(planCreative(root, state));
  delete ref.value;
  ref.file = { version: 1, digest: hash("data"), bytes: 4 };
  assert.deepEqual(await planCreative(root, state), []);
  ref.userId = "bob";
  await assert.rejects(planCreative(root, state));
});

test("a failed or interrupted job need not retain inputs, but existing files are still included", async t => {
  const { root, state, put, job } = await setup(t);
  await put(alice + "/job/partial", "tmp");
  for (const status of ["failed", "canceled", "checking", "preparing", "generating"]) {
    job.status = status;
    assert.equal((await planCreative(root, state))[0].name, alice + "/job/partial");
  }
});

test("creative backup refuses links, unsafe names, and non-absolute roots", async t => {
  const { root, tmp, put } = await setup(t);
  const source = await put("x", "old");
  const linked = path.join(root, "link");
  await fs.link(source, linked);
  await assert.rejects(planCreative(root, {}));
  await fs.unlink(linked);
  await fs.symlink(tmp, linked);
  await assert.rejects(planCreative(root, {}));
  await fs.unlink(linked);
  await fs.symlink(root, path.join(tmp, "alias"));
  await assert.rejects(planCreative(path.join(tmp, "alias") + path.sep, {}));
  await assert.rejects(planCreative("creative-files", {}));
  await assert.rejects(planCreative(root + "/../creative-files", {}));
  await put("unsafe\\name", "old");
  await assert.rejects(planCreative(root, {}));
});
