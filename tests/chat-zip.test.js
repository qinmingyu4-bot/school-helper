"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const AdmZip = require("adm-zip");
const { readChatZip, zipBudget, isZip } = require("../lib/chat-zip");
const { render } = require("../public/chat-attachments");
const ui = require("../public/i18n");

function archive(files) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}
const read = (bytes, budget = zipBudget(), slots = 8) =>
  readChatZip(bytes, "资料.zip", budget, slots, { officeKind: name => name.endsWith(".xlsx") ? "xlsx" : "", text: data => data.toString() });

test("ZIP detection preserves Office uploads and counts only readable files", async () => {
  assert.ok(isZip("SAMPLE.ZIP", ""));
  assert.ok(isZip("no-extension", "application/x-zip-compressed"));
  assert.ok(!isZip("sheet.xlsx", "application/zip"));
  const files = await read(archive({ "a/data.csv": "5,86", "b/data.csv": "6,92", "a/.DS_Store": "hidden",
    "__MACOSX/ignored.txt": "ignored", "other.zip": archive({"nested.txt":"private"}), "unsafe.exe":"ignored", "fake.jpg":"invalid" }));
  assert.deepEqual(files.map(f=>f.name), ["资料.zip › a › data.csv", "资料.zip › b › data.csv"]);
  assert.deepEqual(files.map(f=>f.text), ["5,86", "6,92"]);
  assert.equal(files[0].zipSkipped, 3);
  assert.match(render(files), /3 个文件/);
  try {
    ui.setLanguage("en", false);
    assert.match(render(files), /Skipped 3/);
    assert.match(render([{...files[0], zipSkipped:1}]), /Skipped 1 unreadable file in/);
  }
  finally { ui.setLanguage("zh-CN", false); }
});

test("invalid, unsafe, encrypted, empty and oversize archives stop before delivery", async () => {
  const clean = archive({"safe.txt":"abc"});
  const modify = (offset, value) => {
    const bytes = Buffer.from(clean);
    bytes.writeUInt32LE(value, bytes.indexOf(Buffer.from("PK\x01\x02")) + offset);
    return bytes;
  };
  for (const bytes of [Buffer.from("bad"), archive({"data.mph":"binary"}), archive({}),
    Buffer.from(clean.toString("latin1").replaceAll("safe.txt","../a.txt"),"latin1"),
    modify(8, 1), modify(38, 0xa0000000), modify(24, 13*1024*1024)]) {
    await assert.rejects(read(bytes), e => e.statusCode === 400 && !e.message.includes("safe.txt"));
  }
  await assert.rejects(read(archive({"a.csv":"1", "b.txt":"2"}), zipBudget(), 1), /8 个附件/);
  const shared = zipBudget([{fileName:"a.csv",fileData:"data:text/csv;base64,YQ=="}]);
  assert.equal(shared.remaining, 24*1024*1024-1);
  shared.remaining = 5;
  await read(clean, shared);
  await assert.rejects(read(clean, shared), /过大/);
  await assert.rejects(read(archive({"data.xlsx":clean}), {remaining:4096,office:2}), /过大/);
});

test("course ZIP limits and member selection remain separate from message limits", async () => {
  const { readCourseZip } = require("../lib/chat-zip");
  const { requestedStudySources } = require("../lib/chat-zip");
  const bundle = n => archive(Object.fromEntries(Array.from({length:n}, (_,i) => [i+".csv","row"])));
  const read = n => readCourseZip(bundle(n),"data.zip",{officeKind:()=>"",text:buf=>buf.toString()});
  assert.equal((await read(64)).length,64);
  await assert.rejects(read(65),/64/);
  const documents = ["old.zip","data.zip","data.zip"].map((archiveName,i)=>({
    archiveName, title:archiveName+" › 结果 › "+i+".csv", createdAt:"2026-12-2"+i
  }));
  const ask = message => requestedStudySources({documents,message}).named;
  assert.deepEqual(ask("这个 ZIP 里有哪些资料"),documents.slice(1));
  assert.deepEqual(requestedStudySources({documents,message:"这个 ZIP 里的所有文件"}).documents,documents.slice(1));
  assert.deepEqual(requestedStudySources({documents,message:"all files in old.zip"}).documents,[documents[0]]);
  assert.deepEqual(requestedStudySources({documents,message:"整门课的所有文件"}).documents,documents);
  assert.deepEqual(ask("读取 old.zip"),[documents[0]]);
  assert.deepEqual(ask("读取 data.zip 中的 2.csv"),[documents[2]]);
});

test("a failed archive commit leaves existing course data intact and publishes no originals", async t => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { StudyBridgeDatabase } = require("../lib/database");
  const folder = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "archive-commit-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(folder, "db.json");
  const courseGuard = { id: "course", userId: "user" };
  const records = ["a","b"].map(id => ({ id, userId: "user", courseId: "course", text: id }));
  await db.local.write(state => {
    state.courses.course = courseGuard;
    state.documents.original = { id: "original", text: "existing" };
  });
  const materials = [{ id: "DOCFILE#a#PDF", value: { name: "file.pdf" } }];
  const save = db.local.save;
  db.local.save = async () => { throw Error("disk full"); };
  await assert.rejects(db.createArchiveDocuments(records, { courseGuard, materials }), /disk full/);
  db.local.save = save;
  const stored = JSON.parse(await fs.readFile(db.local.file, "utf8"));
  assert.deepEqual(Object.keys(stored.documents), ["original"]);
  assert.equal(stored.materials, undefined);
  assert.equal(await db.readMaterial("user","course",materials[0].id), null);
  await assert.rejects(db.createArchiveDocuments(records, { courseGuard: { ...courseGuard, userId: "other" }, materials }), { statusCode: 404 });
  await db.createArchiveDocuments(records, { courseGuard, materials });
  assert.deepEqual(await db.readMaterial("user","course",materials[0].id), materials[0].value);
  assert.deepEqual(await db.local.read(state => Object.keys(state.documents)), ["original","a","b"]);
});
