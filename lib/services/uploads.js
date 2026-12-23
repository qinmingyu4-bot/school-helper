"use strict";

const { extractPdfLocations } = require("../study-citations");
const { officeFigures } = require("../study-figures");
const { pptxSourceParts } = require("../study-office-locations");

module.exports = function createUploads({
  AdmZip, maxJsonBytes, maxOfficeBytes, maxPdfBytes, pdfParse
}) {
  function compactDocumentText(text) {
    return String(text || "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  function decodeBase64Data(data) {
    const raw = String(data || "");
    const clean = raw.includes(",") ? raw.split(",").pop() : raw;
    return Buffer.from(clean, "base64");
  }

  function normalizeUploadBody(body = {}) {
    return {
      ...body,
      fileName: body.fileName || body.name || body.title || "",
      fileType: body.fileType || body.mime || body.type || "",
      fileSize: body.fileSize || body.size || 0,
      fileData: body.fileData || body.dataUrl || "",
      fileText: body.fileText || body.text || ""
    };
  }

  function decodeXmlEntities(text = "") {
    return String(text)
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  }

  function xmlToReadableText(xml = "", compact = compactDocumentText) {
    return compact(
      decodeXmlEntities(
        String(xml)
          .replace(/<\/(w:p|a:p|row|si)>/gi, "\n")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
      )
    );
  }

  function fileExtension(name = "") {
    const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : "";
  }

  function officeKind(fileName = "", mime = "") {
    const ext = fileExtension(fileName);
    const type = String(mime || "").toLowerCase();
    if (ext === "docx" || type.includes("wordprocessingml")) return "docx";
    if (ext === "pptx" || type.includes("presentationml")) return "pptx";
    if (ext === "xlsx" || type.includes("spreadsheetml")) return "xlsx";
    if (ext === "ppt" || type.includes("ms-powerpoint")) return "ppt";
    if (ext === "doc" || type.includes("msword")) return "doc";
    if (ext === "xls" || type.includes("ms-excel")) return "xls";
    return "";
  }

  function uploadedDocumentType(body = {}) {
    body = normalizeUploadBody(body);
    const name = String(body.fileName || body.title || "").toLowerCase();
    const mime = String(body.fileType || "").toLowerCase();
    const ext = fileExtension(name);
    if (ext === "pdf" || mime.includes("pdf")) return "PDF";
    if (["doc", "docx"].includes(ext) || mime.includes("word")) return "Word";
    if (["ppt", "pptx"].includes(ext) || mime.includes("presentation")) return "PPT";
    if (["xls", "xlsx", "csv"].includes(ext) || mime.includes("spreadsheet") || mime.includes("csv")) return "Sheet";
    if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) return "Image";
    if (isPlainTextFile(name, mime)) return "Text";
    return String(body.type || "File").slice(0, 60);
  }

  function isPlainTextFile(fileName = "", mime = "") {
    const ext = fileExtension(fileName);
    const type = String(mime || "").toLowerCase();
    return type.startsWith("text/") || ["txt", "md", "csv", "json", "html", "css", "js"].includes(ext);
  }

  function extractTextFromPlainFile(buffer, compact = compactDocumentText) {
    if (!buffer?.length) return "";
    return compact(buffer.toString("utf8").replace(/\0/g, " "));
  }

  function readZipEntryText(zip, entryName) {
    const entry = zip.getEntry(entryName);
    return entry ? zip.readAsText(entry) : "";
  }

  function sortedZipEntries(zip, predicate) {
    return zip
      .getEntries()
      .filter((entry) => !entry.isDirectory && predicate(entry.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }));
  }

  function extractLegacyOfficeBinaryText(buffer, label = "Office file", maxBinaryBytes = maxOfficeBytes) {
    if (!buffer.length) throw new Error("Uploaded file is empty.");
    if (buffer.length > maxBinaryBytes) throw new Error(`Office file is too large. Maximum: ${maxBinaryBytes / 1024 / 1024} MB.`);

    const ascii = buffer.toString("latin1").match(/[A-Za-z0-9\u00c0-\u024f][A-Za-z0-9\u00c0-\u024f\s.,;:!?'"()[\]@#%&+\-/$]{5,}/g) || [];
    const asciiText = ascii.join(" ");
    const utf16 = asciiText.length > 40
      ? []
      : buffer.toString("utf16le").match(/[A-Za-z0-9\u00c0-\u024f\u4e00-\u9fff][A-Za-z0-9\u00c0-\u024f\u4e00-\u9fff\s.,;:!?'"()[\]@#%&+\-/$]{5,}/g) || [];
    const seen = new Set();
    const chunks = [];

    for (const raw of [...ascii, ...utf16]) {
      const text = compactDocumentText(raw)
        .replace(/\s+/g, " ")
        .replace(/[^\x09\x0a\x0d\x20-\x7e\u00c0-\u024f\u4e00-\u9fff]/g, "")
        .trim();
      if (text.length < 8 || text.length > 800) continue;
      const lower = text.toLowerCase();
      if (seen.has(lower)) continue;
      if (/^(ppt|powerpoint|microsoft|office|theme|slide layout|ole|xml|rels?)$/i.test(text)) continue;
      seen.add(lower);
      chunks.push(text);
    }

    const result = compactDocumentText(chunks.join("\n"));
    if (!result) {
      throw new Error(`${label} could not be read. PPTX, DOCX, and XLSX files are supported best; old binary Office files may need to be saved as PPTX/DOCX/XLSX.`);
    }
    return result;
  }

  function extractOfficeText(buffer, kind, compact = compactDocumentText, maxBytes = maxOfficeBytes, collectedFigures) {
    if (!buffer.length) throw new Error("Uploaded file is empty.");
    if (buffer.length > maxBytes) throw new Error(`Office file is too large. Maximum: ${maxBytes / 1024 / 1024} MB.`);
    if (kind === "ppt" || kind === "doc" || kind === "xls") {
      return extractLegacyOfficeBinaryText(buffer, kind.toUpperCase(), maxBytes);
    }
    if (!AdmZip) throw new Error("Office text extraction is unavailable on this server.");
    const zip = new AdmZip(buffer);
    if (collectedFigures) {
      try { Object.assign(collectedFigures, officeFigures(zip, kind)); }
      catch { collectedFigures.omittedFigures = 1; } // Give the student the readable text even if drawing metadata is damaged.
    }
    if (kind === "docx") {
      const parts = [
        readZipEntryText(zip, "word/document.xml"),
        ...sortedZipEntries(zip, (name) => /^word\/(header|footer|footnotes|endnotes|comments).*\.xml$/i.test(name)).map((entry) => zip.readAsText(entry))
      ];
      return compact(parts.map((part) => xmlToReadableText(part, compact)).filter(Boolean).join("\n"));
    }
    if (kind === "pptx") {
      const parts = pptxSourceParts(zip).map((part) => {
        const text = xmlToReadableText(zip.readAsText(part.name), compact);
        return text ? `${part.label}: ${text}` : "";
      });
      return compact(parts.filter(Boolean).join("\n"));
    }
    if (kind === "xlsx") {
      if (compact !== compactDocumentText) {
        const sharedXml = readZipEntryText(zip, "xl/sharedStrings.xml");
        const strings = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => xmlToReadableText(match[1], compact));
        return compact(sortedZipEntries(zip, (name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)).map((entry) => {
          const rows = [...zip.readAsText(entry).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => [...row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map((cell) => {
            const value = cell[2].match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] || "";
            const label = cell[1].match(/\br="([^"]+)"/)?.[1] || "";
            return `${label}: ${/\bt="s"/.test(cell[1]) ? strings[Number(value)] || "" : xmlToReadableText(cell[2], compact)}`;
          }).join(" | "));
          return rows.length ? `${entry.entryName}\n${rows.join("\n")}` : "";
        }).join("\n"));
      }
      const shared = xmlToReadableText(readZipEntryText(zip, "xl/sharedStrings.xml"));
      const sheets = sortedZipEntries(zip, (name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
        .map((entry, index) => `Sheet ${index + 1}: ${xmlToReadableText(zip.readAsText(entry))}`);
      return compactDocumentText([shared, ...sheets].filter(Boolean).join("\n"));
    }
    return "";
  }

  async function extractUploadedText(body = {}, compact = compactDocumentText, maxBytes) {
    body = normalizeUploadBody(body);
    const fileName = String(body.fileName || body.title || "Uploaded file").slice(0, 180);
    const fileType = String(body.fileType || "").toLowerCase();
    const lowerName = fileName.toLowerCase();
    const isPdf = fileType.includes("pdf") || lowerName.endsWith(".pdf");

    if (isPdf) {
      if (!pdfParse) throw new Error("PDF upload support is still installing. Please try again in a minute.");
      const buffer = decodeBase64Data(body.fileData);
      if (!buffer.length) throw new Error("PDF file is empty.");
      if (buffer.length > (maxBytes ?? maxPdfBytes)) throw new Error(`PDF is too large. Maximum: ${(maxBytes ?? maxPdfBytes) / 1024 / 1024} MB.`);
      // The bundled PDF engine can read outside a pooled Buffer's byteOffset.
      // Give it an independent, zero-offset byte array for uploaded PDFs.
      const parsed = await pdfParse(Uint8Array.from(buffer));
      return compact(parsed.text || "");
    }

    if (body.fileData) {
      const buffer = decodeBase64Data(body.fileData);
      const kind = officeKind(fileName, fileType);
      if (kind) return extractOfficeText(buffer, kind, compact, maxBytes);
      if (isPlainTextFile(fileName, fileType)) return extractTextFromPlainFile(buffer, compact);
    }

    return compact(body.text || body.fileText || "");
  }

  function hasUploadedFile(body = {}) {
    body = normalizeUploadBody(body);
    return Boolean(String(body.fileName || "").trim() || String(body.fileData || "").trim());
  }

  function uploadedFilePlaceholder(body = {}, reason = "") {
    body = normalizeUploadBody(body);
    const fileName = cleanAttachmentName(body.fileName || body.title || "Uploaded file");
    const fileType = String(body.fileType || body.type || "unknown file type").trim() || "unknown file type";
    const note = reason ? `\nText extraction note: ${String(reason).slice(0, 220)}` : "";
    return compactDocumentText(
      `Uploaded file: ${fileName}\nFile type: ${fileType}${note}\n\nNo readable document text was extracted yet. The file is saved as a course material entry, and the student can paste text from it later if needed.`
    );
  }

  function cleanAttachmentName(name) {
    return String(name || "Uploaded attachment").replace(/[\x00-\x1f\x7f/\\]/g, "").trim().slice(0, 180) || "Uploaded attachment";
  }

  function attachmentMime(body = {}) {
    return String(body.mime || body.fileType || body.type || "").trim().toLowerCase().slice(0, 120);
  }

  function attachmentBuffer(dataUrl = "") {
    const raw = String(dataUrl || "");
    if (!raw) return Buffer.alloc(0);
    return decodeBase64Data(raw);
  }

  async function readStudyPdf(buffer, name, maxBytes = maxPdfBytes) {
    if (!buffer.length) throw new Error("PDF file is empty.");
    if (buffer.length > maxBytes) throw new Error(`PDF is too large. Maximum: ${maxBytes / 1024 / 1024} MB.`);
    if (buffer.toString("ascii", 0, 5) !== "%PDF-") throw new Error("Invalid PDF file signature.");
    let parsed;
    try { if (pdfParse) parsed = await extractPdfLocations(pdfParse, Uint8Array.from(buffer), compactDocumentText); } catch { /* Native PDF input can still read scanned/complex pages. */ }
    return { name, mime: "application/pdf", size: buffer.length, kind: "pdf", dataUrl: `data:application/pdf;base64,${buffer.toString("base64")}`,
      ...(parsed?.pages ? { pages: parsed.pages } : {}),
      ...(parsed?.sourcePages?.length ? { sourcePages: parsed.sourcePages } : {}),
      text: compactDocumentText(parsed?.text || (Math.ceil(buffer.length / 3) * 4 > 32 * 1024 * 1024
        ? "No readable text was extracted. This PDF exceeds the AI page-visual budget. Ask the student to split it into smaller PDFs or provide OCR text; do not invent unreadable content."
        : "No readable text was extracted. Inspect the original PDF page visuals supplied with this request; do not invent unreadable content.")) };
  }

  async function normalizeChatAttachments(input = []) {
    if (!Array.isArray(input)) return [];
    const normalized = [];
    for (const raw of input.slice(0, 8)) {
      const name = cleanAttachmentName(raw.name || raw.fileName || raw.title);
      const mime = attachmentMime(raw);
      const size = Math.max(0, Math.min(Number(raw.size || 0), maxJsonBytes));
      const dataUrl = String(raw.dataUrl || raw.fileData || "").trim();
      const text = String(raw.text || raw.fileText || "").trim();
      const lowerName = name.toLowerCase();
      const office = officeKind(name, mime);
      const kind =
        String(raw.kind || "").toLowerCase() ||
        (mime.startsWith("image/")
          ? "image"
          : mime.includes("pdf") || lowerName.endsWith(".pdf")
            ? "pdf"
            : mime.startsWith("text/") || text
              ? "text"
              : "file");

      if (kind === "image" && dataUrl.startsWith("data:image/")) {
        if (dataUrl.length > maxJsonBytes) {
          normalized.push({ name, mime, size, kind: "file", text: "Image was too large to send to AI vision." });
        } else {
          normalized.push({ name, mime, size, kind: "image", dataUrl });
        }
        continue;
      }

      if ((kind === "pdf" || mime.includes("pdf") || lowerName.endsWith(".pdf")) && dataUrl) {
        try {
          const buffer = attachmentBuffer(dataUrl);
          normalized.push(await readStudyPdf(buffer, name));
        } catch (error) {
          normalized.push({ name, mime: mime || "application/pdf", size, kind: "file", text: `PDF could not be read: ${error.message}` });
        }
        continue;
      }

      if (office && dataUrl) {
        try {
          const buffer = attachmentBuffer(dataUrl);
          const media = {};
          const extracted = extractOfficeText(buffer, office, compactDocumentText, maxOfficeBytes, media);
          normalized.push({
            name,
            mime: mime || `application/${office}`,
            size: buffer.length || size,
            kind: office,
            ...media,
            text: compactDocumentText(extracted)
          });
        } catch (error) {
          normalized.push({ name, mime: mime || `application/${office}`, size, kind: "file", text: `Office file could not be read: ${error.message}` });
        }
        continue;
      }

      if (!text && dataUrl && isPlainTextFile(name, mime)) {
        try {
          const buffer = attachmentBuffer(dataUrl);
          normalized.push({ name, mime: mime || "text/plain", size: buffer.length || size, kind: "text", text: extractTextFromPlainFile(buffer) });
        } catch (error) {
          normalized.push({ name, mime: mime || "text/plain", size, kind: "file", text: `Text file could not be read: ${error.message}` });
        }
        continue;
      }

      if (text) {
        normalized.push({ name, mime: mime || "text/plain", size, kind: "text", text: compactDocumentText(text) });
        continue;
      }

      normalized.push({ name, mime: mime || "application/octet-stream", size, kind: "file", text: "The file was attached, but StudyBridge could not extract readable text from this format yet." });
    }
    return normalized;
  }

  return {
    normalizeUploadBody, decodeBase64Data, readStudyPdf, cleanAttachmentName, extractUploadedText,
    uploadedDocumentType, officeKind, hasUploadedFile, extractOfficeText, compactDocumentText,
    uploadedFilePlaceholder, normalizeChatAttachments
  };
};
