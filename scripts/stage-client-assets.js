"use strict";

// Use only a verified checkout and a trusted archive for the same audience.
// Never mix unapproved or private beta assets into a public deployment.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const entries = { index: "app", login: "login", landing: "landing", "sample-course": "sample-course" };

async function readAsset(assets, name) {
  let status, bytes;
  await assets.send({ method: "GET", headers: {} }, {
    writeHead(code) { status = code; }, end(data) { bytes = data; }
  }, name, new URL(name, "http://localhost"));
  if (status !== 200 || !Buffer.isBuffer(bytes)) throw new Error("Missing release resource");
  return bytes;
}

async function snapshot(root) {
  const directory = path.join(root, "public");
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error("Expected an archive public directory");
  const assets = require(path.join(root, "lib/static-assets.js")).createStaticAssets(directory, {});
  await assets.prepare();
  const files = new Map();
  for (const [page, key] of Object.entries(entries)) {
    const html = (await readAsset(assets, "/" + page + ".html")).toString();
    for (const ext of ["js", "css"]) {
      const pattern = new RegExp('(?:src|href)="(/assets/' + key + '\\.([a-f0-9]{24})\\.' + ext + ')"', "g");
      const found = [...html.matchAll(pattern)];
      if (found.length !== 1) throw new Error("Unexpected entry bundle count for " + page);
      const [, url, digest] = found[0];
      const bytes = await readAsset(assets, url);
      if (createHash("sha256").update(bytes).digest("hex").slice(0, 24) !== digest) {
        throw new Error("Unexpected release bundle digest");
      }
      files.set(url, bytes);
    }
  }
  return files;
}

const filePattern = /^(?:app|login|landing|sample-course)\.([a-f0-9]{24})\.(?:js|css)$/;
const MAX_BYTES = 64 * 1024 * 1024, MAX_FILES = 64;
async function stageClientAssets(currentRoot, targetArchive, { check = false } = {}) {
  const current = await fs.realpath(currentRoot);
  const target = await fs.realpath(targetArchive);
  if (current === target) throw new Error("Expected two distinct release trees");
  const publicDir = path.join(current, "public");
  const destination = path.join(publicDir, "assets");
  const source = await snapshot(current);
  for (const [url, bytes] of await snapshot(target)) {
    if (source.has(url) && !source.get(url).equals(bytes)) throw new Error("Entry bundle collision");
    source.set(url, bytes);
  }
  const required = new Map([...source].map(([url, bytes]) => [path.basename(url), bytes]));
  const dir = await fs.lstat(destination).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (dir && !dir.isDirectory()) throw new Error("Unsafe public asset directory");
  // Older approved bundles remain available. Never delete unknown files or
  // silently evict an active client. A full directory requires manual review.
  const names = dir ? await fs.readdir(destination) : [];
  if (names.length > MAX_FILES) throw new Error("Too many retained assets");
  let retained = 0;
  for (const name of names) {
    const match = filePattern.exec(name);
    if (!match) throw new Error("Unrecognized file in asset directory");
    const file = path.join(destination, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES - retained) throw new Error("Unsafe or oversized retained bundle");
    const bytes = await fs.readFile(file);
    if (createHash("sha256").update(bytes).digest("hex").slice(0, 24) !== match[1] ||
        (required.has(name) && !required.get(name).equals(bytes))) throw new Error("Retained bundle mismatch");
    retained += bytes.length;
    required.delete(name);
  }
  const added = [...required.values()].reduce((sum, data) => sum + data.length, 0);
  if (names.length + required.size > MAX_FILES || retained + added > MAX_BYTES) throw new Error("Retained asset limit exceeded");
  const space = await fs.statfs(dir ? destination : publicDir);
  if (space.bavail * space.bsize < added + 128 * 1024 * 1024) throw new Error("Insufficient free space for release assets");
  const result = { checked: source.size, existing: names.length, pending: required.size, bytes: added };
  if (check || !required.size) return result;
  if (!dir) await fs.mkdir(destination, { mode: 0o700 });
  const staging = await fs.mkdtemp(path.join(current, ".prior-client-"));
  try {
    for (const [name, bytes] of required) {
      // No incomplete bytes on a public URL, and no replacement on collision.
      const temp = path.join(staging, name);
      const file = path.join(destination, name);
      await fs.writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
      if (!(await fs.readFile(temp)).equals(bytes)) throw new Error("Incomplete staged asset");
      await fs.link(temp, file);
      await fs.unlink(temp);
      if (!(await fs.readFile(file)).equals(bytes)) throw new Error("Retained bundle mismatch");
    }
  } finally {
    await fs.rm(staging, { force: true, recursive: true });
  }
  return { ...result, written: required.size, pending: 0 };
}

if (require.main === module) {
  const [, , root, archive, flag] = process.argv;
  if (!root || !archive || process.argv.length > 5 || (flag !== undefined && flag !== "--check")) {
    throw new Error("Expected current checkout, target archive and optional --check");
  }
  stageClientAssets(root, archive, { check: flag === "--check" }).then(result => console.log("Entry assets:", result))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { stageClientAssets };
