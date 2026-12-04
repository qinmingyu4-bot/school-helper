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

async function list(db, userId, course, conversationId) {
  const courseId = course.id;
  const messages = await db.listMessages(userId, courseId, Infinity, conversationId);
  const uploads = messages.filter(m => m.role === "user" && (m.attachmentRef || m.attachments?.length || m.content?.includes("\n\nAttachments:\n")));
  const legacy = uploads.some(m => !m.attachmentRef)
    ? await db.listChatAttachmentGroups(userId, courseId, conversationId) : [];
  const groups = [];
  for (const message of uploads) {
    const old = !message.attachmentRef && legacy.find(group => group.id.endsWith("#" + message.id));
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
  if (process.env.STUDYBRIDGE_PRIVATE_BETA === "true") {
    const samples = await require("./beta-sample-courses").sampleChatFiles(db, userId, course);
    for (const sample of samples) groups.push({ id: sample.id, files: [sample], sample });
  }
  if (!groups.length) return [];
  const starts = await db.chatFileNumbers(userId, courseId, conversationId, groups);
  return groups.flatMap(group => group.files.map((file, index) => ({
    number: starts[group.id] + index, name: file.name, kind: file.kind, excerpt: file.excerpt ?? excerpt(file),
    reference: group.id, index, sample: group.sample
  }))).sort((a, b) => a.number - b.number);
}

async function resolve(db, userId, course, conversationId, message, fileNumbers = []) {
  if (!Array.isArray(fileNumbers) || fileNumbers.some(n => !Number.isSafeInteger(n) || n < 1)) {
    throw Object.assign(new Error("无效的文件编号。"), { statusCode: 400 });
  }
  const numbers = [...new Set([...fileNumbers, ...numbersIn(message)])];
  if (!numbers.length) return [];
  const entries = await list(db, userId, course, conversationId);
  const originals = new Map();
  const selected = [];
  for (const n of numbers) {
    const entry = entries.find(item => item.number === n);
    if (!entry) throw Object.assign(new Error("当前对话文件库中找不到该编号。"), { statusCode: 400 });
    let file = entry.sample;
    if (!file) {
      if (!originals.has(entry.reference)) originals.set(entry.reference, await db.readMaterial(userId, course.id, entry.reference));
      file = originals.get(entry.reference)?.[entry.index];
    }
    if (!file) throw Object.assign(new Error("引用的文件已不可用。"), { statusCode: 409 });
    selected.push({ ...file, number: n, originalName: file.name, name: 'File ' + n + ' - ' + file.name, id: entry.sample?.id || 'attachment:' + entry.reference + ':' + entry.index });
  }
  return selected;
}
module.exports = { list, resolve, numbersIn, excerpt };
