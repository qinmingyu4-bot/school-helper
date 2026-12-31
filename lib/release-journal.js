"use strict";

// Only active during the reviewed, single-writer architecture transition.
// The release backup is generation zero. A record is durable before publication.
// A missing acknowledgement never authorizes replaying a speculative write.
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { materialPlan } = require("./local-backup");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const check = ok => { if (!ok) throw Error("Unverified release journal. Keep writes paused."); };
const marker = root => path.join(root, ".studybridge-recovery.json");
const eventName = n => String(n).padStart(12, "0") + ".json";
const missing = e => { if (e.code !== "ENOENT") throw e; };
const dict = o => !!o && typeof o === "object" && !Array.isArray(o);
const options = { mode: 0o600, flag: "wx", flush: true };

async function read(file) {
  const fd = await fs.open(file, sync.constants.O_RDONLY | sync.constants.O_NOFOLLOW | sync.constants.O_NONBLOCK);
  try {
    const s = await fd.stat();
    check(s.isFile() && s.nlink === 1);
    return await fd.readFile();
  } finally { await fd.close(); }
}
async function privateDir(dir) {
  const s = await fs.lstat(dir);
  check(s.isDirectory() && !(s.mode & 0o077) && await fs.realpath(dir) === dir);
}
async function flushDirectory(dir) {
  const fd = await fs.open(dir, "r");
  try { await fd.sync(); } finally { await fd.close(); }
}
async function head(dir, value) {
  const name = path.join(dir, "HEAD");
  if (!value) {
    const h = JSON.parse(await read(name));
    check(h.format === 1 && Number.isSafeInteger(h.count) && h.count >= 0 &&
      [h.base, h.last, h.database].every(x => /^[a-f0-9]{64}$/.test(x)));
    check(!await fs.lstat(path.join(dir, eventName(h.count + 1))).catch(missing));
    return h;
  }
  const temp = name + "." + randomUUID();
  await fs.writeFile(temp, JSON.stringify(value), options);
  await fs.rename(temp, name);
  await flushDirectory(dir);
}

// Save exactly the changed UTF-8 bytes. Common prefixes and suffixes
// usually span most of the database. No parsing or copying user records
// on this path. Compression handles edits in widely separated tables.
const { promisify } = require("node:util");
const { deflateRaw, inflateRaw } = require("node:zlib");
const compress = promisify(deflateRaw), expand = promisify(inflateRaw);
async function delta(a, b) {
  const max = Math.min(a.length, b.length), block = 16384;
  let start = 0, end = 0;
  while (start + block <= max &&
    a.subarray(start,start+block).equals(b.subarray(start,start+block))) start += block;
  while (start < max && a[start] === b[start]) start++;
  while (end + block <= max - start &&
    a.subarray(a.length-end-block,a.length-end).equals(b.subarray(b.length-end-block,b.length-end))) end += block;
  while (end < max-start && a[a.length-1-end] === b[b.length-1-end]) end++;
  const bytes = b.subarray(start, b.length-end);
  const packed = bytes.length >= 32768;
  const content = packed ? await compress(bytes, { level:1 }) : bytes;
  return { start, end, size:bytes.length, packed, body:content.toString("base64") };
}
async function apply(before, patch) {
  const { start, end, size, packed, body } = patch;
  check([start,end,size].every(n=>Number.isSafeInteger(n) && n>=0) && start+end<=before.length);
  check(start+end+size <= require("node:buffer").constants.MAX_STRING_LENGTH * 3);
  check(typeof body === "string" && packed === (size>=32768));
  let bytes = Buffer.from(body, "base64");
  if (packed) bytes = await expand(bytes,{maxOutputLength:size});
  check(bytes.length === size);
  return Buffer.concat([before.subarray(0,start), bytes, before.subarray(before.length-end)]);
}

async function initialize(root, backup, previous, target) {
  const { manifest, db } = await require("./local-backup").verify(backup);
  const m = JSON.parse(manifest), base = hash(manifest);
  check(m.previousCommit === previous && m.targetCommit === target && m.mode === "local");
  await privateDir(backup);
  const dir = path.join(backup, "journal");
  await fs.mkdir(dir, { mode: 0o700 });
  await fs.mkdir(path.join(dir, "blobs"), { mode: 0o700 });
  await head(dir, { format: 1, count: 0, base, last: base, database: hash(db) });
  await fs.writeFile(marker(root), JSON.stringify({ dir, base, previous, target, file: m.databaseFile }), options);
  await flushDirectory(root);
}

// No supported local command removes an account, changes its owner or
// rewinds a payment ledger. Course/message deletion remains a normal event.
function protectIdentity(before, after) {
  for (const table of ["users", "courses", "documents", "messages"]) check(dict(after[table]));
  for (const [id, user] of Object.entries(before.users)) {
    check(Object.hasOwn(after.users, id) && after.users[id]?.id === user.id);
  }
  for (const table of ["billing", "alipayTest", "alipayLive"]) {
    for (const [id, old] of Object.entries(before[table] || {})) {
      const row = after[table]?.[id];
      check(Object.hasOwn(after[table] || {}, id) && row?.userId === old.userId && row.mode === old.mode);
      if (old.customerId) check(row.customerId === old.customerId);
      if (Number.isSafeInteger(old.version)) check(Number.isSafeInteger(row.version) && row.version >= old.version);
    }
  }
}

async function open(config, local) {
  const { dir, file, base } = config;
  check(file === local.file && dir === path.resolve(dir) && path.basename(dir) === "journal");
  await privateDir(dir);
  await privateDir(path.join(dir, "blobs"));
  let cursor = await head(dir);
  const manifest = await read(path.join(dir, "../manifest.json"));
  check(cursor.base === base && hash(manifest) === base);
  const m = JSON.parse(manifest);
  check(m.databaseFile === file && m.previousCommit === config.previous && m.targetCommit === config.target);
  let last = base;
  const entries = await fs.readdir(dir);
  check(entries.length === cursor.count + 2);
  for (let i = 1; i <= cursor.count; i++) {
    const bytes = await read(path.join(dir, eventName(i)));
    const event = JSON.parse(bytes);
    check(event.count === i && event.parent === last);
    last = hash(bytes);
  }
  check(last === cursor.last);
  await require("./local-backup").verifyLive(file);
  let data = JSON.parse(await read(file));
  check(hash(JSON.stringify(data)) === cursor.database);
  let next = Promise.resolve(), failed = false;
  async function blob(bytes) {
    const id = hash(bytes), target = path.join(dir, "blobs", id);
    await fs.writeFile(target, bytes, options).catch(e => { if (e.code !== "EEXIST") throw e; });
    check(hash(await read(target)) === id);
    await flushDirectory(path.dirname(target));
    return id;
  }
  function commit(build, publish) {
    const task = next.then(async () => {
      check(!failed && local.file === file);
      const space = await fs.statfs(dir);
      check(space.bavail * space.bsize > 256 * 1024 * 1024);
      const current = await head(dir);
      check(current.last === cursor.last && current.count === cursor.count && current.database === cursor.database);
      const { change, database = cursor.database } = await build();
      const count = cursor.count + 1, record = path.join(dir, eventName(count));
      const body = JSON.stringify({ count, parent: cursor.last, database, change });
      await fs.writeFile(record, body, options);
      await flushDirectory(dir);
      try { await publish(); }
      catch (e) { await fs.unlink(record); throw e; }
      cursor = { ...cursor, count, last: hash(body), database };
      // Publication is already durable. Never tell attachment cleanup that
      // its referenced file is disposable if acknowledgement now fails.
      try {
        await flushDirectory(path.dirname(file));
        await head(dir, cursor);
      }
      catch {
        failed = true;
        local.writer.saveFailures++;
        console.error("Release journal acknowledgement failed. Stop and reconcile the pending entry.");
      }
    });
    next = task.catch(() => { failed = true; local.writer.saveFailures++; });
    return task;
  }

  return {
    get failed() { return failed; },
    verifyDatabase(state) { check(!failed && hash(JSON.stringify(state)) === cursor.database); },
    database(text, publish, after = JSON.parse(text)) {
      return commit(async () => {
        let before = await read(file);
        // The original installation may have used a pretty-printed JSON file.
        if (hash(before) !== cursor.database) {
          before = Buffer.from(JSON.stringify(JSON.parse(before)));
          check(hash(before) === cursor.database);
        }
        const bytes = Buffer.isBuffer(text) ? text : Buffer.from(text);
        protectIdentity(data, after);
        const rows = Object.fromEntries(Object.entries(after.materials || {}).filter(([key,row]) =>
          row.file && data.materials?.[key]?.file?.digest !== row.file.digest));
        for (const row of materialPlan({ materials: rows })) {
          const bytes = await read(path.join(path.dirname(file), "material-files", row.name));
          check(bytes.length === row.bytes && await blob(bytes) === row.sha256);
        }
        const patch = await delta(before, bytes);
        // Keep just the previous immutable ownership and reference maps.
        const { users, billing, alipayTest, alipayLive, materials } = after;
        data = { users, billing, alipayTest, alipayLive, materials };
        return { change: { type: "database", patch }, database: hash(bytes) };
      }, publish);
    },
    creative(name, bytes, publish) {
      return commit(async () => ({ change: { type: "creative", name, digest: await blob(bytes) } }), publish);
    },
    removeCreative(prefix, publish) {
      return commit(async () => ({ change: { type: "removeCreative", prefix } }), publish);
    },
    import(job, publish) {
      return commit(async () => {
        check(/^[a-f0-9-]{36}$/i.test(job.id));
        const files = {};
        if (!["failed", "ready", "removed"].includes(job.state)) {
          const names = ["source"];
          if (["choose","filing"].includes(job.state)) {
            names.push("pages.json");
            if (!/\.pdf$/i.test(job.name)) names.push("pages.pdf");
          }
          for (const name of names) files[name] = await blob(await read(path.join(path.dirname(file), "class-note-imports", job.id, name)));
          files["status.json"] = await blob(Buffer.from(JSON.stringify(job)));
        }
        return { change: { type: "import", id: job.id, files } };
      }, publish);
    }
  };
}

function bind(root, db) {
  const file = marker(root);
  if (!sync.lstatSync(file, { throwIfNoEntry: false })) return;
  check(!db.dynamo && process.env.STUDYBRIDGE_PRIVATE_BETA !== "true");
  const stat = sync.lstatSync(file);
  check(stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o077));
  const config = JSON.parse(sync.readFileSync(file));
  return open(config, db.local).then(journal => { db.local.journal = journal; });
}

module.exports = { hash, check, marker, read, privateDir, head, eventName, apply, initialize, open, bind };
