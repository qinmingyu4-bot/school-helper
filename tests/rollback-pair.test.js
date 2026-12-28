const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

test("rollback guard requires an older related commit, matching recovery tools and cost protection", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pair-guard-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" }).trim();
  const helper = path.resolve(__dirname, "../scripts/check-rollback-pair.sh");
  const check = (...args) => spawnSync("bash", [helper, ...args], { cwd, encoding: "utf8" });
  function snapshot(file, text, parent) {
    fs.writeFileSync(path.join(cwd, file), text);
    git("add", file);
    return git("commit-tree", git("write-tree"), ...parent ? ["-p", parent] : [], "-m", file);
  }
  git("init", "-q");
  for (const file of ["aws/configure-alipay.js", "scripts/check-rollback-pair.sh", "scripts/stage-client-assets.js", "scripts/deploy-release.sh",
    "lib/material-files.js", "lib/database.js", "lib/local-backup.js", "server.js"]) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "..", file), path.join(cwd, file));
  }
  git("add", ".");
  const legacy = snapshot("lib/study-transition.js", "");
  const old = snapshot("scripts/study-transition.js", "", legacy);
  const target = snapshot("client.js", "client", old);
  const unrelated = snapshot("client.js", "unrelated");
  assert.equal(check(old, target).status, 0);
  for (const pair of [[old,old], [target,old], [unrelated,target], [old.slice(0,8),target], [old,"0".repeat(40)]]) {
    assert.notEqual(check(...pair).status, 0);
  }
  assert.match(check(legacy, target).stderr, /Incompatible/);
  assert.match(check(target, snapshot("lib/local-write-group.js", "changed", target)).stderr, /compatibility needs/);
  assert.match(check(target, snapshot("lib/ai-cost-guard.js", "changed", target)).stderr, /compatibility needs/);
  for (const file of ["aws/configure-alipay.js", "lib/ai-provider-result.js", "lib/request-trace.js", "lib/ai-reply-stream.js", "lib/auth-api.js", "lib/private-beta.js",
    "lib/aws-dynamodb.js", "lib/manual-password-reset.js", "lib/learning-loop-store.js",
    "lib/schedule-store.js", "lib/mailbox-store.js", "lib/community-store.js", "lib/ai-usage-store.js", "lib/billing-store.js", "lib/billing-identity.js", "lib/billing-service.js", "lib/coadmin-plus.js", "lib/file-cleanup.js", "lib/course-removal.js"]) {
    assert.match(check(target, snapshot(file, "changed", target)).stderr, /compatibility needs/);
  }
  for (const file of ["lib/repositories/attachments.js", "shared/files.js", "lib/integrations/model.js", "lib/workers/backups.js", "lib/routes/billing.js"]) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    assert.match(check(target, snapshot(file, "changed", target)).stderr, /compatibility needs/);
  }
  const status = git("status", "--porcelain");
  assert.equal(check(old, target).status, 0);
  assert.equal(git("status", "--porcelain"), status);
});
