const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync, spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { test } = require("node:test");

async function deployment(t, { compatible = true, changedModule, corruptRestore = false, driftDuringRestore = false } = {}) {
  const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-deploy-")));
  let watcher;
  t.after(async () => {
    if (watcher?.pid && watcher.exitCode === null && watcher.signalCode === null) {
      const exited = once(watcher, "exit");
      watcher.kill();
      await exited;
    }
    await fs.rm(temporary, { recursive: true, force: true });
  });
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
  for (const file of ["scripts/stage-client-assets.js","lib/static-assets.js"]) {
    await fs.copyFile(path.join(__dirname, "..", file), path.join(root, file));
  }
  for (const name of ["index","login","landing","sample-course"]) {
    await fs.writeFile(path.join(root,"public",name+".html"), '<style>body { color: black; }</style><script src="/app.js"></script>');
  }
  await fs.copyFile(path.join(__dirname, "../server.js"), path.join(root, "server.js"));
  async function installTransition() {
    for (const directory of ["lib", "scripts"]) {
      await fs.copyFile(path.join(__dirname, "..", directory, "study-transition.js"), path.join(root, directory, "study-transition.js"));
    }
  }
  if (compatible) await installTransition();
  for (const name of ["file-environment", "local-backup", "backup-creative", "backup-imports", "study-job-status", "local-store", "local-write-group"]) {
    await fs.copyFile(path.join(__dirname, "../lib", name+".js"), path.join(root,"lib",name+".js"));
  }
  if (driftDuringRestore) await fs.appendFile(path.join(root, "lib/local-backup.js"), `
const restoreReference = module.exports.restore;
module.exports.restore = async (...args) => {
  const summary = await restoreReference(...args);
  const location = path.join(process.env.DEPLOY_TEST_ROOT, ".data/creative-files/draft");
  await fs.writeFile(location, "NEW");
  return summary;
};
`);
  if (corruptRestore) await fs.appendFile(path.join(root, "lib/local-backup.js"), `
const actualRestore = module.exports.restore;
module.exports.restore = async (source, destination) => {
  const summary = await actualRestore(source, destination);
  await require("node:fs/promises").writeFile(module.exports.layout(destination).db, "{}");
  return summary;
};
`);
  for (const name of ["scripts/check-rollback-pair.sh", "scripts/material-compat.js", "lib/material-files.js", "lib/database.js"]) {
    await fs.copyFile(path.join(__dirname, "..", name), path.join(root, name));
  }
  await fs.copyFile(path.join(__dirname, "../scripts/release-backup.js"), path.join(root, "scripts/release-backup.js"));
  await fs.copyFile(path.join(__dirname, "../scripts/deploy-release.sh"), path.join(root, "scripts/deploy-release.sh"));
  await fs.writeFile(path.join(root, "scripts/install-notes-converter.sh"),
    'test "$1" = main && test "$2" = "$(id -un)" && echo "prepare notes converter" >> "$DEPLOY_TEST_LOG"\n');
  await fs.copyFile(path.join(__dirname, "../scripts/configure-web-push.js"), path.join(root, "scripts/configure-web-push.js"));
  git("add", "."); git("commit", "-qm", "Previous release");
  const previous = git("rev-parse", "HEAD");
  if (!compatible) await installTransition();
  if (changedModule) await fs.writeFile(path.join(root, "lib", changedModule), "// incompatible fixture");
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
    JSON.parse(fs.readFileSync('package.json', 'utf8')).version !== (process.env.DEPLOY_TEST_REVERSE ? '1.1.106' : '1.1.107')) process.exit(1);
fs.appendFileSync(process.env.DEPLOY_TEST_LOG, 'prepare dependencies\\n');
if (process.env.DEPLOY_TEST_BAD_PREPARATION) process.exit(1);
fs.mkdirSync('node_modules');
fs.writeFileSync('node_modules/candidate-marker', 'installed');
fs.symlinkSync(process.env.DEPLOY_TEST_WEB_PUSH, 'node_modules/web-push');
`, { mode: 0o700 });
  await fs.writeFile(path.join(bin, "pm2"), `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.DEPLOY_TEST_LOG, process.argv.slice(2).join(' ') + '\\n');
if (['stop', 'restart', 'save'].includes(process.argv[2])) {
  const owner = fs.readFileSync(process.env.DEPLOY_TEST_ROOT+'/.study-transition/release', 'utf8');
  if (owner !== process.env.DEPLOY_TEST_TARGET) process.exit(1);
}
const stopped = process.env.DEPLOY_TEST_LOG + '.stopped';
const active = process.env.DEPLOY_TEST_LOG + '.activated';
if (process.argv[2] === 'restart') {
  fs.rmSync(stopped, {force:true});
  fs.writeFileSync(active, '1');
}
if (process.argv[2] === 'stop') {
  const folder = process.env.DEPLOY_TEST_ROOT + '/.study-transition/';
  const pid = process.env.DEPLOY_TEST_PID;
  const token = fs.readFileSync(folder + 'stop.' + pid, 'utf8');
  fs.writeFileSync(stopped, '1');
  if (!process.env.DEPLOY_MISSING_RECEIPT && !(process.env.DEPLOY_FAILED_CANDIDATE_STOP && fs.existsSync(active))) {
    fs.writeFileSync(folder + token + '.' + pid, 'drained-v1', {flag:'wx', mode:0o600});
  }
}
if (process.argv[2] === 'stop' && process.env.DEPLOY_TEST_LATE_FAILURE) {
  fs.writeFileSync(process.env.DEPLOY_TEST_ROOT+'/.data/database.json', 'corrupt after preflight');
}
if (process.argv[2] === 'jlist') {
  const app = {name:'studybridge', pid:Number(process.env.DEPLOY_TEST_PID), pm2_env:{
    pm_cwd:process.env.DEPLOY_TEST_ROOT, status:'online', exec_mode:'fork_mode', kill_timeout:process.env.DEPLOY_SHORT_TIMEOUT ? 1000 : 35000,
    env:{STUDYBRIDGE_DB:'local',LOCAL_DB_FILE:'.data/database.json',PORT:'3000'}
  }};
  if (fs.existsSync(stopped)) {
    app.pid = 0;
    app.pm2_env.status = 'stopped';
    app.pm2_env.exit_code = process.env.DEPLOY_EXIT_ERROR ? 1 : 0;
  }
  console.log(JSON.stringify(process.env.DEPLOY_TWO_PROCESSES ? [app, app] : [app]));
}
`, { mode: 0o700 });
  await fs.writeFile(path.join(bin, "curl"), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2), output = args[args.indexOf('-o') + 1];
const prior = JSON.parse(fs.readFileSync('package.json')).version === '1.1.106';
const badHealth = !prior && process.env.DEPLOY_TEST_BAD_HEALTH;
if (args.some(arg => arg.endsWith('/api/health'))) {
  if (badHealth) {
    const live = path.join(process.env.DEPLOY_TEST_ROOT, '.data/database.json');
    const data = JSON.parse(fs.readFileSync(live, 'utf8'));
    data.users.alice.savedDuringRelease = true;
    fs.writeFileSync(live, JSON.stringify(data));
  }
  fs.writeFileSync(output, JSON.stringify({ok:!(prior && process.env.DEPLOY_RECOVERY_HEALTH),db:badHealth || (prior && process.env.DEPLOY_RECOVERY_DB) ? 'dynamodb' : 'local',schedulePush:{configured:true,workerEnabled:prior || !process.env.DEPLOY_TEST_BAD_PUSH}}));
} else if (prior && process.env.DEPLOY_RECOVERY_APP) fs.writeFileSync(output, 'wrong release');
else fs.copyFileSync(path.join(process.env.DEPLOY_TEST_ROOT,'public/app.js'), output);
`, { mode: 0o700 });
  const log = path.join(temporary, "pm2.log");
  await fs.writeFile(log, "", { flag: "wx" });
  // The deployment itself runs synchronously. Only a separate process can
  // acknowledge a hold while the parent test is blocked waiting for Bash.
  watcher = spawn(process.execPath, ["-e", `
    if (process.argv[1] === "compatible") require("./lib/study-transition").watch(process.cwd(), async () => true);
    setInterval(() => {}, 60000);
  `, compatible ? "compatible" : "legacy"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  await once(watcher, "spawn");
  const options = {
    cwd: root, encoding: "utf8", timeout: 10000,
    env: { ...process.env, STUDYBRIDGE_RELEASE_BACKUP_ROOT: backupRoot, PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
      DEPLOY_TEST_ROOT: root, DEPLOY_TEST_LOG: log, DEPLOY_TEST_PID: String(watcher.pid), DEPLOY_TEST_TARGET: target,
      DEPLOY_TEST_WEB_PUSH: path.dirname(require.resolve("web-push/package.json")) }
  };
  const run = (extra = {}, ...args) => spawnSync("bash", [path.join(__dirname, "../scripts/deploy-release.sh"), target, root, ...args],
    { ...options, env: { ...options.env, ...extra } });
  const resume = () => spawnSync(process.execPath, ["scripts/study-transition.js", "resume", root, target], options);
  const assertResumed = () => assert.rejects(fs.lstat(path.join(root, ".study-transition")), { code: "ENOENT" });
  const rollback = () => spawnSync("bash", [path.join(__dirname, "../scripts/deploy-release.sh"), previous, root, "--rollback"],
    { ...options, env: { ...options.env, DEPLOY_TEST_TARGET: previous, DEPLOY_TEST_REVERSE: "1" } });
  return { root, backupRoot, git, previous, target, log, data, run, resume, assertResumed, rollback };
}

test("deployment backs up private data before installing the exact release and retains every source record", async (t) => {
  const d = await deployment(t), result = d.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Isolated release restore verified before code switch/);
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
  // Preflight, hold, before/after shutdown, stopped backup and resume checks.
  assert.equal(await fs.readFile(d.log, "utf8"), "prepare dependencies\nprepare notes converter\njlist\njlist\njlist\njlist\njlist\nstop studybridge\njlist\njlist\nrestart studybridge --update-env\nsave\njlist\njlist\n");
  await d.assertResumed();
  assert.equal((await fs.readdir(d.root)).some(name => name.startsWith(".studybridge-deploy.")), false);
});

test("external configuration keeps Study paused until the deployment explicitly resumes it", async (t) => {
  const d = await deployment(t);
  const result = d.run({}, "--keep-paused");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(d.git("rev-parse", "HEAD"), d.target);
  assert.equal(await fs.readFile(path.join(d.root, ".study-transition/release"), "utf8"), d.target);
  const before = await fs.readFile(d.log, "utf8");
  assert.match(before, /restart studybridge --update-env\nsave\n$/);
  const resumed = d.resume();
  assert.equal(resumed.status, 0, resumed.stderr);
  await d.assertResumed();
  assert.equal(await fs.readFile(d.log, "utf8"), before + "jlist\njlist\n");
});

test("a legacy release without the study transition guard cannot be a rollback target", async (t) => {
  const d = await deployment(t, { compatible: false });
  const result = d.run();
  assert.equal(result.error, undefined);
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Incompatible Study rollback target/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), d.data);
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(d.log, "utf8"), "");
  await d.assertResumed();
  assert.deepEqual(await fs.readdir(d.backupRoot), []);
});

test("dependency preparation failure leaves the current service and dependencies alone", async (t) => {
  const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_PREPARATION: "true" });
  assert.notEqual(result.status, 0);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  assert.equal(await fs.readFile(d.log, "utf8"), "prepare dependencies\n");
  await d.assertResumed();
  assert.deepEqual(await fs.readdir(d.backupRoot), []);
  assert.equal((await fs.readdir(d.root)).some(name => name.startsWith(".studybridge-deploy.")), false);
});

test("preflight rejects a broken database before stopping the service", async (t) => {
  const d = await deployment(t);
  await fs.writeFile(path.join(d.root, ".data/database.json"), "invalid existing database");
  const result = d.run();
  assert.notEqual(result.status, 0);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), "invalid existing database");
  assert.doesNotMatch(await fs.readFile(d.log, "utf8"), /stop |restart /);
  await d.assertResumed();
  assert.deepEqual(await fs.readdir(d.backupRoot), []);
});

test("live data corruption after preflight leaves the writer stopped and admission paused", async (t) => {
  const d = await deployment(t);
  const result = d.run({DEPLOY_TEST_LATE_FAILURE:"1"});
  assert.notEqual(result.status, 0);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), "corrupt after preflight");
  assert.match(result.stderr, /Recovery source unverified/);
  assert.doesNotMatch(await fs.readFile(d.log, "utf8"), /restart |save/);
  assert.equal(await fs.readFile(path.join(d.root, ".study-transition/release"), "utf8"), d.target);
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
  assert.equal(await fs.readFile(path.join(d.root, "public/app.js"), "utf8"), 'const VERSION = "1.1.106";');
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  const calls = await fs.readFile(d.log, "utf8");
  assert.equal(calls.split("prepare dependencies\n").length - 1, 1);
  assert.match(calls, /restart studybridge --update-env\njlist\njlist\nstop studybridge\njlist\nrestart studybridge --update-env\nsave\njlist\njlist\n$/);
  assert.equal(calls.split("restart studybridge --update-env").length - 1, 2);
  await d.assertResumed();
});


test("a disabled push worker fails deployment verification and restores private environment and code", async (t) => {
  const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_PUSH: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Schedule push worker is not running/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), d.data);
  await d.assertResumed();
});

test("a second PM2 writer aborts the switch before stopping either instance", async t => {
  const d = await deployment(t);
  assert.ok(d.run({DEPLOY_TWO_PROCESSES:"yes"}).status > 0);
  assert.doesNotMatch(await fs.readFile(d.log, "utf8"), /stop |restart |save/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  await d.assertResumed();
});

test("explicit rollback backs up and keeps new writes, then reopens the guarded predecessor", async t => {
  const d = await deployment(t);
  const forward = d.run();
  assert.equal(forward.status, 0, forward.stderr);
  const current = JSON.parse(d.data);
  current.messages.new = {content:"created after the release"};
  const live = path.join(d.root, ".data/database.json");
  await fs.writeFile(live, JSON.stringify(current));
  const result = d.rollback();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.deepEqual(JSON.parse(await fs.readFile(live, "utf8")), current);
  const copies = await fs.readdir(d.backupRoot);
  assert.equal(copies.length, 2);
  const backup = copies.find(name => name.startsWith("release-" + d.previous.slice(0,12)));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(d.backupRoot,backup,"database.json"), "utf8")), current);
  await d.assertResumed();
});

test("a changed dispatcher blocks both switch directions before any live action", async t => {
  const d = await deployment(t, { changedModule: "study-dispatch.js" });
  const forward = d.run();
  assert.notEqual(forward.status, 0);
  assert.match(forward.stderr, /compatibility needs/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  d.git("switch", "--detach", d.target);
  const back = d.rollback();
  assert.notEqual(back.status, 0);
  assert.match(back.stderr, /compatibility needs/);
  assert.equal(d.git("rev-parse", "HEAD"), d.target);
  assert.equal(await fs.readFile(d.log, "utf8"), "");
  await d.assertResumed();
});

test("a supervisor timeout shorter than the drain budget blocks before service interruption", async t => {
  const d = await deployment(t);
  const result = d.run({DEPLOY_SHORT_TIMEOUT:"yes"});
  assert.ok(result.status > 0);
  assert.doesNotMatch(await fs.readFile(d.log,"utf8"), /stop |restart /);
  assert.equal(d.git("rev-parse","HEAD"), d.previous);
  await d.assertResumed();
});

test("a successful supervisor command alone cannot start the new writer", async t => {
  for (const flag of ["DEPLOY_MISSING_RECEIPT","DEPLOY_EXIT_ERROR"]) {
    const d = await deployment(t);
    const result = d.run({[flag]:"yes"});
    assert.ok(result.status > 0);
    assert.match(result.stderr, /Shutdown not confirmed/);
    assert.doesNotMatch(await fs.readFile(d.log,"utf8"), /restart |save/);
    assert.equal(d.git("rev-parse","HEAD"), d.previous);
    assert.equal(await fs.readFile(path.join(d.root,".study-transition/release"),"utf8"), d.target);
    const [backup] = await fs.readdir(d.backupRoot);
    assert.deepEqual(await fs.readdir(path.join(d.backupRoot,backup)), ["previous-commit.txt"]);
    assert.equal(await fs.readFile(path.join(d.root,".data/database.json"),"utf8"), d.data);
  }
});

test("failed probe cannot restart the predecessor over an unconfirmed candidate", async t => {
  const d = await deployment(t);
  const result = d.run({DEPLOY_TEST_BAD_HEALTH:"yes",DEPLOY_FAILED_CANDIDATE_STOP:"yes"});
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Could not stop the candidate/);
  assert.equal(d.git("rev-parse","HEAD"), d.target);
  assert.equal((await fs.readFile(d.log,"utf8")).split("restart studybridge").length - 1, 1);
  assert.equal(await fs.readFile(path.join(d.root,".study-transition/release"),"utf8"), d.target);
  assert.ok(JSON.parse(await fs.readFile(path.join(d.root,".data/database.json"),"utf8")).users.alice.savedDuringRelease);
});

test("a corrupted rehearsal copy prevents installation and preserves the original snapshot and service", async t => {
  const d = await deployment(t, { corruptRestore: true });
  const result = d.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Release backup failed/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8"), d.data);
  assert.equal(await fs.readFile(path.join(d.root, ".env"), "utf8"), "SESSION_SECRET=fixture-only\n");
  assert.equal(await fs.readFile(path.join(d.root, "node_modules/previous-marker"), "utf8"), "installed");
  const entries = await fs.readdir(d.backupRoot);
  assert.equal(entries.length, 1);
  assert.equal(await fs.readFile(path.join(d.backupRoot, entries[0], "database.json"), "utf8"), d.data);
  assert.match(await fs.readFile(d.log, "utf8"), /stop studybridge[\s\S]*restart studybridge --update-env/);
  await d.assertResumed();
});

test("recovery requires a healthy predecessor with the expected database and frontend before resume", async t => {
  for (const fault of ["DEPLOY_RECOVERY_HEALTH", "DEPLOY_RECOVERY_DB", "DEPLOY_RECOVERY_APP"]) {
    const d = await deployment(t), result = d.run({ DEPLOY_TEST_BAD_HEALTH: "1", [fault]: "1" });
    assert.ok(result.status > 0);
    assert.match(result.stderr, /Previous service not verified/);
    assert.equal(d.git("rev-parse", "HEAD"), d.previous);
    assert.equal(await fs.readFile(path.join(d.root, ".study-transition/release"), "utf8"), d.target);
    const calls = await fs.readFile(d.log, "utf8");
    assert.equal(calls.split("restart studybridge").length - 1, 2);
    assert.doesNotMatch(calls, /save/);
    assert.equal(JSON.parse(await fs.readFile(path.join(d.root, ".data/database.json"), "utf8")).users.alice.savedDuringRelease, true);
  }
});

test("failed activation preserves external material references and new writes byte for byte", async t => {
  const d = await deployment(t);
  const db = path.join(d.root, ".data/database.json");
  const materials = require("../lib/material-files");
  const value = { name: "lecture-07", pages: [1, 2, 3] };
  const file = await materials.write(db, "alice", "course", "doc", value);
  const record = { userId: "alice", courseId: "course", id: "doc", file };
  const state = { ...JSON.parse(d.data), materials: { "alice#course#doc": record } };
  const before = JSON.stringify(state);
  await fs.writeFile(db, before);
  const result = d.run({ DEPLOY_TEST_BAD_HEALTH: "1" });
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Application switched database mode/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  state.users.alice.savedDuringRelease = true;
  assert.equal(await fs.readFile(db, "utf8"), JSON.stringify(state));
  assert.deepEqual(await materials.read(db, "alice", "course", "doc", file), value);
  const [backup] = await fs.readdir(d.backupRoot);
  assert.equal(await fs.readFile(path.join(d.backupRoot, backup, "database.json"), "utf8"), before);
  await d.assertResumed();
});

test("changed private material reader blocks the switch before stopping the writer", async t => {
  const d = await deployment(t, { changedModule: "material-files.js" });
  const result = d.run();
  assert.ok(result.status > 0);
  assert.match(result.stderr, /compatibility needs/);
  assert.equal(await fs.readFile(d.log, "utf8"), "");
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  await d.assertResumed();
});

test("a changed external file blocks activation and restart while preserving the increment", async t => {
  const d = await deployment(t, { driftDuringRestore: true });
  const dir = path.join(d.root, ".data/creative-files");
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, "draft"), "OLD");
  const result = d.run();
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Recovery source unverified/);
  assert.doesNotMatch(await fs.readFile(d.log, "utf8"), /restart studybridge/);
  assert.equal(d.git("rev-parse", "HEAD"), d.previous);
  assert.equal(await fs.readFile(path.join(d.root, ".study-transition/release"), "utf8"), d.target);
  const [backup] = await fs.readdir(d.backupRoot);
  assert.equal(await fs.readFile(path.join(d.backupRoot, backup, "creative-files/draft"), "utf8"), "OLD");
  assert.equal(await fs.readFile(path.join(dir, "draft"), "utf8"), "NEW");
});

test("old and new entry scripts both survive an activation failure", async t => {
  const d = await deployment(t);
  const result = d.run({ DEPLOY_TEST_BAD_HEALTH: "1" });
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Application switched database mode/);
  assert.equal(d.git("rev-parse","HEAD"),d.previous);
  const assets = path.join(d.root,"public/assets");
  const files = (await fs.readdir(assets)).filter(f=> /^app\.[a-f0-9]{24}\.js$/.test(f));
  assert.equal(files.length,2);
  const scripts = await Promise.all(files.map(f => fs.readFile(path.join(assets,f),"utf8")));
  for (const version of ["1.1.106","1.1.107"]) assert.ok(scripts.some(text=>text.includes(version)));
  await d.assertResumed();
});

test("unrecognized assets abort before stopping the writer without touching existing files", async t => {
  const d = await deployment(t);
  const assets = path.join(d.root,"public/assets");
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets,"unrelated"),"existing");
  const result = d.run();
  assert.ok(result.status > 0);
  assert.match(result.stderr,/Unrecognized file/);
  assert.doesNotMatch(await fs.readFile(d.log,"utf8"),/stop studybridge/);
  assert.equal(await fs.readFile(path.join(assets,"unrelated"),"utf8"),"existing");
  assert.equal(d.git("rev-parse","HEAD"),d.previous);
  await d.assertResumed();
});

test("final restart snapshot must match the one live writer without printing its environment", () => {
  const { savedProcess } = require("../scripts/finish-release");
  const live = { name: "studybridge", pm_cwd: "/app", pm_exec_path: "/app/server.js",
    exec_mode: "fork_mode", kill_timeout: 40000, env: { GOOGLE_CLIENT_ID: "fixture", SMTP_HOST: "relay", metadata: { revision: 2 } } };
  savedProcess(live, [{ name: "other" }, structuredClone(live)]);
  for (const rows of [[], [live, live], [live, {...live, name:"spare"}], [{...live, pm_cwd: "/other"}], [{...live, kill_timeout: 1000}],
    [{...live, env: {...live.env, metadata: { revision: 1 }}}],
    [{...live, env: {...live.env, GOOGLE_CLIENT_ID: "stale"}}], [{...live, env: {...live.env, EXTRA: "stale"}}],
    [{...live, env: {GOOGLE_CLIENT_ID: "fixture"}}]]) {
    assert.throws(() => savedProcess(live, rows), {message: "Release not confirmed"});
  }
});
