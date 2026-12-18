"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { backupRelease, fileEnvironment, fileInventory } = require("./release-backup");
const files = require("../lib/material-files");
const { acquireWriter } = require("../lib/local-writer");
const { settled } = require("../lib/service-handoff");

// Reviewed storage implementations from 1.41.1, 25C-3C and 25C-3D. A change
// requires another reader/writer review, not a guess based on version ordering.
const reviewed = {
  "lib/database.js": ["3c8fd518d79517dce9c535e2ec2b59eb190a0c87", "bbcd007b11b01ff54dd0ffdc58aad318c8ffd53d"],
  "lib/material-files.js": ["d2a268ce1e528060d5d88ce9f115ee1f0f52a31e", "136c5d7f3cc0b14b64074a8173586625989ad3ea"],
  "lib/local-store.js": ["65fd2e4768f37a8f0749babf16082cb6f2f80987", "4a536b87eac62c22cf2ad3cb2ee4149a4f4ebd57", "af9cb3ebd39b374f9bdc050a8f9742ed618635c7"],
  "lib/study-job-store.js": ["c32120f973077659fa45fb9b29eb3b6da7a8d806"],
  "lib/ai-cost-store.js": ["e97788d9ce3a4f9cef158ed7913d990392d328ea"],
  "lib/ai-usage-store.js": ["948426afe68e071139df4c9a3290e8612976cff7"]
};
function readers(root, previous, target) {
  for (const version of [previous, target]) {
    assert.match(version, /^[a-f0-9]{40}$/);
    const paths = Object.keys(reviewed);
    const hashes = execFileSync("git", ["rev-parse", ...paths.map(p => version + ":" + p)],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n");
    assert.ok(paths.every((p, i) => reviewed[p].includes(hashes[i])));
  }
}

const map = value => value && typeof value === "object" && !Array.isArray(value);
async function verifyDatabase(file) {
  const raw = await fs.readFile(file);
  const state = JSON.parse(raw);
  assert.ok(["users", "courses", "documents", "messages"].every(key => map(state[key])));
  assert.ok(state.materials === undefined || map(state.materials));
  for (const [key, row] of Object.entries(state.materials || {})) {
    assert.ok([row.userId, row.courseId, row.id].every(x => typeof x === "string" && x));
    assert.equal(key, [row.userId, row.courseId, row.id].join("#"));
    if (Object.hasOwn(row, "file")) {
      assert.ok(!Object.hasOwn(row, "value"));
      await files.read(file, row.userId, row.courseId, row.id, row.file);
    } else {
      assert.ok(Object.hasOwn(row, "value") || (row.id.startsWith("FILENUM#") && map(row.starts) && Number.isSafeInteger(row.next)));
    }
  }
  for (const [id, job] of Object.entries(state.creativeJobs || {})) {
    if (job.status !== "ready") continue;
    assert.ok(job.id === id && /^[\w-]{1,100}$/.test(id) && typeof job.userId === "string" && job.userId);
    assert.ok(Array.isArray(job.files) && job.files.length);
    for (const item of [...job.files, ...(job.referenceFiles || [])]) {
      assert.match(item.id, /^[\w-]{1,100}$/);
      const location = path.join(path.dirname(file), "creative-files", files.hash(job.userId), id, item.id);
      let length;
      try {
        const stats = await fs.lstat(location);
        assert.ok(stats.isFile());
        length = stats.size;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const legacy = state.materials?.[[job.userId, "_creative", id, item.id].join("#")];
        const value = legacy?.file ? await files.read(file, job.userId, "_creative", legacy.id, legacy.file) : legacy?.value;
        const bytes = Buffer.from(value.base64, "base64");
        assert.equal(bytes.toString("base64"), value.base64);
        length = bytes.length;
      }
      assert.ok(length > 0 && (job.files.includes(item) ? length === item.size : true));
    }
  }
  return { digest: files.hash(raw), state };
}

async function verifyCopy(directory, options) {
  const manifest = JSON.parse(await fs.readFile(path.join(directory, "manifest.json"), "utf8"));
  assert.ok(manifest.format === 1 && manifest.mode === "local" &&
    manifest.databaseFile === options.file && manifest.previousCommit === options.previous &&
    manifest.targetCommit === options.target && manifest.port === options.port);
  const saved = await verifyDatabase(path.join(directory, "database.json"));
  const entry = manifest.files.find(row => row.name === "database.json");
  assert.ok(entry?.sha256 === saved.digest);
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const names = new Set(entries.map(entry => entry.name));
  assert.equal(names.has("environment.env"), Object.hasOwn(manifest, "environmentSha256"));
  if (names.has("environment.env")) {
    assert.ok(entries.find(entry => entry.name === "environment.env").isFile());
    assert.ok(files.hash(await fs.readFile(path.join(directory, "environment.env"))) === manifest.environmentSha256);
  }
  assert.ok(map(manifest.privateFiles));
  for (const name of ["creative-files", "class-note-imports"]) {
    assert.equal(names.has(name), Object.hasOwn(manifest.privateFiles, name));
  }
  assert.equal(names.has("creative-files"), manifest.creativeFiles === true);
  for (const [name, inventory] of Object.entries(manifest.privateFiles)) {
    assert.ok(["creative-files", "class-note-imports"].includes(name));
    assert.ok(JSON.stringify(await fileInventory(path.join(directory, name))) === JSON.stringify(inventory));
  }
  return { state: saved.state, creative: manifest.privateFiles["creative-files"] || [] };
}

async function verifyRollback({ root, backup, previous, target, env }) {
  assert.equal(env.STUDYBRIDGE_DB || "local", "local");
  const file = path.resolve(root, env.LOCAL_DB_FILE || ".data/studybridge.json");
  const options = { previous, target, file, port: Number(env.PORT || 3000) };
  const fd = acquireWriter(file);
  try {
    const prior = await verifyCopy(backup, options);
    const before = await verifyDatabase(file);
    assert.ok(settled(before.state));
    // Rehearse recovery with a distinct second snapshot, never by overwriting
    // the current database. The original backup may legitimately be older.
    const directory = await fs.mkdtemp(path.join(backup, "before-rollback-"));
    await backupRelease({ root, directory, env, previousCommit: previous, targetCommit: target });
    const recovered = await verifyCopy(directory, options);
    assert.ok(JSON.stringify(recovered.state) === JSON.stringify(before.state));
    // A given creative output id is immutable. New/deleted outputs and
    // mutable import progress need not match the older snapshot.
    const known = new Map(prior.creative.map(entry => [entry.name, entry.sha256]));
    for (const entry of recovered.creative) {
      if (known.has(entry.name)) assert.ok(known.get(entry.name) === entry.sha256);
    }
    assert.ok(files.hash(await fs.readFile(file)) === before.digest);
    return directory;
  } finally { require("node:fs").closeSync(fd); }
}

async function main() {
  const [action, root, previous, target, backup] = process.argv.slice(2);
  readers(root, previous, target);
  assert.ok(action === "readers" || action === "verify");
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    action === "readers" ? previous : target);
  const apps = JSON.parse(execFileSync("pm2", ["jlist"], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }))
    .filter(entry => entry.name === "studybridge");
  const app = apps[0]?.pm2_env;
  assert.ok(apps.length === 1 && app.exec_mode === "fork_mode" && path.resolve(app.pm_cwd) === path.resolve(root));
  const config = await fs.readFile(path.join(root, ".env"), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const env = fileEnvironment(config, { ...app, ...app.env });
  assert.equal(env.STUDYBRIDGE_DB || "local", "local");
  if (action === "readers") {
    assert.ok(app.status === "online" && Number.isSafeInteger(apps[0].pid) && apps[0].pid > 0);
    return;
  }
  assert.ok(app.status === "stopped" && apps[0].pid === 0);
  await verifyRollback({ root, backup, previous, target, env });
}
if (require.main === module) main().catch(() => {
  console.error("Rollback compatibility or data check failed. Preserve the current database and both releases for review.");
  process.exitCode = 1;
});
module.exports = { readers, verifyDatabase, verifyRollback };
