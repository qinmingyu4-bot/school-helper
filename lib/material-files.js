"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const trace = require("./request-trace");
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const root = (databaseFile) => path.join(path.dirname(databaseFile), "material-files");
function directory(databaseFile, userId, courseId, id) {
  return path.join(root(databaseFile), hash(JSON.stringify([userId, courseId])), hash(id));
}
async function write(databaseFile, userId, courseId, id, value) {
  const bytes = Buffer.from(JSON.stringify(value)), digest = hash(bytes);
  const dir = directory(databaseFile, userId, courseId, id);
  await checkDirectory(path.dirname(databaseFile), dir);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${digest}.json`), temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
    await fs.rename(temporary, file);
  } finally { await fs.unlink(temporary).catch(() => {}); }
  return { version: 1, digest, bytes: bytes.length };
}
async function identical(databaseFile, userId, courseId, id, reference, value) {
  if (reference?.version !== 1) return false;
  const bytes = Buffer.from(JSON.stringify(value));
  if (reference.bytes !== bytes.length || reference.digest !== hash(bytes)) return false;
  const dir = directory(databaseFile, userId, courseId, id);
  await checkDirectory(path.dirname(databaseFile), dir);
  const target = path.join(dir, reference.digest + ".json");
  try {
    const stat = await fs.lstat(target);
    return stat.isFile() && stat.size === bytes.length && (await fs.readFile(target)).equals(bytes);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}
async function read(databaseFile, userId, courseId, id, reference) {
  if (reference?.version !== 1 || !/^[a-f0-9]{64}$/.test(reference.digest)) throw Object.assign(new Error("Invalid private material reference."), { materialIssue: "corrupt" });
  const readTime = trace.timer("file");
  const bytes = await fs.readFile(path.join(directory(databaseFile, userId, courseId, id), `${reference.digest}.json`)).catch(error => {
    if (error.code === "ENOENT") error.materialIssue = "missing";
    throw error;
  });
  readTime?.();
  if (bytes.length !== reference.bytes || hash(bytes) !== reference.digest) throw Object.assign(new Error("Saved material failed integrity verification."), { materialIssue: "corrupt" });
  try { return JSON.parse(bytes.toString("utf8")); }
  catch (error) { throw Object.assign(error, { materialIssue: "corrupt" }); }
}
async function checkDirectory(base, dir) {
  const relative = path.relative(base, dir);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw Error("Invalid private file path.");
  for (const part of relative.split(path.sep)) {
    base = path.join(base, part);
    const stat = await fs.lstat(base).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (!stat) return;
    if (!stat.isDirectory()) throw Error("Unexpected private file path.");
  }
}
async function remove(databaseFile, userId, courseId, id) {
  const dir = directory(databaseFile, userId, courseId, id);
  await checkDirectory(path.dirname(databaseFile), dir);
  await fs.rm(dir, { recursive: true, force: true });
}
async function snapshot(databaseFile, state, destination) {
  const entries = [];
  for (const record of Object.values(state.materials || {})) if (record.file) {
    const original = path.join(directory(databaseFile, record.userId, record.courseId, record.id), `${record.file.digest}.json`);
    await read(databaseFile, record.userId, record.courseId, record.id, record.file);
    const relative = path.relative(root(databaseFile), original), target = path.join(destination, relative);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.copyFile(original, target, require("node:fs").constants.COPYFILE_EXCL);
    await fs.chmod(target, 0o600);
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Private file snapshot is not independent.");
    const saved = await fs.readFile(target);
    if (hash(saved) !== record.file.digest) throw new Error("Private file backup verification failed.");
    entries.push({ name: relative, bytes: saved.length, sha256: record.file.digest });
  }
  return entries;
}
module.exports = { write, read, remove, root, hash, snapshot, checkDirectory, identical };
