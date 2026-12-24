"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {checkpoint} = require("../scripts/beta-checkpoint");
const backup = require("../lib/local-backup");
const files = require("../lib/material-files");

async function setup(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(),"beta-drill-"));
  t.after(() => fs.rm(parent,{recursive:true,force:true}));
  const [dataRoot,configRoot,root] = ["data","settings","backup"].map(x => path.join(parent,x));
  for (const d of [root,dataRoot,configRoot]) await fs.mkdir(d,{mode:0o700});
  await fs.writeFile(path.join(configRoot,"config"),'APP_BASE_URL=https://beta.studybridge.ink\nBETA_DATA_DIR="'+dataRoot+'"');
  await fs.writeFile(path.join(configRoot,"wechat.env"),"test-only");
  await fs.writeFile(path.join(dataRoot,"session.key"),"a".repeat(96));
  const file = path.join(dataRoot,"beta.json");
  const ref = await files.write(file,"a","c","doc",[{text:"one"}]);
  const state = {users:{a:{id:"a",membershipTier:"plus"}},courses:{c:{id:"c",userId:"a"}},documents:{},
    messages:{m:{id:"m",userId:"a",courseId:"c",attachmentRef:"doc"}},
    aiUsage:{a:{periods:{1:{used:12345,holds:{}}}}},
    materials:{"a#c#doc":{id:"doc",userId:"a",courseId:"c",file:ref}}};
  await fs.writeFile(file,JSON.stringify(state));
  const legacy = path.join(dataRoot,"previous");
  const [entry] = await files.snapshot(file,state,legacy);
  const id = randomUUID(), dir = path.join(dataRoot,"class-note-imports",id);
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,"source"),"original");
  await fs.writeFile(path.join(dir,"status.json"),JSON.stringify({id,owner:"a",state:"working",name:"lesson.docx",size:8,updated:1}));
  return {opts:{dataRoot,configRoot,root,previous:"b".repeat(40)},file,state,legacy:path.join(legacy,entry.name),entry,dir};
}

test("a legacy material hard link is readable but the beta checkpoint and settings are independent",async t => {
  const {opts,file,legacy,entry,state} = await setup(t);
  const initial = await fs.readFile(file);
  assert.equal((await fs.stat(legacy)).nlink,2);
  const result = await checkpoint(opts);
  assert.ok(result.coverage.usage && result.coverage.membership && result.coverage.imports && result.coverage.attachments);
  assert.deepEqual(await fs.readFile(file),initial);
  assert.deepEqual((await fs.readdir(opts.root)).sort(),["receipt.json","settings","snapshot"]);
  for (const name of ["config","session.key","wechat.env"]) {
    const f = path.join(opts.root,"settings",name);
    assert.equal((await fs.stat(f)).mode & 0o077,0);
    assert.deepEqual(await fs.readFile(f),await fs.readFile(path.join(name==="session.key"?opts.dataRoot:opts.configRoot,name)));
  }
  const source = path.join(opts.root,"snapshot");
  const copy = path.join(source,"material-files",entry.name);
  assert.equal((await fs.stat(copy)).nlink,1);
  assert.equal((await fs.stat(legacy)).nlink,2);
  await assert.rejects(checkpoint(opts));
  await fs.writeFile(file,JSON.stringify({...state,later:true}));
  await fs.writeFile(legacy,"corrupt");
  assert.deepEqual((await backup.verify(source)).state,state);
  await assert.rejects(backup.preflight(file,opts.root));
  await fs.link(copy, path.join(opts.root,"unexpected-link"));
  await assert.rejects(backup.verify(source));
});

for(const mode of ["live change","config change","missing import","not beta","space","symlink","read failure"]) {
  test("no verified receipt on " + mode, async t => {
    const {opts,file,dir,state,legacy,entry} = await setup(t);
    const config = path.join(opts.configRoot,"config");
    if (mode==="live change" || mode==="config change") {
      opts.onStage = stage => {
        if (stage!=="consistency") return;
        const sync = require("node:fs");
        if (mode==="live change") sync.writeFileSync(file,JSON.stringify({...state,newer:true}));
        else sync.appendFileSync(config,"\nREVISION=changed");
      };
    }
    if (mode==="missing import") await fs.unlink(path.join(dir,"source"));
    if (mode==="not beta") await fs.writeFile(config,"APP_BASE_URL=https://studybridge.ink");
    if (mode==="space") t.mock.method(fs,"statfs",async()=>({bavail:1,bsize:4096,blocks:10}));
    if (mode==="symlink") {
      const original=path.join(opts.dataRoot,"material-files",entry.name);
      await fs.unlink(original);
      await fs.symlink(legacy,original);
    }
    if (mode==="read failure") await fs.unlink(path.join(opts.dataRoot,"session.key"));
    await assert.rejects(checkpoint(opts));
    await assert.rejects(fs.stat(path.join(opts.root,"receipt.json")),{code:"ENOENT"});
    if(mode==="live change") assert.equal(JSON.parse(await fs.readFile(file)).newer,true);
    assert.ok((await fs.stat(legacy)).isFile());
  });
}

test("beta activation requires a sealed checkpoint before restart and repair deployments preserve configuration", async () => {
  const text = await fs.readFile(path.join(__dirname,"../scripts/deploy-private-beta.sh"), "utf8");
  const script = await fs.readFile(path.join(__dirname,"../scripts/checkpoint-private-beta.sh"), "utf8");
  const workflow = await fs.readFile(path.join(__dirname,"../.github/workflows/deploy-private-beta.yml"), "utf8");
  const gate = text.indexOf("bash scripts/checkpoint-private-beta.sh");
  const smoke = text.indexOf("node scripts/beta-startup-check.js");
  assert.ok(smoke > 0 && smoke < gate);
  assert.ok(gate>0 && gate<text.indexOf("activation=1") && gate<text.indexOf("next_config="));
  assert.match(text.slice(0,gate),/cmp -s .*wechat\.env/);
  assert.match(workflow,/Deploy private beta: \[repair\]/);
  assert.match(workflow,/env BETA_DEPLOY_MODE="\$DEPLOY_MODE" bash -s/);
  assert.match(workflow,/StrictHostKeyChecking=yes/);
  assert.match(script,/trap seal EXIT/);
  assert.doesNotMatch(script,/systemctl (stop|restart)|rm -rf|deploy-release/);
});

test("generic beta deploy stops before staging if systemd pins the active release", async () => {
  const { spawnSync } = require("node:child_process");
  const script = path.join(__dirname, "../scripts/deploy-private-beta.sh");
  for (const property of ["ExecStart", "ReadWritePaths"]) {
    const run = spawnSync("bash", ["-c", `
      systemctl() {
        if [[ "$1" == "is-active" ]]; then return 0; fi
        if [[ "$4" == "WorkingDirectory" ]]; then echo /opt/studybridge-beta/current; return; fi
        if [[ "$4" != "$PIN" ]]; then return 0; fi
        case "$4" in
          ExecStart) echo "node --require=/opt/studybridge-beta/runtime/example.cjs scripts/start-private-beta.js" ;;
          ReadWritePaths) echo "/opt/studybridge-beta/current/.private-beta-control" ;;
        esac
      }
      source "$0"
    `, script, "a".repeat(40), script], {encoding: "utf8", env: {PATH: "/usr/bin:/bin", PIN: property}});
    assert.equal(run.status, 1);
    assert.match(run.stderr, /release-specific startup policy/);
  }
});
