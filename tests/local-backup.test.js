"use strict";
const test = require("node:test");
const legacyLinks = require("./helpers/legacy-material-links");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { StudyBridgeDatabase } = require("../lib/database");
const { dailySnapshot, layout, restore, verify } = require("../lib/local-backup");
const { backupRelease } = require("../scripts/release-backup");

function open(file) {
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = file;
  return db;
}
async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sb-02a-"));
  t.after(() => fs.rm(base,{recursive:true,force:true}));
  const root = path.join(base,"app"), file = path.join(root,"data","live.json");
  const db = open(file);
  await db.local.write(s => {s.users.a={id:"a"};s.users.b={id:"b"};});
  await fs.writeFile(path.join(root,".env"),"IGNORE=test");
  await db.writeMaterial("a","c","CHAT#one",[{text:"original"}]);
  for (const id of ["output","ref"]) await db.saveCreativeFile("a","job",id,Buffer.from(id));
  await db.saveCreativeJob({id:"job",userId:"a",status:"ready",files:[{id:"output",size:6}],referenceFiles:[{id:"ref"}]});
  const id=randomUUID(), queue=path.join(root,"data","class-note-imports",id);
  await fs.mkdir(queue,{recursive:true});
  const job={id,owner:"a",name:"input.docx",state:"working",updated:1,size:6};
  await fs.writeFile(path.join(queue,"source"),"source");
  await fs.writeFile(path.join(queue,"status.json"),JSON.stringify(job));
  const daily=path.join(base,"scheduled","studybridge-test.json"),release=path.join(base,"release");
  const createRelease=()=>backupRelease({root,directory:release,env:{LOCAL_DB_FILE:file},previousCommit:"a".repeat(40),targetCommit:"b".repeat(40)});
  return {db,id,base,queue,daily,release,createRelease};
}

for (const scheduled of [true,false]) test((scheduled?"scheduled":"release")+" snapshot round trip, restart, no live overwrite", async t => {
  const {db,daily,release,createRelease,id,base}=await fixture(t);
  const source=scheduled?daily:release, target=path.join(base,"new");
  if (scheduled) await dailySnapshot(db,daily); else await createRelease();
  const {entries}=await verify(source,scheduled);
  assert.equal(entries.importInventory.length,2);
  assert.equal(entries.creativeInventory.length,2);
  assert.equal(entries.materialFiles.length,1);
  await db.local.write(state => {state.users.a.newer=true;});
  await db.saveCreativeFile("a","job","ref",Buffer.from("new"));
  const live=await fs.readFile(db.local.file);
  await assert.rejects(restore(source,path.dirname(db.local.file),scheduled));
  await assert.rejects(restore(source,path.join(path.dirname(layout(source,scheduled).manifest),"nested"),scheduled));
  await restore(source,target,scheduled);
  await assert.rejects(restore(source,target,scheduled));
  await assert.rejects(fs.stat(path.join(target,".env")),{code:"ENOENT"});
  for(let i=0;i<2;i++){
    const reader=open(path.join(target,"database.json"));
    assert.deepEqual(await reader.readMaterial("a","c","CHAT#one"),[{text:"original"}]);
    assert.equal(String(await reader.readCreativeFile("a","job","ref")),"ref");
    assert.equal(await reader.readCreativeFile("b","job","ref"),null);
    assert.equal((await reader.getUser("a")).newer,undefined);
    const status=JSON.parse(await fs.readFile(path.join(target,"class-note-imports",id,"status.json")));
    assert.equal(status.state,"queued");
    assert.ok(status.updated>1);
  }
  await verify(source,scheduled);
  assert.deepEqual(await fs.readFile(db.local.file),live);
  assert.equal(String(await db.readCreativeFile("a","job","ref")),"new");
});

test("release backup copies legacy materials independently and rejects shared settings", async t => {
  const { db, base, release, createRelease } = await fixture(t);
  const previous = path.join(base, "legacy");
  const [entry] = await legacyLinks(db.local.file, await db.local.load(), previous);
  await require("../lib/local-backup").preflight(db.local.file, base);
  await createRelease();
  const target = path.join(base, "restored");
  await restore(release, target);
  assert.equal((await fs.stat(path.join(previous, entry.name))).nlink, 2);
  for (const root of [release, target]) {
    const copy = path.join(layout(root).materials, entry.name);
    assert.equal((await fs.stat(copy)).nlink, 1);
    assert.deepEqual(await open(layout(root).db).readMaterial("a","c","CHAT#one"), [{text:"original"}]);
  }
  await fs.link(path.join(release,"environment.env"), path.join(base,"settings-alias"));
  await assert.rejects(verify(release), /inconsistent local backup/);
});

test("modified config, same-size content changes and missing files never publish a restored directory", async t=>{
  const {base,release,createRelease}=await fixture(t);
  const m=await createRelease(), target=path.join(base,"restored");
  for(const name of ["database.json","environment.env","creative-files/"+m.creativeInventory[0].name,
    "material-files/"+m.materialFiles[0].name,"class-note-imports/"+m.importInventory[0].name]){
    const file=path.join(release,name), bytes=await fs.readFile(file);
    await fs.writeFile(file,Buffer.alloc(bytes.length,1));
    await assert.rejects(restore(release,target));
    await assert.rejects(fs.stat(target),{code:"ENOENT"});
    await fs.unlink(file);
    await assert.rejects(verify(release));
    await fs.writeFile(file,bytes);
  }
  await verify(release);
});

test("failed snapshots never replace the last good one or leave visible partial output",async t=>{
  const {db,daily,release,createRelease,queue}=await fixture(t);
  await dailySnapshot(db,daily);
  await assert.rejects(dailySnapshot(db,daily));
  await fs.unlink(path.join(queue,"source"));
  await assert.rejects(dailySnapshot(db,daily+".bad.json"));
  await assert.rejects(createRelease());
  await assert.rejects(fs.stat(path.join(release,"manifest.json")),{code:"ENOENT"});
  assert.deepEqual((await fs.readdir(path.dirname(daily))).sort(),["studybridge-test.json","studybridge-test.json.assets","studybridge-test.json.materials"]);
  await verify(daily,true);
});

test("a live note edit does not stall a snapshot or lock the local writer",async t=>{
  const {db,daily}=await fixture(t);
  const read=db.local.read.bind(db.local);
  let n=0;
  db.local.read=async cb=>{
    if (++n===2) await db.local.write(s=>{s.courseNotes={edit:{version:2}};});
    return read(cb);
  };
  await dailySnapshot(db,daily);
  const {state}=await verify(daily,true);
  assert.equal(state.courseNotes,undefined);
  assert.equal((await db.local.load()).courseNotes.edit.version,2);
});

test("an aliased checkout cannot be used as a backup destination",async t=>{
  const {db,base}=await fixture(t), root=path.join(base,"app");
  const alias=path.join(base,"alias");
  await fs.symlink(root,alias);
  await assert.rejects(backupRelease({root,directory:path.join(alias,"new","copy"),env:{LOCAL_DB_FILE:db.local.file}}),/outside/);
  await assert.rejects(fs.stat(path.join(root,"new")),{code:"ENOENT"});
});

test("insufficient space blocks preflight and new snapshots without deleting good copies",async t=>{
  const {db,daily,base}=await fixture(t);
  await dailySnapshot(db,daily);
  t.mock.method(fs,"statfs",async()=>({bavail:1,bsize:4096,blocks:10}));
  await assert.rejects(require("../lib/local-backup").preflight(db.local.file,base));
  await assert.rejects(dailySnapshot(db,daily+".bad.json"));
  await verify(daily,true);
});

test("the active database directory cannot double as a retention directory",async t=>{
  const {db}=await fixture(t);
  const original=await fs.readFile(db.local.file);
  await assert.rejects(dailySnapshot(db,path.join(path.dirname(db.local.file),"studybridge-x.json")));
  assert.deepEqual(await fs.readFile(db.local.file),original);
});

const {verifyReleaseCopy} = require("../scripts/release-backup");
const snapshots = require("../lib/local-backup");

for (const fault of ["source-import","source-creative","settings","copy-import","copy-creative","copy-status","job-count","none"]) {
  test("32H frozen snapshot validates independently stored data " + fault, async t => {
    const {base,db,id,release,createRelease} = await fixture(t);
    const manifest = await createRelease();
    const root = path.join(base,"app"), lab = path.join(base,"trial");
    await fs.mkdir(lab,{mode:0o700});
    const original = snapshots.restore;
    t.mock.method(snapshots, "restore", async (...args) => {
      const summary = await original(...args);
      const target = fault.startsWith("copy-") ? args[1] : path.dirname(db.local.file);
      const paths = layout(target);
      if (fault.endsWith("-import")) await fs.writeFile(path.join(paths.imports,id,"source"), "SOURCE");
      if (fault.endsWith("-creative")) await fs.writeFile(path.join(paths.creative,manifest.creativeInventory.find(x=>x.name.endsWith("/ref")).name),"REF");
      if (fault==="settings") await fs.writeFile(path.join(root,".env"), "IGNORE=TEST");
      if (fault==="job-count") summary.jobs=0;
      if (fault==="copy-status") {
        const item = path.join(paths.imports,id,"status.json");
        const job = JSON.parse(await fs.readFile(item));
        assert.equal(job.state,"queued");
        await fs.writeFile(item, JSON.stringify({...job,owner:"b"}));
      }
      return summary;
    });
    const check=()=>verifyReleaseCopy(release,lab,manifest,root);
    if (fault==="none") await check();
    else await assert.rejects(check, /Frozen snapshot mismatch|Isolated release restore/);
    await verify(release);
    assert.equal(JSON.parse(await fs.readFile(db.local.file)).users.a.id, "a");
  });
}

test("a damaged requeued import cannot publish a daily restore", async t => {
  const {base,db,daily,id}=await fixture(t);
  await dailySnapshot(db,daily);
  const target=path.join(base,"restored");
  const rename=fs.rename;
  t.mock.method(fs,"rename",async (from,to)=>{
    await rename(from,to);
    if(to===path.join(layout(target).imports,id,"status.json")){
      const record=JSON.parse(await fs.readFile(to,"utf8"));
      await fs.writeFile(to,JSON.stringify({...record,owner:"b"}));
    }
  });
  await assert.rejects(restore(daily,target,true),/Invalid classroom import snapshot/);
  await assert.rejects(fs.stat(target),{code:"ENOENT"});
  await verify(daily,true);
});

test("a vanished staged import prevents publication of the daily database", async t => {
  const {db, daily} = await fixture(t);
  const rename = fs.rename;
  t.mock.method(fs, "rename", async (from, to) => {
    await rename(from, to);
    if (to === layout(daily, true).manifest) {
      await fs.rm(layout(path.dirname(from)).imports, {recursive:true});
    }
  });
  await assert.rejects(dailySnapshot(db, daily));
  assert.deepEqual(await fs.readdir(path.dirname(daily)), []);
});

for (const fault of ["extra material", "extra import", "missing settings digest", "wrong creative flag"]) {
  test("sealed snapshot rejects " + fault, async t => {
    const {release, createRelease, id} = await fixture(t);
    const manifest = await createRelease();
    const source = layout(release);
    if (fault === "extra material") await fs.writeFile(path.join(source.materials, "extra"), "other");
    if (fault === "extra import") await fs.writeFile(path.join(source.imports, id, "pages.pdf"), "partial");
    if (fault === "missing settings digest") delete manifest.environmentSha256;
    if (fault === "wrong creative flag") manifest.creativeFiles = false;
    await fs.writeFile(source.manifest, JSON.stringify(manifest));
    await assert.rejects(verify(release));
  });
}

for (const fault of ["db", "linked material", "creative", "source"]) {
  test("restore rechecks the whole destination after requeue, including " + fault, async t => {
    const {db, base, daily, id} = await fixture(t);
    await dailySnapshot(db, daily);
    const {entries} = await verify(daily, true);
    const dest = path.join(base, "trial"), target = layout(dest);
    const rename = fs.rename;
    t.mock.method(fs, "rename", async (from, to) => {
      await rename(from, to);
      if (to !== path.join(target.imports, id, "status.json")) return;
      if (fault === "db") await fs.appendFile(target.db, " ");
      if (fault === "linked material") await fs.link(path.join(target.materials, entries.materialFiles[0].name), path.join(base, "alias"));
      if (fault === "creative") await fs.writeFile(path.join(target.creative, entries.creativeInventory[0].name), "OUTPUT");
      if (fault === "source") await fs.writeFile(path.join(target.imports, id, "source"), "SOURCE");
    });
    await assert.rejects(restore(daily, dest, true));
    await assert.rejects(fs.stat(dest), {code:"ENOENT"});
    await verify(daily, true);
  });
}

for (const type of ["daily", "release"]) {
  test(type + " independent batch restores offline with the original store and snapshot unavailable", async t => {
    const {base, db, id, daily, release, createRelease} = await fixture(t);
    await db.local.write(state => {
      state.users.a.membershipTier = "plus";
      state.courses.c = {id:"c", userId:"a"};
      state.documents.note = {id:"note", userId:"a", courseId:"c", text:"saved note"};
      state.messages.one = {id:"one", userId:"a", courseId:"c", content:"first"};
      state.aiCosts = {day:{op:{userId:"a", operationId:"op", status:"unknown"}}};
    });
    const legacy = path.join(base, "legacy");
    await legacyLinks(db.local.file, await db.local.load(), legacy);
    const scheduled = type === "daily", origin = scheduled ? daily : release;
    if (scheduled) await dailySnapshot(db, daily);
    else await createRelease();
    const {source, entries, db:expected} = await verify(origin, scheduled);
    const dir = path.join(base, "spare"), output = scheduled ? path.join(dir, "snapshot.json") : dir;
    const cli = (...args) => require("node:util").promisify(require("node:child_process").execFile)(
      process.execPath, [path.resolve(__dirname, "../scripts/restore-local-backup.js"), ...args], {env:{NODE_ENV:"test"}});
    await cli("copy", type, origin, dir);
    await assert.rejects(snapshots.copySnapshot(origin, dir, scheduled), {code:"EEXIST"});
    await assert.rejects(snapshots.copySnapshot(origin, path.join(path.dirname(source.manifest), "nested"), scheduled));
    const spare = layout(output, scheduled);
    assert.deepEqual(await fs.readFile(spare.manifest), await fs.readFile(source.manifest));
    assert.equal((await fs.stat(dir)).mode & 0o077, 0);
    if (!scheduled) assert.equal(await fs.readFile(path.join(dir,"environment.env"),"utf8"), "IGNORE=test");
    const material = entries.materialFiles[0].name;
    await fs.writeFile(path.join(legacy, material), "damaged legacy and live files");
    await fs.rename(path.join(base,"app"), path.join(base,"offline-app"));
    await fs.rename(scheduled ? path.dirname(daily) : release, path.join(base,"offline-batch"));
    await cli("verify", type, output);
    const target = path.join(base,"recovered"), restored = layout(target);
    await cli("restore", type, output, target);
    assert.deepEqual(await fs.readFile(restored.db), expected);
    for (const name of [".env", "environment.env"]) await assert.rejects(fs.stat(path.join(target,name)),{code:"ENOENT"});
    const status = tree => fs.readFile(path.join(tree.imports, id, "status.json"), "utf8").then(JSON.parse);
    assert.equal((await status(spare)).state, "working");
    assert.equal((await status(restored)).state, "queued");
    assert.equal(await fs.readFile(path.join(restored.imports, id, "source"),"utf8"), "source");
    for (let i=0; i<2; i++) {
      const reader = open(restored.db);
      assert.deepEqual(await reader.readMaterial("a","c","CHAT#one"), [{text:"original"}]);
      assert.equal(String(await reader.readCreativeFile("a","job","ref")), "ref");
      assert.equal(String(await reader.readCreativeFile("a","job","output")), "output");
      assert.equal(await reader.readCreativeFile("b","job","output"), null);
      assert.equal((await reader.getUser("a")).membershipTier, "plus");
      assert.equal((await reader.local.load()).aiCosts.day.op.status, "unknown");
    }
  });
}

test("failed independent copy removes only its new directory and leaves the source usable", async t => {
  const {base, release, createRelease} = await fixture(t);
  await createRelease();
  const dest = path.join(base, "spare");
  const link = fs.link;
  t.mock.method(fs, "link", async (from, to) => {
    await link(from, to);
    if (to === layout(dest).manifest) await fs.appendFile(layout(dest).db, " ");
  });
  await assert.rejects(snapshots.copySnapshot(release, dest));
  await assert.rejects(fs.stat(dest), {code:"ENOENT"});
  await verify(release);
});

test("loss of a release settings copy must not be mistaken for an unconfigured app", async t => {
  const {release, createRelease} = await fixture(t);
  const write = fs.writeFile;
  t.mock.method(fs, "writeFile", async (name, ...args) => {
    await write(name, ...args);
    if (name === path.join(release,"environment.env")) await fs.unlink(name);
  });
  await assert.rejects(createRelease());
  await assert.rejects(fs.stat(layout(release).manifest), {code:"ENOENT"});
});
