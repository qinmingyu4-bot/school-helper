"use strict";

const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const hash = value => createHash("sha256").update(value).digest("hex");
const validId = id => typeof id === "string" && /^[\w-]{1,100}$/.test(id);
const fail = () => { throw new Error("Creative file backup verification failed."); };

async function fingerprint(file, before, buffer) {
  if (!before.isFile() || before.nlink !== 1) fail();
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const digest = createHash("sha256");
    let bytes = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      bytes += bytesRead;
      digest.update(buffer.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino ||
        bytes !== before.size || bytes !== after.size || before.mtimeMs !== after.mtimeMs) fail();
    return { bytes, sha256: digest.digest("hex") };
  } finally {
    await handle.close();
  }
}

// Match readCreativeFile's fallback for pre-directory artifacts. These bytes
// are covered by the database or the separately verified material manifest.
function checkLegacy(state, job, item) {
  const id = job.id + "#" + item.id;
  const row = state.materials?.[job.userId + "#_creative#" + id];
  if (!row || row.id !== id || row.userId !== job.userId || row.courseId !== "_creative") fail();
  if (row.file) {
    if (row.file.version !== 1 || !/^[a-f0-9]{64}$/.test(row.file.digest) ||
        !Number.isSafeInteger(row.file.bytes) || row.file.bytes <= 0) fail();
    return;
  }
  const encoded = row.value?.base64;
  if (typeof encoded !== "string" || !encoded.length) fail();
  const data = Buffer.from(encoded, "base64");
  if (data.toString("base64") !== encoded || (item.size != null && item.size !== data.length)) fail();
}

async function planCreative(root, state) {
  if (!path.isAbsolute(root) || root.split(path.sep).includes("..")) fail();
  root = path.resolve(root);
  if (root === path.parse(root).root) fail();
  const jobs = state.creativeJobs ?? {};
  if (typeof jobs !== "object" || Array.isArray(jobs)) fail();
  const owners = new Map(Object.keys(state.users ?? {}).map(id => [hash(id), id]));
  const entries = new Map();
  const buffer = Buffer.allocUnsafe(128 * 1024);

  // Preserve the whole legacy tree, including files without job metadata.
  // Never guess ownership from a display filename.
  async function visit(directory, prefix) {
    for (const segment of await fs.readdir(directory)) {
      if (/[/\\:\x00-\x1f\x7f]/.test(segment) || segment === "." || segment === "..") fail();
      const name = prefix + segment;
      const file = path.join(directory, segment);
      const stat = await fs.lstat(file);
      if (stat.isDirectory()) {
        await visit(file, name + "/");
      } else {
        const owner = owners.get(name.split("/", 1)[0]) ?? null;
        entries.set(name, { name, ...await fingerprint(file, stat, buffer), owner });
      }
    }
  }
  const stat = await fs.lstat(root).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (stat) {
    if (!stat.isDirectory()) fail();
    await visit(root, "");
  }

  for (const [id, job] of Object.entries(jobs)) {
    // Failed and canceled jobs release their inputs. The worker may also
    // remove inputs before it publishes the transition from a running state.
    if (job?.status !== "ready") continue;
    if (!validId(id) || job.id !== id || typeof job.userId !== "string" || !job.userId ||
        state.users?.[job.userId]?.id !== job.userId || !Array.isArray(job.files) ||
        !job.files.length || !Array.isArray(job.referenceFiles ?? [])) fail();
    const owner = hash(job.userId);
    for (const item of [...job.files, ...(job.referenceFiles ?? [])]) {
      if (!validId(item?.id)) fail();
      const entry = entries.get(owner + "/" + id + "/" + item.id);
      if (!entry) checkLegacy(state, job, item);
      else if (entry.owner !== job.userId || !entry.bytes || (item.size != null && item.size !== entry.bytes)) fail();
    }
  }
  return [...entries.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

module.exports = { planCreative };
