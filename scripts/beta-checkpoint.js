"use strict";
// Runs as the beta service account, never as the web application. Source
// files are read directly. Do not initialize a server, a DB client or an SDK.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { parseEnv, isDeepStrictEqual, promisify } = require("node:util");
const { verify, preflight, capture, layout, restore, writeExclusive } = require("../lib/local-backup");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const check = ok => { if (!ok) throw Error("Incomplete beta checkpoint."); };

// Keep capacity available to the running web services during the drill.
async function requireMemory(databaseBytes, materialBytes = 0) {
  if (process.platform !== "linux") return;
  const available = Number(/MemAvailable:\s+(\d+)/.exec(await fs.readFile("/proc/meminfo","utf8"))?.[1]) * 1024;
  const reserve = 256 * 1024 ** 2;
  check(available > reserve + 12 * databaseBytes + 5 * materialBytes);
  check(7 * databaseBytes + 4 * materialBytes < 460 * 1024 ** 2);
}

async function readFile(file) {
  const stat = await fs.lstat(file);
  check(stat.isFile() && stat.nlink === 1 && stat.size > 0);
  return fs.readFile(file);
}

async function settings(configRoot, dataRoot) {
  const config = await readFile(path.join(configRoot, "config"));
  const values = parseEnv(config.toString());
  check(values.BETA_DATA_DIR === dataRoot &&
    new URL(values.APP_BASE_URL).origin === "https://beta.studybridge.ink");
  const session = await readFile(path.join(dataRoot, "session.key"));
  check(/^[a-f0-9]{96}$/.test(session.toString().trim()));
  const items = { config, "session.key": session };
  const wx = path.join(configRoot, "wechat.env");
  const optional = await readFile(wx).catch(e => { if (e.code !== "ENOENT") throw e; });
  if (optional) items["wechat.env"] = optional;
  return items;
}

async function auditInFreshProcess(source, restored) {
  const result = await promisify(execFile)(process.execPath, ["--max-old-space-size=512", __filename, "audit", source, restored], {
    env: {}, cwd: path.dirname(restored), timeout: 120000, maxBuffer: 2048
  });
  const coverage = JSON.parse(result.stdout);
  check(coverage.users && Object.values(coverage).every(v => typeof v === "boolean"));
  return coverage;
}

async function checkpoint({ root, configRoot, dataRoot, previous, onStage = () => {} }) {
  const real = await fs.realpath(root);
  const data = await fs.realpath(dataRoot);
  const stat = await fs.lstat(root);
  check(stat.isDirectory() && !(stat.mode & 0o077) && (await fs.readdir(root)).length === 0);
  check(real !== data && !real.startsWith(data + path.sep) && /^[0-9a-f]{40}$/.test(previous));
  const dbFile = path.join(dataRoot, "beta.json");
  const source = path.join(real, "snapshot");
  const isolated = path.join(real, "drill");
  const params = path.join(real, "settings");
  const stage = layout(source);
  const createdAt = new Date().toISOString();
  onStage("configuration");
  const config = await settings(configRoot, dataRoot);
  await requireMemory((await fs.lstat(dbFile)).size);
  const dataBytes = await readFile(dbFile);
  const state = JSON.parse(dataBytes);
  check(Object.keys(state.users || {}).length > 0);
  onStage("inventory");
  const initial = await preflight(dbFile, real);
  const largest = initial.materialFiles.reduce((n, e) => Math.max(n, e.bytes), 0);
  await requireMemory(dataBytes.length, largest);
  const bytes = Object.values(initial).flat().reduce((n, f) => n + f.bytes + 4096, dataBytes.length);
  const disk = await fs.statfs(real);
  check(disk.bavail * disk.bsize > 2 * bytes + Math.max(512 * 1024 ** 2, disk.blocks * disk.bsize * 0.05));
  await fs.mkdir(source, { mode: 0o700 });
  await fs.mkdir(params, { mode: 0o700 });
  onStage("capture");
  const inventory = await capture(dbFile, state, stage, dataBytes.length);
  for (const key of Object.keys(initial)) check(isDeepStrictEqual(initial[key], inventory[key]));
  await writeExclusive(stage.db, dataBytes);
  const configHashes = {};
  for (const [name, bytes] of Object.entries(config)) {
    const copy = path.join(params, name);
    await writeExclusive(copy, bytes);
    check((await readFile(copy)).equals(bytes));
    configHashes[name] = hash(bytes);
  }
  const manifest = { format: 1, mode: "local", createdAt, previous, ...inventory,
    files: [{ name: "database.json", bytes: dataBytes.length, sha256: hash(dataBytes) }] };
  await writeExclusive(stage.manifest, Buffer.from(JSON.stringify(manifest)));
  onStage("restore");
  const start = Date.now();
  try {
    await restore(source, isolated);
    const restoreMs = Date.now() - start;
    onStage("business-read");
    await requireMemory(dataBytes.length, largest);
    const first = await auditInFreshProcess(source, isolated);
    check(isDeepStrictEqual(first, await auditInFreshProcess(source, isolated)));
    onStage("consistency");
    const again = await preflight(dbFile, real);
    check(isDeepStrictEqual(initial, again));
    check((await readFile(dbFile)).equals(dataBytes));
    check(isDeepStrictEqual(config, await settings(configRoot, dataRoot)));
    for (const [name, digest] of Object.entries(configHashes)) {
      check(hash(await readFile(path.join(params, name))) === digest);
    }
    const receipt = { previous, createdAt, checkedAt: new Date().toISOString(), restoreMs,
      configHashes, manifestHash: hash(await readFile(stage.manifest)), coverage: first };
    await writeExclusive(path.join(real, "receipt.json"), Buffer.from(JSON.stringify(receipt)));
    return { createdAt, restoreMs, coverage: first };
  } finally {
    // This fresh, private parent was empty at entry. Keep the verified
    // checkpoint separate from the disposable drill directory.
    await fs.rm(isolated, { recursive: true, force: true });
  }
}

async function main() {
  process.umask(0o077);
  const [action, root, value, ...extras] = process.argv.slice(2);
  check(!extras.length && path.isAbsolute(root));
  if (action === "audit") {
    const { verifyBetaRestore } = require("../lib/verify-beta-restore");
    const result = await verifyBetaRestore(await verify(root), value);
    process.stdout.write(JSON.stringify(result));
    return;
  }
  check(action === "save" && /^\/var\/lib\/sb-beta-checkpoint\.[A-Za-z0-9]{12}$/.test(root));
  const current = "/opt/studybridge-beta/current/.release-commit";
  const deployed = async () => (await readFile(current)).toString().trim();
  check(await deployed() === value);
  const result = await checkpoint({root, configRoot:"/etc/studybridge-beta", dataRoot:"/var/lib/studybridge-beta",
    previous:value, onStage: name => console.log("beta-stage-" + name)});
  check(await deployed() === value);
  console.log("beta-cut-" + result.createdAt);
  console.log("beta-restore-ms-" + result.restoreMs);
  for (const key of ["users","courses","messages","notes","attachments","materials","creative","imports","membership","usage","billing"]) {
    console.log("beta-sample-" + key + "-" + (result.coverage[key] ? "covered" : "none"));
  }
}

if (require.main === module) main().catch(() => {
  console.error("beta-checkpoint-hold");
  process.exitCode = 1;
});
module.exports = { checkpoint };
