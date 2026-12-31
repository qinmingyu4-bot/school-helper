"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { StudyBridgeDatabase } = require("../lib/database");
const { backupRelease } = require("../scripts/release-backup");
const { verify, restore } = require("../lib/local-backup");
const { initialize, bind, eventName, head, hash } = require("../lib/release-journal");
const { compare, replay, reconstruct } = require("../scripts/release-replay");
const { canConfirmSaves } = require("../lib/study-transition");
const previous = "1".repeat(40), target = "2".repeat(40);
const baseline = process.env.STUDYBRIDGE_TEST_BASELINE;
const Reader = baseline ? require(path.resolve(baseline, "lib/database")).StudyBridgeDatabase : StudyBridgeDatabase;

function open(DB, file) {
  const db = new DB();
  db.dynamo = null;
  db.local.file = file;
  return db;
}
async function fixture(t) {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "sb-replay-")));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "app"), file = path.join(root, "data", "store.json");
  const backup = path.join(parent, "backup"), dir = path.join(backup, "journal");
  const old = open(Reader, file);
  await old.createUser({ id: "a", email: "a@example.test", profile: { sbId: "alice000" }, legacy: "keep" });
  await old.createCourse({ id: "math", name: "math", userId: "a" });
  await old.writeMaterial("a","math","saved", { text: "before" });
  await old.saveGradePlan("a","math",{ version: 0, categories: [], source: "old" });
  await fs.writeFile(path.join(root, ".env"), "TEST=fixture-only\n", { mode: 0o600 });
  await backupRelease({ root, directory: backup, env: { LOCAL_DB_FILE:file }, previousCommit: previous, targetCommit: target });
  await initialize(root, backup, previous, target);
  const start = async () => {
    const db = open(StudyBridgeDatabase, file);
    await bind(root, db);
    return db;
  };
  return { parent, root, file, backup, dir, start, db: await start(), dest: path.join(parent,"output") };
}

test("predecessor → protected writes → disk loss → isolated rebuild readable by predecessor", async t => {
  const { parent, root, file, backup, db, start, dest } = await fixture(t);
  const first = await compare(root, previous, target, parent);
  assert.equal(first, 0);
  await db.createUser({ id: "b", email: "b@example.test", profile: { sbId: "bravo000" } });
  await db.createCourse({ id: "new", userId: "b", name: "private" });
  await db.changeBilling("b", () => ({ userId:"b", mode:"test", customerId:"cus_example", eventId:"once", status:"paid" }));
  await db.updateUser("b", { membershipTier:"plus" });
  const conversation = await db.createConversation("b","new");
  const files = [{ name:"new.txt", dataUrl:"data:text/plain;base64,bmV3" }];
  const ref = await db.saveChatAttachments("b","new","new-chat",files);
  await db.createMessage({ userId:"b", courseId:"new", id:"new-chat", role:"user", conversationId:conversation.id, content:"new", attachmentRef:ref });
  await db.createDocument({ userId:"b", courseId:"new", id:"schedule1", type:"schedule", title:"Exam", text:'{"startsAt":"2027-01-01"}' });
  await db.saveGradePlan("a","math",{ version: 1, categories: [], source: "updated" });
  await db.saveCreativeFile("b", "job", "image", Buffer.from("example"));
  await db.saveCreativeJob({userId:"b", id:"job", status:"ready", files:[{ id:"image", size:7 }]});
  await db.saveCreativeFile("b", "draft", "deleted", Buffer.from("example"));
  await db.deleteCreativeFiles("b","draft");
  await db.writeMaterial("a","math","saved", {text:"changed"});
  const reboot = await start();
  await reboot.local.write(state => {
    state.aiCosts = { day: { trial: { status:"calculated", amountMicros:4, operationId:"only-once" } } };
    state.legacy = JSON.parse('{"__proto__":{"guard":1},"constructor":"keep"}');
  });
  await Promise.all(Array.from({length: 19}, (_,i) =>
    reboot.local.write(s => { s.legacy["k"+i] = i; }, { batch:true, tables:["legacy"] })));
  const expected = JSON.parse(await fs.readFile(file));
  assert.equal(await compare(root,previous,target,parent), (await replay(backup)).limit);
  await assert.rejects(compare(root,target,previous,parent));
  await fs.rm(path.dirname(file), {recursive:true});
  const result = await reconstruct(backup, dest);
  assert.equal(result.evidenceOnly, false);
  const output = path.join(dest, "recovered");
  assert.deepEqual((await verify(output)).state, expected);
  await assert.rejects(reconstruct(backup, dest));
  await restore(output, path.join(parent, "clean"));
  const old = open(Reader, path.join(parent,"clean","database.json"));
  assert.equal((await old.getUser("a")).legacy, "keep");
  assert.equal((await old.getUser("b")).membershipTier, "plus");
  assert.equal((await old.getBilling("b")).version, 1);
  assert.equal(await old.billingCustomerOwner("cus_example").then(r=>r.userId), "b");
  assert.equal((await old.getGradePlan("a","math")).version, 2);
  assert.equal((await old.getDocumentHeader("b","new","schedule1")).title, "Exam");
  assert.equal((await old.listMessages("b","new",10,conversation.id))[0].content, "new");
  assert.equal((await old.listMessages("a","new",10,conversation.id)).length, 0);
  assert.deepEqual(await old.readMaterial("b","new",ref), files);
  assert.ok(!await old.readMaterial("a","new",ref));
  assert.deepEqual(await old.readMaterial("a","math","saved"), { text:"changed" });
  assert.equal(String(await old.readCreativeFile("b","job","image")), "example");
  assert.equal(await old.readCreativeFile("b","draft","deleted"), null);
  assert.equal(Object.prototype.guard, undefined);
});

test("new file import, completed import, deleted rows and forensic cut do not overwrite the latest copy", async t => {
  const { db, backup, dest, file, parent, root } = await fixture(t);
  const id = randomUUID(), folder = path.join(path.dirname(file), "class-note-imports", id);
  await fs.mkdir(folder,{recursive:true});
  const job = { id, owner:"a", name:"x.pdf", size:7, updated:Date.now(), state:"queued" };
  await fs.writeFile(path.join(folder,"source"), "%PDF-ok");
  await db.local.journal.import(job, () => fs.writeFile(path.join(folder,"status.json"),JSON.stringify(job)));
  const cut = await compare(root,previous,target,parent);
  await db.local.write(state => { state.temporary = { row:"remove" }; });
  await db.local.write(state => { delete state.temporary.row; });
  await db.local.journal.import({id, state:"removed"}, () => fs.rm(folder,{recursive:true}));
  await compare(root,previous,target,parent);
  assert.equal((await reconstruct(backup,dest,cut)).evidenceOnly, true);
  const earlier = await verify(path.join(dest,"recovered"));
  assert.equal(earlier.entries.importInventory.length,2);
  await assert.rejects(restore(path.join(dest,"recovered"),path.join(parent,"not-restorable")));
  const latest = await replay(backup);
  assert.equal(latest.assets.imports.size,0);
  assert.deepEqual(latest.state.temporary,{});
  assert.deepEqual(JSON.parse(await fs.readFile(file)), latest.state);
});

for (const fault of ["empty table", "truncated", "wrong user", "unsettled", "missing attachment"]) {
  test("do not certify a stopped writer after " + fault, async t => {
    const { root, file, db, backup, parent, dest, start } = await fixture(t);
    await db.writeMaterial("a","math","fresh", "new");
    const saved = JSON.parse(await fs.readFile(file));
    if (fault === "missing attachment") await fs.rm(path.join(path.dirname(file),"material-files"), {recursive:true});
    else if (fault === "unsettled") await db.local.write(state=>{ state.aiCosts = { day:{ x:{status:"pending"} } }; });
    else {
      const damaged = structuredClone(saved);
      if (fault === "empty table") damaged.users = {};
      else damaged.users.a.id = "b";
      await fs.writeFile(file, fault === "truncated" ? "broken" : JSON.stringify(damaged));
      await assert.rejects(start());
    }
    await assert.rejects(compare(root,previous,target,parent));
    const result = await reconstruct(backup,dest);
    assert.equal(result.evidenceOnly, fault === "unsettled");
    if (!result.evidenceOnly) assert.deepEqual((await verify(path.join(dest,"recovered"))).state, saved);
  });
}

for (const fault of ["gap", "pending", "edited entry", "edited blob", "edited baseline", "redirected blob"]) {
  test("fail closed on " + fault, async t => {
    const { db, file, backup, dir, dest, parent } = await fixture(t);
    await db.writeMaterial("a","math","fresh", "fresh");
    const count = (await head(dir)).count;
    const record = path.join(dir, eventName(count));
    const blob = path.join(dir, "blobs", hash(JSON.stringify("fresh")));
    const latest = await fs.readFile(file);
    if (fault === "gap") await fs.unlink(record);
    if (fault === "pending") await fs.writeFile(path.join(dir,eventName(count+1)), "pending");
    if (fault === "edited entry") await fs.appendFile(record," ");
    if (fault === "edited blob") await fs.writeFile(blob, "bad");
    if (fault === "edited baseline") await fs.appendFile(path.join(backup,"database.json")," ");
    if (fault === "redirected blob") {
      await fs.rename(blob,path.join(parent,"outside"));
      await fs.symlink(path.join(parent,"outside"),blob);
    }
    await assert.rejects(reconstruct(backup, dest));
    assert.deepEqual(await fs.readFile(file), latest);
    await assert.rejects(fs.access(dest));
  });
}

test("a failed journal preparation or refused publish cannot commit or confirm a clean stop", async t => {
  const { db, file, dir, backup } = await fixture(t);
  const before = await fs.readFile(file);
  await assert.rejects(db.local.journal.database(before.toString(), async () => { throw Error("refused"); }));
  assert.equal(canConfirmSaves(db),false);
  await assert.rejects(db.local.write(s=>{s.users = {}; }));
  assert.deepEqual(await fs.readFile(file), before);
  assert.equal((await head(dir)).count, 0);
  assert.equal((await replay(backup)).limit, 0);
});

for (const [name, mutate] of [
  ["lost account", s => { delete s.users.a; }],
  ["switched owner", s => { s.users.a.id = "b"; }],
  ["lost payment", s => { delete s.billing.a; }],
  ["payment rewind", s => { s.billing.a.version--; }],
  ["payment reassignment", s => { s.billing.a.customerId = "cus_other"; }]
]) test("a second handle also rejects " + name + " before publication", async t => {
  const { db, file } = await fixture(t);
  await db.changeBilling("a",()=>({ userId:"a", mode:"test", customerId:"cus_tenant" }));
  const original = await fs.readFile(file);
  const other = open(StudyBridgeDatabase,file);
  await assert.rejects(other.local.write(mutate),/Unverified/);
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal(canConfirmSaves(db),false);
});

test("byte deltas retain unicode boundaries, reordered fields, large disjoint edits and deletions", async t => {
  const { db, backup, file, dir, root, parent } = await fixture(t);
  const write = async mutate => {
    await db.local.write(mutate);
    const current = await fs.readFile(file);
    const result = await replay(backup);
    assert.deepEqual(Buffer.from(JSON.stringify(result.state)),current);
    return JSON.parse(await fs.readFile(path.join(dir,eventName(result.limit)))).change.patch;
  };
  const large = await write(s=>{s.one="你";s.long="🧑‍🎓".repeat(5000);s.two=42;});
  assert.ok(large.packed);
  const small = await write(s=>{s.one="佡";});
  assert.ok(!small.packed && small.size < 4);
  await write(s=>{s.one="新";delete s.two;});
  await write(s=>{delete s.long;});
  await write(s=>{const users=s.users;delete s.users;s.users=users;});
  await write(()=>{});
  await compare(root,previous,target,parent);
});
