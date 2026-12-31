"use strict";
// Offline only. Never install a reconstructed tree over a live data directory.
const fs = require("node:fs/promises");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");
const snapshots = require("../lib/local-backup");
const { stoppedReady } = require("../lib/study-transition");
const { marker, hash, read, head, check, privateDir, eventName, apply, initialize } = require("../lib/release-journal");

const kinds = { materials: "materialFiles", creative: "creativeInventory", imports: "importInventory" };
const indexed = rows => new Map(rows.map(row => [row.name, row.sha256]));
function prune(table, prefix) {
  for (const key of table.keys()) if (key.startsWith(prefix)) table.delete(key);
}

async function replay(backup, until) {
  await privateDir(backup);
  const { manifest, db, entries } = await snapshots.verify(backup);
  const dir = path.join(backup, "journal");
  await privateDir(dir);
  await privateDir(path.join(dir,"blobs"));
  const tip = await head(dir);
  const limit = until ?? tip.count;
  check(Number.isSafeInteger(limit) && limit >= 0 && limit <= tip.count);
  let last = hash(manifest), database = hash(db), body = db;
  check(tip.base === last);
  const names = await fs.readdir(dir);
  check(names.length === tip.count + 2 && names.includes("HEAD") && names.includes("blobs"));
  const assets = {}, originals = {};
  for (const [kind, key] of Object.entries(kinds)) {
    originals[kind] = indexed(entries[key]);
    assets[kind] = new Map(originals[kind]);
  }
  for (let i = 1; i <= limit; i++) {
    const bytes = await read(path.join(dir, eventName(i)));
    const record = JSON.parse(bytes);
    check(record.count === i && record.parent === last);
    const change = record.change;
    if (change.type === "database") {
      body = await apply(body, change.patch);
      database = hash(body);
    } else if (change.type === "creative") {
      assets.creative.set(change.name, change.digest);
    } else if (change.type === "removeCreative") {
      prune(assets.creative, change.prefix);
    } else {
      check(change.type === "import" && /^[a-f0-9-]{36}$/i.test(change.id));
      prune(assets.imports, change.id + "/");
      for (const [name, digest] of Object.entries(change.files)) assets.imports.set(change.id + "/" + name, digest);
    }
    check(record.database === database);
    last = hash(bytes);
  }
  if (limit === tip.count) check(last === tip.last && database === tip.database);
  else {
    // An earlier point is for forensic comparison only. Verify the entire
    // chain before trusting a prefix, including the first excluded event.
    await replay(backup);
    check(JSON.parse(await read(path.join(dir, eventName(limit + 1)))).parent === last);
  }
  check(same(await head(dir), tip));
  const state = JSON.parse(body);
  assets.materials = indexed(snapshots.materialPlan(state));
  return { tip, assets, originals, state, limit, database, dir, manifest: JSON.parse(manifest) };
}

function safeName(name, digest) {
  check(typeof name === "string" && name.split("/").every(n => n && n !== "." && n !== ".." && !/[\\:\x00-\x1f]/.test(n)));
  check(/^[a-f0-9]{64}$/.test(digest));
}
async function copy(result, dest) {
  const { assets, originals, dir, state, database, tip, limit } = result;
  const src = snapshots.layout(path.dirname(dir)), output = snapshots.layout(dest);
  for (const [kind, rows] of Object.entries(assets)) {
    for (const [name, digest] of rows) {
      safeName(name, digest);
      const original = originals[kind].get(name) === digest;
      const source = original ? path.join(src[kind], name) : path.join(dir, "blobs", digest);
      check(await fs.realpath(source) === source);
      const bytes = await read(source);
      check(hash(bytes) === digest);
      const file = path.join(output[kind], name);
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await snapshots.writeExclusive(file, bytes);
    }
  }
  const db = Buffer.from(JSON.stringify(state));
  check(hash(db) === database);
  await snapshots.writeExclusive(output.db, db);
  const inventory = await snapshots.verifyLive(output.db);
  for (const [kind, key] of Object.entries(kinds)) check(same(indexed(inventory[key]), assets[kind]));
  const manifest = { format: 1, snapshotVersion: 2, mode: "local", ...inventory,
    creativeFiles: assets.creative.size > 0, files: [{ name: "database.json", bytes: db.length, sha256: database }],
    journalBase: tip.base, journalCount: limit, evidenceOnly: limit !== tip.count || !stoppedReady(state) };
  await snapshots.writeExclusive(output.manifest, Buffer.from(JSON.stringify(manifest)));
  await snapshots.verify(dest);
  check(same(await head(dir), tip));
  return manifest;
}

// Build privately, verify, then expose as a new directory. A failed replay
// can delete only its own temporary files, never a caller-supplied tree.
async function reconstruct(backup, destination, until) {
  const result = await replay(backup, until);
  const parent = await fs.realpath(path.dirname(destination));
  const live = path.dirname(result.manifest.databaseFile);
  for (const folder of [backup, live]) check(parent !== folder && !parent.startsWith(folder + path.sep));
  check(destination === path.join(parent, path.basename(destination)));
  await fs.mkdir(destination, { mode: 0o700 });
  try {
    const output = path.join(destination, "recovered");
    await fs.mkdir(output, { mode: 0o700 });
    const manifest = await copy(result, output);
    return { count: result.limit, evidenceOnly: manifest.evidenceOnly };
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true });
    throw error;
  }
}

async function compare(root, previous, target, temporary) {
  const config = JSON.parse(await read(marker(root)));
  check(config.previous === previous && config.target === target);
  const backup = path.dirname(config.dir);
  const result = await replay(backup);
  const m = result.manifest;
  check(config.base === result.tip.base && config.file === m.databaseFile && m.previousCommit === previous && m.targetCommit === target);
  check(stoppedReady(result.state));
  const live = await snapshots.verifyLive(config.file);
  check(hash(JSON.stringify(JSON.parse(await read(config.file)))) === result.database);
  for (const [kind,key] of Object.entries(kinds)) check(same(indexed(live[key]), result.assets[kind]));
  const dir = await fs.mkdtemp(path.join(temporary, ".replay-"));
  try { await copy(result, dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
  return result.limit;
}

// Retire the window only after a separate, stopped and independently
// restored closing backup. The old journal remains private and replayable.
async function seal(root, parent, previous, target, config) {
  const { execFileSync } = require("node:child_process");
  const git = (...args) => execFileSync("git", args, { cwd:root, encoding:"utf8" }).trim();
  const { directory } = require("../lib/study-transition");
  const { instance } = require("./study-transition");
  const { backupRelease, verifyReleaseCopy, verifyFrozen } = require("./release-backup");
  const owner = path.join(directory(root), "release");
  async function stopped() {
    const process = instance(root);
    check(process.pid === 0 && process.pm2_env.status === "stopped" && process.pm2_env.exit_code === 0);
    check(git("rev-parse","HEAD") === target && !git("status","--porcelain","--untracked-files=no"));
    check((await read(owner)).toString() === target);
    check(!(await fs.readdir(directory(root))).some(f=>f.startsWith("stop.")));
  }
  await stopped();
  const record = JSON.parse(await read(marker(root)));
  check(path.dirname(path.dirname(record.dir)) === parent);
  await compare(root, previous, target, parent);
  const closing = await fs.mkdtemp(path.join(parent,"closed-"));
  const manifest = await backupRelease({ root, directory:closing, previousCommit:target, targetCommit:target, env:config });
  const tmp = await fs.mkdtemp(path.join(parent,".close-test-"));
  try { await verifyReleaseCopy(closing, tmp, manifest, root); }
  finally { await fs.rm(tmp,{ recursive:true,force:true }); }
  await stopped();
  await verifyFrozen(root, manifest);
  check(same(JSON.parse(await read(marker(root))), record));
  await fs.writeFile(path.join(closing,"closed-recovery.json"), JSON.stringify(record), { flag:"wx",mode:0o600,flush:true });
  await fs.unlink(marker(root));
}

async function main([mode, root, dir, previous, target, ...extra]) {
  process.umask(0o077);
  check(!extra.length && path.isAbsolute(root) && path.isAbsolute(dir));
  if (mode === "reconstruct") {
    check(!target && (previous === undefined || /^\d+$/.test(previous)));
    const result = await reconstruct(root, dir, previous === undefined ? undefined : Number(previous));
    console.log("Recovered to a new private directory.", result);
    return;
  }
  check(/^[a-f0-9]{40}$/.test(previous) && /^[a-f0-9]{40}$/.test(target));
  const app = require("./study-transition").instance(root);
  check(app.pid === 0 && app.pm2_env.status === "stopped" && app.pm2_env.exit_code === 0);
  const config = require("../lib/file-environment").fileEnvironment(
    await fs.readFile(path.join(root, ".env"), "utf8"), { ...app.pm2_env, ...app.pm2_env.env });
  const m = mode === "initialize" ? JSON.parse(await read(path.join(dir,"manifest.json"))) : JSON.parse(await read(marker(root)));
  check(config.STUDYBRIDGE_PRIVATE_BETA !== "true" && (config.STUDYBRIDGE_DB || "local") === "local");
  check(path.resolve(root, config.LOCAL_DB_FILE || ".data/studybridge.json") === (mode === "initialize" ? m.databaseFile : m.file));
  if (mode === "initialize") {
    await initialize(root, dir, previous, target);
  } else {
    if (mode === "seal") {
      await seal(root, dir, previous, target, config);
      return;
    }
    check(mode === "compare");
    console.log("Confirmed journal entries at stopped writer:", await compare(root, previous, target, dir));
  }
}
if (require.main === module) main(process.argv.slice(2)).catch(() => {
  console.error("Unverified recovery. Keep admission closed and preserve the original files.");
  process.exitCode = 1;
});
module.exports = { compare, reconstruct, replay };
