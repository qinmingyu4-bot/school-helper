'use strict';
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const {createHash, randomUUID} = require('node:crypto');
const path = require('node:path');

// This helper also runs from the standalone pre-deploy backup, without the app.
const maxBytes = 50 * 1024 * 1024; // public/upload-limits.js
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const valid = ok => { if (!ok) throw Error('Invalid classroom import snapshot.'); };
const missing = e => { if (e.code !== 'ENOENT') throw e; };

async function directory(dir) {
  const stat = await fs.lstat(dir).catch(missing);
  if (!stat) return false;
  valid(stat.isDirectory() && !stat.isSymbolicLink());
  return true;
}

// Only fixed filenames under validated job IDs. Hash binaries without loading
// the entire queue in memory. Never follow source links or wait on a pipe.
async function inspect(dir, name, {json = false, pdf = false, limit = maxBytes} = {}) {
  const target = path.join(dir,name);
  const link = await fs.lstat(target);
  valid(link.isFile() && link.nlink === 1);
  const file = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat();
    valid(before.dev === link.dev && before.ino === link.ino);
    valid(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= limit);
    const hash = createHash('sha256');
    let bytes = 0, data;
    if (json) {
      const body = await file.readFile();
      bytes = body.length;
      hash.update(body);
      try { data = JSON.parse(body); }
      catch { throw Error('Invalid classroom import metadata.'); }
    } else {
      for await (const chunk of file.createReadStream({autoClose:false})) {
        if (pdf && !bytes) valid(chunk.subarray(0,5).toString() === '%PDF-');
        bytes += chunk.length;
        valid(bytes <= limit);
        hash.update(chunk);
      }
    }
    const after = await file.stat();
    valid(bytes === before.size && after.size === bytes && before.mtimeMs === after.mtimeMs);
    return {bytes, sha256:hash.digest('hex'), data};
  } finally { await file.close(); }
}

async function inspectJob(root, id, state) {
  const dir = path.join(root, id);
  const status = () => inspect(dir, 'status.json', {json:true, limit:65536}).catch(missing);
  // Status is published by atomic rename. An upload without a status has not
  // been accepted. A conversion artifact with no status is not a new upload.
  for (let attempt=0; attempt<6; attempt++) {
    if (!await directory(dir)) return [];
    const first = await status();
    if (!first) {
      const names = await fs.readdir(dir).catch(missing);
      if (await status()) continue;
      valid(!names || !names.some(n => n === 'pages.pdf' || n === 'pages.json'));
      return [];
    }
    const job = first.data;
    valid(job?.id === id);
    if (job.state === 'ready' || job.state === 'failed') return [];
    valid(['queued','working','choose','filing'].includes(job.state));
    const {owner, courseId} = job;
    valid(typeof owner === 'string' && !!owner && state.users?.[owner]?.id === owner);
    valid(Number.isSafeInteger(job.updated) && job.updated > 0 && Number.isSafeInteger(job.size));
    valid(typeof job.name === 'string' && /\.(pdf|docx?|pptx?|jpe?g|png)$/i.test(job.name));
    if (job.state === 'filing') {
      const course = state.courses?.[courseId];
      valid(typeof courseId === 'string' && !!courseId && course?.userId === owner && course.id === courseId);
      valid(course.chatType !== 'general' && course.name !== 'Schedule & Deadlines');
    } else valid(courseId == null);
    const existing = state.documents?.['doc_'+id];
    if (existing) valid(job.state === 'filing' && existing.userId === owner && existing.courseId === courseId);
    const rows = [];
    function add(name, {bytes,sha256}) { rows.push({name:id+'/'+name, bytes, sha256, owner}); }
    add('status.json', first);
    let failure;
    try {
      const prepared = job.state === 'choose' || job.state === 'filing';
      const pdf = /\.pdf$/i.test(job.name);
      const source = await inspect(dir, 'source', {pdf:prepared && pdf});
      valid(source.bytes === job.size);
      add('source', source);
      // A running converter may have partially written pages. On restart the
      // application queues it again from source, never from partial output.
      if (prepared) {
        const pages = await inspect(dir, 'pages.json', {json:true});
        valid(Number.isSafeInteger(pages.data?.pages) && pages.data.pages > 0 &&
          typeof pages.data.text === 'string' && Array.isArray(pages.data.sourcePages));
        add('pages.json', pages);
        if (!pdf) add('pages.pdf', await inspect(dir, 'pages.pdf', {pdf:true}));
      }
    } catch (error) { failure = error; }
    if ((await status())?.sha256 !== first.sha256) continue;
    if (failure) throw failure;
    return rows;
  }
  throw Error('Classroom import changed during backup.');
}

async function planImports(root, state) {
  valid(path.isAbsolute(root) && !root.split(path.sep).includes('..'));
  root = path.resolve(root);
  valid(root !== path.parse(root).root);
  if (!await directory(root)) return [];
  const rows = [];
  for (const id of await fs.readdir(root)) {
    valid(uuid.test(id));
    rows.push(...await inspectJob(root,id,state));
  }
  return rows.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

// Caller has already copied and verified the snapshot in a private new tree.
// Give restored jobs a fresh TTL before the import worker starts. Preserve the
// original id and publishing flag so an interrupted filing stays idempotent.
async function prepareRestoredImports(root, state, now=Date.now()) {
  valid(Number.isSafeInteger(now) && now>0);
  const jobs = (await planImports(root,state)).filter(r=>r.name.endsWith('/status.json'));
  for (const row of jobs) {
    const file = path.join(root,row.name);
    const dir = path.dirname(file);
    const current = await inspect(dir,'status.json',{json:true,limit:65536});
    valid(current.sha256 === row.sha256);
    const updated = {...current.data, updated:now};
    if (updated.state === 'working') updated.state = 'queued';
    const temp = path.join(dir,'status-'+randomUUID()+'.tmp');
    await fs.writeFile(temp,JSON.stringify(updated),{mode:0o600,flag:'wx'});
    await fs.rename(temp,file);
    const final = await inspect(dir,'status.json',{json:true,limit:65536});
    valid(final.sha256 === createHash('sha256').update(JSON.stringify(updated)).digest('hex'));
  }
  return jobs.length;
}

module.exports = {planImports,prepareRestoredImports};
