"use strict";

const { imageSize } = require("image-size");
const { pptxSourceParts, relationships, xml } = require("./study-office-locations");

const mimeTypes = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const maxFigureBytes = 12 * 1024 * 1024;

function imageData(buffer) {
  try {
    const { width, height, type } = imageSize(buffer);
    if (mimeTypes[type] && width && height && width * height <= 80000000) {
      return `data:${mimeTypes[type]};base64,${buffer.toString("base64")}`;
    }
  } catch { /* Keep readable text if a drawing uses an unsupported image. */ }
  return null;
}

function figureParts(zip, kind) {
  if (kind === "pptx") return pptxSourceParts(zip).filter(part => part.name.startsWith("ppt/slides/"));
  if (kind === "docx") return [{ name: "word/document.xml", label: "Document body" }];
  const workbook = "xl/workbook.xml";
  const sheets = new Map(relationships(zip, workbook).filter(rel => /\/worksheet$/.test(rel.type)).map(rel => [rel.id, rel.target]));
  const doc = xml(zip, workbook);
  return Array.from(doc?.getElementsByTagNameNS("*", "sheet") || []).flatMap(sheet => {
    const id = Array.from(sheet.attributes).find(attr => attr.localName === "id")?.value;
    const sheetFile = sheets.get(id);
    if (!sheetFile) return [];
    return relationships(zip, sheetFile).filter(rel => /\/drawing$/.test(rel.type))
      .map(rel => ({ name: rel.target, label: `Worksheet ${sheet.getAttribute("name")}` }));
  });
}

function officeFigures(zip, kind) {
  if (!zip.getEntries().some(entry => /^(word|ppt|xl)\/media\//i.test(entry.entryName))) return {};
  const figures = [];
  let bytes = 0, omitted = 0;
  for (const part of figureParts(zip, kind)) {
    const links = new Map(relationships(zip, part.name).filter(rel => /\/image$/.test(rel.type)).map(rel => [rel.id, rel.target]));
    if (!links.size) continue;
    const doc = xml(zip, part.name);
    const seen = new Set();
    for (const blip of Array.from(doc?.getElementsByTagNameNS("*", "blip") || [])) {
      const id = Array.from(blip.attributes).find(attr => attr.localName === "embed")?.value;
      const target = links.get(id);
      if (!target || seen.has(target)) continue;
      seen.add(target);
      const entry = zip.getEntry(target);
      if (!entry || figures.length >= 32 || bytes + entry.header.size > maxFigureBytes) { omitted++; continue; }
      bytes += entry.header.size;
      let dataUrl;
      try { dataUrl = imageData(entry.getData()); } catch { /* Skip damaged media. */ }
      if (!dataUrl) { omitted++; continue; }
      figures.push({ label: `${part.label}, image ${seen.size}`, dataUrl });
    }
  }
  return { ...(figures.length ? { figures, figureCount: figures.length } : {}), ...(omitted ? { omittedFigures: omitted } : {}) };
}

function figureInputs(source) {
  return (source.figures || []).map(({ label, dataUrl }) => ({
    kind: "image", name: `${source.name} — ${label}`, sourceName: source.sourceName || source.name, documentId: source.documentId, dataUrl
  }));
}

function hasStudyVisual(source) {
  return source?.kind === "image" || source?.kind === "pdf" || Boolean(source?.figureCount);
}

module.exports = { officeFigures, figureInputs, hasStudyVisual, imageData };
