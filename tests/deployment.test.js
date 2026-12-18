const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync, spawnSync } = require("node:child_process");
const { test } = require("node:test");

async function deployment(t) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-deploy-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "checkout"), backupRoot = path.join(temporary, "release-backups"), bin = path.join(temporary, "bin");
  for (const directory of [root, backupRoot, bin, path.join(root, "public"), path.join(root, "scripts"), path.join(root, ".data")]) await fs.mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "deployment@example.test");
  git("config", "user.name", "Deployment regression");
  await fs.writeFile(path.join(root, ".gitignore"), ".env\n.data/\nnode_modules/\n");
  await fs.writeFile(path.join(root, ".env"), "SESSION_SECRET=fixture-only\n");
  const data = JSON.stringify({ users: { alice: { legacy: true } }, courses: {}, documents: {}, messages: {}, unknown: "keep" });
  await fs.writeFile(path.join(root, ".data/database.json"), data);
  await fs.writeFile(path.join(root, "package.json"), '{"version":"1.1.106"}');
  await fs.writeFile(path.join(root, "public/app.js"), 'const VERSION = "1.1.106";');
  await fs.mkdir(path.join(root, "lib"));
  for (const name of ["database", "material-files", "local-store", "study-job-store", "ai-usage-store", "ai-cost-store"]) {
    await fs.copyFile(path.join(__dirname, "../lib/" + name + ".js"), path.join(root, "lib", name + ".js"));
  }
  git("add", "."); git("commit", "-qm", "Previous release");
  const previous = git("rev-parse", "HEAD");
  for (const name of ["lib/local-writer.js", "lib/service-handoff.js", "scripts/verify-code-rollback.js"]) {
    await fs.copyFile(path.join(__dirname, "..", name), path.join(root, name));
  }
  await fs.copyFile(path.join(__dirname, "../scripts/release-backup.js"), path.join(root, "scripts/release-backup.js"));
  await fs.copyFile(path.join(__dirname, "../scripts/deploy-release.sh"), path.join(root, "scripts/deploy-release.sh"));
  await fs.writeFile(path.join(root, "scripts/install-notes-converter.sh"),
    'test "$1" = main && test "$2" = "$(id -un)" && echo "prepare notes converter" >> "$DEPLOY_TEST_LOG"\n');
  await fs.copyFile(path.join(__dirname, "../scripts/configure-web-push.js"), path.join(root, "scripts/configure-web-push.js"));
  await fs.writeFile(path.join(root, "package.json"), '{"version":"1.1.107"}');
  await fs.writeFile(path.join(root, "public/app.js"), 'const VERSION = "1.1.107";');
  git("add", "."); git("commit", "-qm", "New release");
  const target = git("rev-parse", "HEAD");
  git("switch", "--detach", previous);
  // Runtime dependencies are outside Git, just as in the server checkout.
  await fs.mkdir(path.join(root, "node_modules"));
  await fs.writeFile(path.join(root, "node_modules/previous-marker"), "installed");
  await fs.writeFile(path.join(bin, "npm"), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.join(' ') !== 'ci --omit=dev' ||
    process.cwd() === process.env.DEPLOY_TEST_ROOT ||
    JSON.parse(fs.readFileSync('package.json', 'utf8')).version !== '1.1.107') process.exit(1);
fs.appendFileSync(process.env.DEPLOY_TEST_LOG, 'prepare dependencies\\n');
if (process.env.DEPLOY_TEST_BAD_PREPARATION) process.exit(1);
fs.mkdirSync('node_modules');
fs.writeFileSync('node_modules/candidate-marker', 'installed');
fs.symlinkSync(process.env.DEPLOY_TEST_WEB_PUSH, 'node_modules/web-push');
`, { mode: 0o700 });
  await fs.writeFile(path.join(bin, "pm2"), `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.DEPLOY_TEST_LOG, process.argv.slice(2).join(' ') + '\\n');
if (process.argv[2] === 'jlist') {
  const calls = fs.readFileSync(process.env.DEPLOY_TEST_LOG, 'utf8');
  const stopped = calls.lastIndexOf("stop studybridge") > calls.lastIndexOf("restart studybridge");
  const instance = {name:"studybridge", pid:stopped ? 0 : 123, pm2_env:{
    exec_mode:"fork_mode", status:stopped ? "stopped" : "online", pm_cwd:process.env.DEPLOY_TEST_ROOT,
    env:{STUDYBRIDGE_DB:process.env.DEPLOY_TEST_MODE || "local",LOCAL_DB_FILE:".data/database.json",PORT:"3000"}}};
  console.log(JSON.stringify(process.env.DEPLOY_TEST_MULTIPLE ? [instance, instance] : [instance]));
}
`, { mode: 0o700 });
  await fs.writeFile(path.join(bin, "curl"), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2), output = args[args.indexOf('-o') + 1];
if (args.some(arg => arg.endsWith('/api/health'))) {
  const previous = output.endsWith("previous-health.json");
  if (!previous && process.env.DEPLOY_TEST_BAD_HEALTH) {
    const live = path.join(process.env.DEPLOY_TEST_ROOT, '.data/database.json');
    const data = JSON.parse(fs.readFileSync(live, 'utf8'));
    data.users.alice.savedDuringRelease = true;
    if (process.env.DEPLOY_TEST_UNKNOWN_FORMAT) data.materials = { "u#c#f": { userId:"u", courseId:"c", id:"f", file:{version:99} } };
    fs.writeFileSync(live, JSON.stringify(data));
  }
  fs.writeFileSync(output, JSON.stringify({ok:!(previous && process.env.DEPLOY_TEST_BAD_RESTORE),db:!previous && process.env.DEPLOY_TEST_BAD_HEALTH ? 'dynamodb' : 'local',schedulePush:{configured:true,workerEnabled:!process.env.DEPLOY_TEST_BAD_PUSH}}));
} else fs.copyFileSync(path.join(process.env.DEPLOY_TEST_ROOT,'public/app.js'), output);
`, { mode: 0o700 });
  const log = path.join(temporary, "pm2.log");
  const run = (extra = {}) => spawnSync("bash", [path.join(__dirname, "../scripts/deploy-release.sh"), target, root], {
    cwd: root, encoding: "utf8", timeout: 10000,
    env: { ...process.env, STUDYBRIDGE_RELEASE_BACKUP_ROOT: backupRoot, PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
      DEPLOY_TEST_ROOT: root, DEPLOY_TEST_LOG: log,
      DEPLOY_TEST_WEB_PUSH: path.dirname(require.resolve("web-push/package.json")), ...extra }
  });
  return { root, backupRoot, git, previous, target, log, data, run };
}

test("deployment backs up private data before installing the exact release and retains every source record", async (t) => {
  const d = await deployment(t), result = d.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(d.git("rev-parse", "HEAD"), d.target);
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/candidate-marker"), "utf8"), "installed");
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), d.data);
  const liveEnv = await fs.readFile(path.join(d.root, ".env"), "utf8");
  assert.match(liveEnv, /^SESSION_SECRET=fixture-only\n/);
  assert.match(liveEnv, /WEB_PUSH_PRIVATE_KEY=[\w-]+/);
  assert.match(liveEnv, /WEB_PUSH_WORKER_DISABLED=false/);
  const folders = await fs.readdir(d.backupRoot);
  assert.equal(folders.length, 1);
  const backup = path.join(d.backupRoot, folders[0]);
  const manifest = JSON.parse(await fs.readFile(path.join(backup, "manifest.json"), "utf8"));
  assert.equal(manifest.previousCommit, d.previous);
  assert.equal(manifest.targetCommit, d.target);
  assert.equal(manifest.mode, "local");
  assert.equal(await fs.readFile(path.join(backup, "environment.env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(backup, "database.json"), "utf8")), JSON.parse(d.data));
  assert.equal(await fs.readFile(d.log, "utf8"), "jlist\nprepare dependencies\nprepare notes converter\nstop studybridge\njlist\nrestart studybridge --update-env\nsave\n");
  assert.equal((await fs.readdir(d.root)).some(name => name.startsWith(".studybridge-deploy.")), false);
});

test("dependency preparation failure leaves the current service and dependencies alone", async (t) => {
  const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_PREPARATION: "true" });
  assert.notEqual(result.status, 0);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  assert.equal(await fs.readFile(d.log, "utf8"), "jlist\nprepare dependencies\n");
  assert.deepEqual(await fs.readdir(d.backupRoot), []);
  assert.equal((await fs.readdir(d.root)).some(name => name.startsWith(".studybridge-deploy.")), false);
});

test("backup failure prevents code installation and restarts the previous application", async (t) => {
  const d = await deployment(t);
  await fs.writeFile(path.join(d.root, ".data/database.json"), "invalid existing database");
  const result = d.run();
  assert.notEqual(result.status, 0);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), "invalid existing database");
  assert.match(await fs.readFile(d.log, "utf8"), /restart studybridge --update-env/);
});

test("failed startup verification rolls back code while preserving user data and the verified backup", async (t) => {
  const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_HEALTH: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Application switched database mode/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  const expected = JSON.parse(d.data);
  expected.users.alice.savedDuringRelease = true;
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8")), expected);
  const [backup] = await fs.readdir(d.backupRoot);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(d.backupRoot, backup, "database.json"), "utf8")), JSON.parse(d.data));
  const folder = path.join(d.backupRoot, backup);
  const recovery = (await fs.readdir(folder)).filter(name => name.startsWith("before-rollback-"));
  assert.equal(recovery.length, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(folder, recovery[0], "database.json"), "utf8")), expected);
  assert.equal(JSON.parse(await fs.readFile(path.join(folder, "previous-health.json"))).ok, true);
  assert.equal(await fs.readFile(path.join(d.root, "public/app.js"), "utf8"), 'const VERSION = "1.1.106";');
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  const calls = await fs.readFile(d.log, "utf8");
  assert.equal(calls.split("prepare dependencies\n").length - 1, 1);
  assert.match(calls, /restart studybridge --update-env\nstop studybridge\njlist\nrestart studybridge --update-env\nsave\n$/);
  assert.equal(calls.split("restart studybridge --update-env").length - 1, 2);
});


test("a disabled push worker fails deployment verification and restores private environment and code", async (t) => {
  const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_PUSH: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Schedule push worker is not running/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), d.data);
});

test("rollback refuses unknown attachments and never starts old code over unverified data", async t => {
  const d = await deployment(t);
  const result = d.run({ DEPLOY_TEST_BAD_HEALTH: "true", DEPLOY_TEST_UNKNOWN_FORMAT: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Automatic rollback blocked/);
  assert.equal(d.git("rev-parse", "HEAD"), d.target);
  assert.equal(JSON.parse(await fs.readFile(path.join(d.root, ".data/database.json"))).materials["u#c#f"].file.version, 99);
  const log = await fs.readFile(d.log, "utf8");
  assert.equal(log.split("restart studybridge").length - 1, 1);
  assert.doesNotMatch(log, /save/);
});

test("rollback cannot record success when the previous service is unhealthy", async t => {
  const d = await deployment(t);
  const result = d.run({ DEPLOY_TEST_BAD_HEALTH: "true", DEPLOY_TEST_BAD_RESTORE: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Previous application could not be verified/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.doesNotMatch(await fs.readFile(d.log, "utf8"), /save/);
});

test("rollback preflight refuses unreviewed database modes and multiple services before stop", async t => {
  for (const extra of [{ DEPLOY_TEST_MODE: "dynamodb" }, { DEPLOY_TEST_MULTIPLE: "yes" }]) {
    const d = await deployment(t);
    const result = d.run(extra);
    assert.notEqual(result.status, 0);
    assert.equal(await fs.readFile(d.log, "utf8"), "jlist\n");
    assert.equal(d.git("rev-parse", "HEAD"), d.previous);
    assert.deepEqual(await fs.readdir(d.backupRoot), []);
  }
});
