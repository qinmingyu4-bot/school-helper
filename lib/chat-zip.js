"use strict";

const AdmZip = require("adm-zip");
const { imageData } = require("./study-figures");
const { chatFiles, courseFileBytes } = require("../shared/files").uploadLimits;

const MiB = 1024 * 1024;
const invalid = "无法读取 ZIP。请检查压缩包是否损坏或加密，再上传未加密的 ZIP。";
const oversized = "ZIP 展开后过大，请分批上传。单个文件上限 12 MB，PDF 上限 8 MB，每条消息合计上限 24 MB。";
const tooMany = `ZIP 展开后每条消息最多上传 ${chatFiles} 个附件，请分批发送。`;
const tooManyCourse = "一个课程 ZIP 最多导入 64 份资料，请分批上传。";
const courseSize = "课程 ZIP 展开后合计最多 50 MB，Office 内部文件合计最多 32 MB，请分批上传。";
const empty = "ZIP 中没有可读取的文件。请检查图片、PDF、Office 文档或文本文件是否完整。";
const reject = message => Object.assign(new Error(message), { statusCode: 400 });
const images = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const textTypes = new Set(["txt", "md", "csv", "tsv", "json"]);

// adm-zip constructs implicit directories when it reads the central directory.
// Bound both the entry count and the path complexity before that work.
const decoder = {
  encode: value => Buffer.from(value),
  decode(bytes) {
    if (bytes.length > 1024) throw reject(invalid);
    const name = bytes.toString("utf8").replaceAll("\\", "/");
    if (name.split("/").length > 24 || /^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)|[\x00-\x1f\x7f]/i.test(name)) throw reject(invalid);
    return name;
  }
};

function openZip(bytes, limit, budget, office = false) {
  const zip = new AdmZip(bytes, { decoder });
  if (zip.getEntryCount() > limit) throw reject("ZIP 目录项过多，请分批上传或精简 Office 文件。");
  for (const entry of zip.getEntries()) {
    const { flags, method, size, compressedSize, attr } = entry.header;
    if ((flags & 1) || ((attr >>> 16) & 0xf000) === 0xa000) throw reject(invalid);
    if (entry.isDirectory) continue;
    if (!Number.isSafeInteger(size) || size < 0 || (method === 0 && compressedSize !== size)) throw reject(invalid);
    if (office && (budget.office -= size) < 0) throw sizeError(budget.course);
  }
  return zip;
}

function isZip(name, mime) {
  return /\.zip$/i.test(name) || (/^application\/(?:x-)?zip(?:-compressed)?$/.test(mime) && !/\.(docx|pptx|xlsx)$/i.test(name));
}

const sizeError = course => reject(course ? courseSize : oversized);

function zipBudget(input = []) {
  const budget = { remaining: 24 * MiB, office: 32 * MiB };
  for (const item of input) {
    const mime = String(item.mime || item.fileType || item.type || "").trim().toLowerCase();
    if (isZip(item.name || item.fileName || item.title, mime)) continue;
    const raw = String(item.dataUrl || item.fileData || "");
    budget.remaining -= raw ? Buffer.byteLength(raw.slice(raw.lastIndexOf(",") + 1), "base64")
      : Buffer.byteLength(String(item.text || item.fileText || ""));
  }
  return budget;
}

// Read only selected entries, never write archive paths or recurse into other
// archives. Office containers share a second, request-wide inflation budget.
function readCourseZip(bytes, archive, readers) {
  return readChatZip(bytes, archive, { course: true, remaining: courseFileBytes, office: 32 * MiB }, 64, readers);
}

async function readChatZip(bytes, archive, budget, slots, readers) {
  try {
    const maxBytes = budget.course ? courseFileBytes : 12 * MiB;
    if (bytes.length > maxBytes) throw sizeError(budget.course);
    const zip = openZip(bytes, 256, budget);
    const files = [];
    let extractedText = courseFileBytes;
    let skipped = 0;
    for (const entry of zip.getEntries()) {
      const path = entry.entryName;
      if (entry.isDirectory || /(?:^|\/)(?:\.|__MACOSX(?:\/|$)|Thumbs\.db$)/i.test(path)) continue;
      const ext = path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
      const office = readers.officeKind(path);
      if (!office && !images.has(ext) && !textTypes.has(ext) && ext !== "pdf") { skipped++; continue; }
      if (files.length >= slots) throw reject(budget.course ? tooManyCourse : tooMany);
      const { size } = entry.header;
      const maxEntry = !budget.course && ext === "pdf" ? 8 * MiB : maxBytes;
      if (size > maxEntry || (budget.remaining -= size) < 0) throw sizeError(budget.course);
      if (!size) { skipped++; continue; }
      const data = entry.getData();
      if (data.length !== size) throw reject(invalid);
      const label = archive + " › " + path.replaceAll("/", " › ");
      const name = label.length > 180 ? label.slice(0, 48) + "…" + label.slice(-131) : label;
      let file;
      if (images.has(ext)) {
        const dataUrl = imageData(data);
        if (dataUrl) file = { name, size, kind: "image", mime: dataUrl.slice(5, dataUrl.indexOf(";")), dataUrl };
      } else if (ext === "pdf") {
        if (data.subarray(0, 5).toString() === "%PDF-") file = await readers.readStudyPdf(data, name, maxEntry);
      } else if (office) {
        const container = office.endsWith("x") ? openZip(data, 2000, budget, true) : null;
        const media = {};
        const text = readers.officeText(data, office, media, container, maxEntry);
        if (text || media.figureCount) file = { name, size, kind: office, mime: "application/" + office, ...media, text };
      } else {
        const text = readers.text(data);
        if (text) file = { name, size, kind: "text", mime: ext === "csv" ? "text/csv" : "text/plain", text };
      }
      if (budget.course && file?.text && (extractedText -= Buffer.byteLength(file.text)) < 0) throw sizeError(true);
      if (file) files.push(file);
      else skipped++;
    }
    if (!files.length) throw reject(empty);
    if (skipped) files[0].zipSkipped = skipped;
    return files;
  } catch (error) {
    if (error.statusCode === 400) throw error;
    throw reject(invalid);
  }
}

// Limit an archive question to its members. Keep the ordinary course context
// for general questions and explicit whole-course reviews.
function requestedStudySources({ documents, attachments = [], message }) {
  const question = message.normalize("NFKC").toLowerCase();
  const matches = value => value && question.includes(value.normalize("NFKC").toLowerCase());
  const all = { documents, attachments, named: [] };
  if (/整门课|全课程|全学期|(?:entire|whole|full) course/i.test(question)) return all;
  const archives = documents.filter(doc => doc.archiveName);
  const members = archives.filter(doc => matches(doc.title.split(" › ").at(-1)));
  const named = archives.filter(doc => matches(doc.archiveName));
  let selected = members.length ? (named.length ? members.filter(doc => named.includes(doc)) : members) : named;
  const zipFiles = attachments.filter(file => /\.zip › /i.test(file.name));
  const files = zipFiles.filter(file => matches(file.name.split(" › ")[0]) || matches(file.name.split(" › ").at(-1)));
  if (!selected.length && !files.length && /zip\b|压缩包/i.test(question)) {
    const newest = archives.slice().sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    if (newest) selected = archives.filter(doc => doc.archiveName === newest.archiveName);
  }
  if (!selected.length && !files.length) return all;
  return { documents: selected, attachments: files, named: selected };
}

module.exports = { isZip, zipBudget, readCourseZip, readChatZip, tooMany, sizeError, requestedStudySources };
