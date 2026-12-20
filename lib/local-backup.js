"use strict";
// Local release backups and scheduled snapshots share one file inventory.
// Recovery only works in a newly created directory. Never trust a path in a manifest.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { planCreative } = require("./backup-creative");
const { planImports, prepareRestoredImports } = require("./backup-imports");
const checksum = value => createHash("sha256").update(value).digest("hex");
const validate = ok => { if (!ok) throw Error("Incomplete or inconsistent local backup."); };
function unchanged(ok) {
  if (!ok) throw Object.assign(new Error("Source changed during snapshot."), {code:"SNAPSHOT_CHANGED"});
}

const missing = error => { if (error.code !== "ENOENT") throw error; };

function layout(location, daily = false) {
  const root = daily ? location + ".assets" : location;
  return {
    db: daily ? location : path.join(root, "database.json"),
    materials: daily ? location + ".materials" : path.join(root, "material-files"),
    imports: path.join(root, "class-note-imports"),
    creative: path.join(root, "creative-files"),
    manifest: path.join(root, "manifest.json")
  };
}

async function directory(root) {
  const stat = await fs.lstat(root);
  validate(stat.isDirectory());
}

async function read(file) {
  // Database, manifest and settings must never share their storage with
  // another directory entry. Check and read the same descriptor.
  const fh = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    validate(stat.isFile() && stat.nlink === 1);
    return await fh.readFile();
  } finally { await fh.close(); }
}

function materialPlan(state) {
  const entries = [];
  for (const [key, row] of Object.entries(state.materials || {})) {
    if (!row.file) continue;
    const { userId, courseId, id, file } = row;
    validate([userId, courseId, id].every(s => typeof s === "string" && s.length));
    validate(key === [userId, courseId, id].join("#") && file.version === 1 &&
      /^[a-f0-9]{64}$/.test(file.digest) && Number.isSafeInteger(file.bytes) && file.bytes > 0);
    const name = [checksum(JSON.stringify([userId, courseId])), checksum(id), file.digest + ".json"].join("/");
    entries.push({ name, bytes: file.bytes, sha256: file.digest, owner: userId });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function checkState(state) {
  for (const k of ["users","courses","documents","messages"]) {
    validate(state[k] && typeof state[k] === "object" && !Array.isArray(state[k]));
  }
}

// Plans always come from actual directory entries or the database, never from
// untrusted manifest names. Avoid retaining references to the live filesystem.
async function plan(source, state) {
  return {
    materialFiles: materialPlan(state),
    importInventory: await planImports(source.imports, state),
    creativeInventory: await planCreative(source.creative, state)
  };
}

async function checkSpace(dir, entries, bytes, copies = 1) {
  const disk = await fs.statfs(dir);
  const required = Object.values(entries).flat().reduce((n, f) => n + f.bytes + 4096, bytes);
  const reserve = Math.max(256 * 1024 * 1024, disk.blocks * disk.bsize * 0.05);
  validate(disk.bavail * disk.bsize > required * copies + reserve);
}

async function checkFile(root, row, dest, legacyMaterialSource = false) {
  const parts = row.name.split("/");
  validate(parts.every(p => p && p !== ".." && p !== "." && !/[\\:]/.test(p)));
  const source = path.join(root, ...parts);
  validate(await fs.realpath(source) === path.join(await fs.realpath(path.dirname(root)), path.basename(root), ...parts));
  validate((await fs.lstat(source)).isFile());
  let file = source;
  if (dest) {
    file = path.join(dest, ...parts);
    await fs.mkdir(path.dirname(file), {recursive:true, mode:0o700});
    await fs.copyFile(source, file, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    await fs.chmod(file, 0o600);
  }
  const fh = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    validate(stat.isFile() && stat.size === row.bytes && (stat.nlink === 1 || (legacyMaterialSource && !dest && stat.nlink > 1)));
    const hash = createHash("sha256");
    for await (const chunk of fh.createReadStream({autoClose:false})) hash.update(chunk);
    validate(hash.digest("hex") === row.sha256);
  } finally { await fh.close(); }
}

async function copyEntries(from, to, entries) {
  for (const [kind, records] of [["materials",entries.materialFiles],["creative",entries.creativeInventory],["imports",entries.importInventory]]) {
    for (const row of records) await checkFile(from[kind], row, to[kind]);
  }
}

// Owned temporary tree; publish the manifest with a single operation only
// after re-reading all copies. Existing snapshots must never be overwritten.
async function writeExclusive(file, bytes) {
  const tmp = file + "." + randomUUID() + ".part";
  await fs.writeFile(tmp, bytes, {flag:"wx", mode:0o600});
  try {
    validate((await fs.readFile(tmp)).equals(bytes));
    await fs.link(tmp, file);
  } finally { await fs.unlink(tmp); }
}

async function verifyLive(database, destination, copies) {
  const data = await read(database);
  const state = JSON.parse(data);
  checkState(state);
  const source = layout(path.dirname(database));
  const entries = await plan(source, state);
  if (destination) await checkSpace(destination, entries, data.length, copies);
  // Old daily material snapshots hard-linked their source. The source may
  // still have these links. Every new copy must stand alone and match its digest.
  for (const row of entries.materialFiles) await checkFile(source.materials, row, undefined, true);
  return entries;
}

async function preflight(database, destination, { rehearse = false } = {}) {
  if (!destination) throw Error("Missing backup destination.");
  return verifyLive(database, destination, rehearse ? 2 : 1);
}

async function capture(database, state, target, dbBytes, currentState) {
  checkState(state);
  const source = layout(path.dirname(database));
  for (const dir of [source.materials, source.creative, source.imports]) {
    const parent = await fs.realpath(path.dirname(target.manifest));
    const reserved = path.join(await fs.realpath(path.dirname(dir)), path.basename(dir));
    validate(parent !== reserved && !parent.startsWith(reserved + path.sep));
  }
  const entries = await plan(source, state);
  await checkSpace(path.dirname(target.manifest), entries, dbBytes);
  await copyEntries(source, target, entries);
  // A queued import may complete independently of the database. Reject a
  // moving snapshot; never block unrelated users on a long copy operation.
  unchanged(isDeepStrictEqual(await planImports(source.imports, state), entries.importInventory));
  if (currentState) {
    const current = await currentState();
    // LocalStore writes create a new tree. Edits to unrelated chats, notes
    // or materials after the cut belong to the next snapshot. Detect an
    // import that was committed and cleared before the first queue scan.
    for (const id of Object.keys(current.documents)) {
      if (/^doc_[a-f0-9-]{36}$/i.test(id)) unchanged(Object.hasOwn(state.documents, id));
    }
  }
  return { snapshotVersion:2, ...entries, creativeFiles:entries.creativeInventory.length>0 };
}

async function verify(location, daily = false) {
  const source = layout(path.resolve(location), daily);
  await directory(path.dirname(source.manifest));
  const m = JSON.parse(await read(source.manifest));
  validate(m.format === 1 && m.snapshotVersion === 2 && m.mode === "local");
  if (m.environmentSha256) {
    validate(!daily && checksum(await read(path.join(path.dirname(source.db), "environment.env"))) === m.environmentSha256);
  }
  const db = await read(source.db);
  validate(m.files?.length === 1 && m.files[0].name === "database.json" &&
    m.files[0].sha256 === checksum(db) && m.files[0].bytes === db.length);
  const state = JSON.parse(db);
  checkState(state);
  const entries = await plan(source, state);
  for (const [key, values] of Object.entries(entries)) validate(isDeepStrictEqual(m[key], values));
  for (const row of entries.materialFiles) await checkFile(source.materials, row);
  return { state, source, entries, db };
}

async function restore(location, destination, daily = false) {
  destination = path.resolve(destination);
  const parent = await fs.realpath(path.dirname(destination));
  const target = layout(destination);
  const { state, source, entries, db } = await verify(location, daily);
  for (const reserved of [path.dirname(source.manifest), source.materials]) {
    const real = await fs.realpath(reserved).catch(missing);
    if (real) validate(parent !== real && !parent.startsWith(real + path.sep));
  }
  await checkSpace(parent, entries, db.length);
  await fs.mkdir(destination, {mode:0o700}); // no recursive mkdir, no overwrite or merge
  try {
    await copyEntries(source, target, entries);
    await writeExclusive(target.db, db);
    const jobs = await prepareRestoredImports(target.imports, state);
    return { jobs, materials:entries.materialFiles.length, creative:entries.creativeInventory.length };
  } catch (error) {
    await fs.rm(destination, {recursive:true, force:true});
    throw error;
  }
}

async function dailySnapshot(db, location) {
  try {
    return await createDaily(db, location);
  } catch (error) {
    if (error.code !== "SNAPSHOT_CHANGED" && error.code !== "ENOENT") throw error;
    return createDaily(db, location);
  }
}

async function createDaily(db, location) {
  const dir = path.dirname(location);
  await fs.mkdir(dir, {recursive:true, mode:0o700});
  await directory(dir);
  validate(await fs.realpath(dir) !== await fs.realpath(path.dirname(db.local.file)));
  const temp = await fs.mkdtemp(path.join(dir, ".sb-backup-"));
  const stage = layout(temp);
  const final = layout(location, true);
  const moved = [];
  try {
    const current = () => db.local.read(s => s);
    const state = await current();
    validate((await fs.lstat(db.local.file)).isFile());
    const data = Buffer.from(JSON.stringify(state));
    const entries = await capture(db.local.file, state, stage, data.length, current);
    const manifest = {format:1, mode:"local", createdAt:new Date().toISOString(), ...entries,
      files:[{name:"database.json", bytes:data.length, sha256:checksum(data)}]};
    await writeExclusive(stage.manifest, Buffer.from(JSON.stringify(manifest)));
    validate(!await fs.lstat(final.db).catch(missing) && !await fs.lstat(final.materials).catch(missing));
    const assets = path.dirname(final.manifest);
    await fs.mkdir(assets, {mode:0o700});
    moved.push(assets);
    for (const key of ["manifest","creative","imports","materials"]) {
      if (!await fs.lstat(stage[key]).catch(missing)) continue;
      if (key === "materials") {
        validate(!await fs.lstat(final[key]).catch(missing));
        moved.push(final[key]);
      }
      await fs.rename(stage[key],final[key]);
    }
    // The JSON is the visibility marker for this and older app versions.
    await writeExclusive(final.db,data);
  } catch (error) {
    for (const entry of moved) await fs.rm(entry,{recursive:true,force:true});
    throw error;
  } finally {
    await fs.rm(temp,{recursive:true,force:true});
  }
}

module.exports = { verifyLive, preflight, capture, layout, dailySnapshot, verify, restore, writeExclusive };
