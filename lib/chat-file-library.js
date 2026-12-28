"use strict";

function numbersIn(message) {
  const values = new Set();
  const digits = "零一二三四五六七八九";
  for (const match of message.normalize("NFKC").matchAll(/(?:文件\s*|\bfile\s*#?\s*)(\d+|[零〇一二两三四五六七八九十百千]+)(?![\da-z_]|\.[a-z\d])/gi)) {
    const token = match[1].replace(/两/g, "二").replace(/〇/g, "零");
    let value = Number(token);
    if (Number.isNaN(value)) {
      let total = 0, digit = 0;
      for (const char of token) {
        const scale = { 十: 10, 百: 100, 千: 1000 }[char];
        if (scale) { total += (digit || 1) * scale; digit = 0; }
        else digit = digits.indexOf(char);
      }
      value = total + digit;
    }
    values.add(value);
  }
  return [...values];
}

function excerpt(file) {
  if (file.kind === "file" || !file.text || /^No readable text was extracted/i.test(file.text)) return "";
  return file.text.replace(/\s+/g, " ").trim().slice(0, 100);
}

async function list(db, userId, courseId, conversationId, course) {
  const messages = await db.listMessages(userId, courseId, Infinity, conversationId);
  const uploads = messages.filter(m => m.role === "user" && (m.attachmentRef || m.attachments?.length || m.content?.includes("\n\nAttachments:\n")));
  const missing = new Set(uploads.filter(message => !message.attachmentRef).map(message => message.id));
  const legacy = new Map();
  if (missing.size) {
    for (const group of await db.readChatAttachmentGroups(userId, courseId, missing)) {
      const messageId = group.id.split("#").at(-1);
      if (!legacy.has(messageId)) legacy.set(messageId, group);
    }
  }
  const groups = [];
  for (const message of uploads) {
    const old = !message.attachmentRef && legacy.get(message.id);
    const id = message.attachmentRef || old?.id;
    if (!id) continue;
    let files = message.attachments;
    if (!files?.length || files.some(file => file.excerpt === undefined)) {
      let source = old?.attachments;
      if (!source) {
        source = await db.readMaterial(userId, courseId, "STUDYSOURCE#" + id).catch(error => {
          if (!/material is missing/i.test(error.message)) throw error;
        });
      }
      files = source || await db.readMaterial(userId, courseId, id);
    }
    if (files?.length) groups.push({ id, files });
  }
  groups.sort((a, b) => a.id.localeCompare(b.id));
  if (course) {
    const samples = await require("./sample-courses").sampleChatFiles(db, userId, course);
    for (const file of samples) groups.push({ id: file.id, files: [file], sample: file });
  }
  if (!groups.length) return [];
  const starts = await db.chatFileNumbers(userId, courseId, conversationId, groups);
  return groups.flatMap(group => group.files.map((file, index) => ({
    number: starts[group.id] + index, name: file.name, kind: file.kind, excerpt: file.excerpt ?? excerpt(file),
    reference: group.id, index, ...(group.sample ? {sample: group.sample} : {})
  }))).sort((a, b) => a.number - b.number);
}

async function resolve(db, userId, courseId, conversationId, message, course, fileNumbers = []) {
  if (!Array.isArray(fileNumbers) || fileNumbers.some(n => !Number.isSafeInteger(n) || n < 1)) {
    throw Object.assign(new Error("无效的文件编号。"), { statusCode: 400 });
  }
  // Keep explicit selections first. Never use a client-supplied name or storage key.
  const numbers = fileNumbers.length ? [...new Set([...fileNumbers, ...numbersIn(message)])] : numbersIn(message);
  if (!numbers.length) return [];
  const entries = await list(db, userId, courseId, conversationId, course);
  const byNumber = new Map(entries.map(entry => [entry.number, entry]));
  const originals = new Map();
  const selected = [];
  for (const n of numbers) {
    const entry = byNumber.get(n);
    if (!entry) throw Object.assign(new Error("当前对话文件库中找不到该编号。"), { statusCode: 400 });
    if (!entry.sample && !originals.has(entry.reference)) originals.set(entry.reference, await db.readMaterial(userId, courseId, entry.reference));
    const file = entry.sample || originals.get(entry.reference)?.[entry.index];
    if (!file) throw Object.assign(new Error("引用的文件已不可用。"), { statusCode: 409 });
    selected.push({ ...file, ...(fileNumbers.length ? { number: n, originalName: file.name } : {}),
      name: 'File ' + n + ' - ' + file.name, id: entry.sample?.id || 'attachment:' + entry.reference + ':' + entry.index });
  }
  return selected;
}
module.exports = { list, resolve, numbersIn, excerpt };
