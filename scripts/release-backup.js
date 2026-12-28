const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { stoppedReady } = require("../lib/study-transition");

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

const { fileEnvironment } = require("../lib/file-environment");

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
  const config = await fs.readFile(path.join(root, ".env")).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (config) {
    await fs.writeFile(path.join(directory, "environment.env"), config, { mode: 0o600, flag: "wx" });
    if (hash(await fs.readFile(path.join(directory, "environment.env"))) !== hash(config)) throw new Error("Configuration backup verification failed.");
    manifest.environmentSha256 = hash(config);
  }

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
    await snapshots.verifyContents(target, manifest, false);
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
  match(hash(JSON.stringify(current)) === manifest.files[0].sha256 && stoppedReady(current));
  const config = await fs.readFile(path.join(root, ".env")).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  match((config && hash(config)) === manifest.environmentSha256);
}

// A failed candidate may have accepted new records. Only roll back the
// known configuration change, never rewind data or install unverified bytes.
async function prepareRecovery(root, directory, previous, target, appliedDigest) {
  const { verify, verifyLive } = require("../lib/local-backup");
  const { manifest } = await verify(directory);
  const m = JSON.parse(manifest);
  match(m.previousCommit === previous && m.targetCommit === target &&
    Number.isInteger(m.port) && m.port > 0 && m.port <= 65535 && path.isAbsolute(m.databaseFile));
  if (!appliedDigest) return verifyFrozen(root, m);

  await verifyLive(m.databaseFile);
  match(stoppedReady(JSON.parse(await fs.readFile(m.databaseFile, "utf8"))));
  const file = path.join(root, ".env");
  const current = await fs.lstat(file);
  match(current.isFile() && current.nlink === 1);
  const digest = hash(await fs.readFile(file));
  if (digest === m.environmentSha256) return;
  match(digest === appliedDigest && !!m.environmentSha256);
  const original = await fs.readFile(path.join(directory, "environment.env"));
  match(hash(original) === m.environmentSha256);
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  await fs.writeFile(temp, original, {flag:"wx", mode:0o600});
  try {
    match(hash(await fs.readFile(temp)) === m.environmentSha256 && hash(await fs.readFile(file)) === appliedDigest);
    await fs.rename(temp, file);
    match(hash(await fs.readFile(file)) === m.environmentSha256);
  } finally {
    await fs.unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

// Independently re-read both trees after the restore. Import status files
// alone can change, and only their timestamp and in-flight state may differ.
async function verifyReleaseCopy(directory, privateParent, manifest, root) {
  const { restore, layout, verifyRestored } = require("../lib/local-backup");
  const restored = path.join(privateParent, "restored");
  const target = layout(restored);
  const started = Date.now();
  const summary = await restore(directory, restored);
  try {
    await verifyRestored(layout(directory), target, manifest, manifest.files[0].sha256, summary, started, Date.now());
  } catch (cause) {
    throw new Error("Isolated release restore mismatch.", {cause});
  }
  await verifyFrozen(root, manifest);
  console.log("Isolated release restore verified before code switch.");
}

async function main() {
  process.umask(0o077);
  const [root, directory, previousCommit, targetCommit, phase, rehearsal] = process.argv.slice(2);
  if (!root || !directory || !/^[a-f0-9]{40}$/.test(previousCommit || "") || !/^[a-f0-9]{40}$/.test(targetCommit || "")) throw new Error("Invalid release backup arguments.");
  const app = require("./study-transition").instance(path.resolve(root));
  if (phase === "--restore-check") match(app.pid === 0 && app.pm2_env.status === "stopped" && app.pm2_env.exit_code === 0);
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
module.exports = { backupRelease, fileEnvironment, verifyFrozen, prepareRecovery, verifyReleaseCopy };
