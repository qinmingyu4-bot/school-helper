const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function fileEnvironment(text, inherited = {}) {
  const env = { ...inherited };
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim(), index = value.indexOf("=");
    if (!value || value.startsWith("#") || index < 1) continue;
    const key = value.slice(0, index).trim();
    if (env[key] !== undefined) continue;
    let item = value.slice(index + 1).trim();
    if ((item.startsWith('"') && item.endsWith('"')) || (item.startsWith("'") && item.endsWith("'"))) item = item.slice(1, -1);
    env[key] = item;
  }
  return env;
}

function cloudStore(root, env) {
  const keys = ["AWS_REGION", "DYNAMODB_TABLE", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; }
    return new (require(path.join(root, "lib/aws-dynamodb.js")).DynamoStore)();
  } finally {
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  }
}

// Resolve existing parents as well as the last path component. A symlink
// outside the checkout may still point back into live files.
async function validateDestination(root, directory, env) {
  let parent = directory;
  while (!(await fs.lstat(parent).catch(e => { if (e.code !== "ENOENT") throw e; }))) {
    if (parent === path.dirname(parent)) throw new Error("No backup parent.");
    parent = path.dirname(parent);
  }
  if (!(await fs.lstat(parent)).isDirectory()) throw new Error("Expected private backup directory outside the checkout.");
  const real = await fs.realpath(parent);
  const destination = path.resolve(real, path.relative(parent, directory));
  const forbidden = [await fs.realpath(root)];
  if ((env.STUDYBRIDGE_DB || "local") === "local") {
    const dbDir = path.dirname(path.resolve(root, env.LOCAL_DB_FILE || ".data/studybridge.json"));
    // The parent of the default DB may be absent on a broken installation.
    const data = await fs.realpath(dbDir).catch(e => { if (e.code !== "ENOENT") throw e; });
    if (data) forbidden.push(data);
  }
  for (const reserved of forbidden) {
    if (destination === reserved || destination.startsWith(reserved + path.sep)) {
      throw new Error("Release backups must be outside the checkout and live data.");
    }
  }
  return real;
}

async function backupRelease({ root, directory, env, previousCommit, targetCommit, dynamo }) {
  root = path.resolve(root);
  directory = path.resolve(directory);
  await validateDestination(root, directory, env);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(directory)).isDirectory() || (await fs.readdir(directory)).some(name => name !== "previous-commit.txt")) {
    throw new Error("Expected a new private release directory.");
  }
  await fs.chmod(directory, 0o700);
  const manifest = { format: 1, createdAt: new Date().toISOString(), previousCommit, targetCommit,
    mode: env.STUDYBRIDGE_DB || "local", port: Number(env.PORT || 3000), files: [] };
  if (!Number.isInteger(manifest.port) || manifest.port < 1 || manifest.port > 65535) throw new Error("Invalid application port.");
  async function writeJson(name, value) {
    const bytes = Buffer.from(JSON.stringify(value));
    const file = path.join(directory, name);
    await fs.writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    const saved = await fs.readFile(file);
    if (hash(saved) !== hash(bytes)) throw new Error("Backup verification failed.");
    JSON.parse(saved.toString("utf8"));
    manifest.files.push({ name, bytes: saved.length, sha256: hash(saved) });
  }
  try {
    const config = await fs.readFile(path.join(root, ".env"));
    await fs.writeFile(path.join(directory, "environment.env"), config, { mode: 0o600, flag: "wx" });
    if (hash(await fs.readFile(path.join(directory, "environment.env"))) !== hash(config)) throw new Error("Configuration backup verification failed.");
    manifest.environmentSha256 = hash(config);
  } catch (error) { if (error.code !== "ENOENT") throw error; }

  if (manifest.mode === "local") {
    const database = path.resolve(root, env.LOCAL_DB_FILE || ".data/studybridge.json");
    const data = JSON.parse(await fs.readFile(database, "utf8"));
    for (const key of ["users", "courses", "documents", "messages"]) {
      if (!data[key] || typeof data[key] !== "object" || Array.isArray(data[key])) throw new Error("Existing local database is not valid.");
    }
    manifest.databaseFile = database;
    await writeJson("database.json", data);
    const snapshots = require("../lib/local-backup");
    const target = snapshots.layout(directory);
    Object.assign(manifest, await snapshots.capture(database, data, target, manifest.files[0].bytes));
  } else if (manifest.mode === "dynamodb") {
    const store = dynamo || cloudStore(root, env);
    manifest.table = store.table;
    let cursor, page = 0;
    do {
      const result = await store.call("Scan", { TableName: store.table, ConsistentRead: true,
        ...(cursor ? { ExclusiveStartKey: cursor } : {}) });
      await writeJson(`dynamodb-${String(++page).padStart(6, "0")}.json`, { table: store.table, items: result.Items || [] });
      cursor = result.LastEvaluatedKey;
    } while (cursor && Object.keys(cursor).length);
  } else throw new Error("Unknown production database mode.");
  await require("../lib/local-backup").writeExclusive(
    path.join(directory, "manifest.json"), Buffer.from(JSON.stringify(manifest)));

  return manifest;
}

// Strict, stopped-writer check for release rehearsal only. Scheduled backups
// intentionally allow unrelated writes after their point-in-time cut.
const { isDeepStrictEqual: same } = require("node:util");
function match(ok) {
  if (!ok) throw new Error("Frozen snapshot mismatch.");
}
function inventory({ materialFiles, creativeInventory, importInventory }) {
  return { materialFiles, creativeInventory, importInventory };
}
async function verifyFrozen(root, manifest) {
  const { verifyLive } = require("../lib/local-backup");
  match(manifest.mode === "local" && path.isAbsolute(manifest.databaseFile));
  match(same(await verifyLive(manifest.databaseFile), inventory(manifest)));
  const current = JSON.parse(await fs.readFile(manifest.databaseFile, "utf8"));
  match(hash(JSON.stringify(current)) === manifest.files[0].sha256);
  const config = await fs.readFile(path.join(root, ".env")).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  match((config && hash(config)) === manifest.environmentSha256);
}

// Independently re-read both trees after the restore. Import status files
// alone can change, and only their timestamp and in-flight state may differ.
async function verifyReleaseCopy(directory, privateParent, manifest, root) {
  const { restore, layout, verifyLive } = require("../lib/local-backup");
  const restored = path.join(privateParent, "restored");
  const target = layout(restored);
  const started = Date.now();
  const summary = await restore(directory, restored);
  const finished = Date.now();
  const copy = await fs.readFile(target.db);
  match(hash(copy) === manifest.files[0].sha256);
  match(summary.materials === manifest.materialFiles.length &&
    summary.creative === manifest.creativeInventory.length);
  const after = await verifyLive(target.db);
  match(same(after.materialFiles, manifest.materialFiles));
  match(same(after.creativeInventory, manifest.creativeInventory));
  match(after.importInventory.length === manifest.importInventory.length);
  let jobs = 0;
  for (const [i, row] of after.importInventory.entries()) {
    const before = manifest.importInventory[i];
    if (!row.name.endsWith("/status.json")) {
      match(same(row, before));
      continue;
    }
    jobs++;
    match(row.name === before.name && row.owner === before.owner);
    const saved = await fs.readFile(path.join(layout(directory).imports, row.name));
    const current = await fs.readFile(path.join(target.imports, row.name));
    match(hash(saved) === before.sha256 && hash(current) === row.sha256);
    const expected = JSON.parse(saved), actual = JSON.parse(current);
    match(Number.isSafeInteger(actual.updated) && actual.updated >= started && actual.updated <= finished);
    expected.updated = actual.updated;
    if (expected.state === "working") expected.state = "queued";
    match(same(actual, expected));
  }
  match(jobs === summary.jobs);
  await verifyFrozen(root, manifest);
  console.log("Isolated release restore verified before code switch.");
}

async function main() {
  process.umask(0o077);
  const [root, directory, previousCommit, targetCommit, phase, rehearsal] = process.argv.slice(2);
  if (!root || !directory || !/^[a-f0-9]{40}$/.test(previousCommit || "") || !/^[a-f0-9]{40}$/.test(targetCommit || "")) throw new Error("Invalid release backup arguments.");
  const apps = JSON.parse(execFileSync("pm2", ["jlist"], { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 }));
  const app = apps.find((entry) => entry.name === "studybridge");
  if (!app || path.resolve(app.pm2_env.pm_cwd) !== path.resolve(root)) throw new Error("Unexpected application working directory.");
  const config = await fs.readFile(path.join(root, ".env"), "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
  const env = fileEnvironment(config, { ...app.pm2_env, ...app.pm2_env.env });
  if (phase === "--preflight" || phase === "--preflight-restore") {
    if (phase === "--preflight-restore" && (env.STUDYBRIDGE_DB || "local") !== "local") throw new Error("Local recovery required.");
    const parent = await validateDestination(root, path.resolve(directory), env);
    await fs.access(parent, require("node:fs").constants.W_OK);
    if ((env.STUDYBRIDGE_DB || "local") === "local") {
      await require("../lib/local-backup").preflight(path.resolve(root, env.LOCAL_DB_FILE || ".data/studybridge.json"), parent, { rehearse: phase === "--preflight-restore" });
    } else if (env.STUDYBRIDGE_DB !== "dynamodb") throw new Error("Unknown database mode.");
    return;
  }
  if (phase && phase !== "--restore-check") throw new Error("Unknown phase.");
  if (phase) {
    const stat = await fs.lstat(rehearsal);
    if (!stat.isDirectory() || (stat.mode & 0o077) || await fs.realpath(rehearsal) === await fs.realpath(directory) ||
        await fs.realpath(path.dirname(rehearsal)) !== await fs.realpath(path.dirname(directory)) ||
        (await fs.readdir(rehearsal)).length) throw new Error("Expected an empty private sibling.");
  }
  const manifest = await backupRelease({ root, directory, env, previousCommit, targetCommit });
  if (phase) await verifyReleaseCopy(directory, rehearsal, manifest, root);
  console.log(`Verified ${manifest.mode} release backup; private files remain on the server.`);
}

if (require.main === module) main().catch(() => { console.error("Release backup failed. Deployment must not continue."); process.exitCode = 1; });
module.exports = { backupRelease, fileEnvironment, verifyFrozen, verifyReleaseCopy };
