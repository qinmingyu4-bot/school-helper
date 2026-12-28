"use strict";
const uploadLimits = require("../../shared/files").uploadLimits;
const chatZip = require("../chat-zip");
const chatFileLibrary = require("../chat-file-library");
const { extractPdfLocations } = require("../study-citations");
const courseConversations = require("../../shared/study").courseConversations;

function createAttachments({
  decodeBase64Data, maxPdfBytes, pdfParse, compactDocumentText, officeKind, extractTextFromPlainFile,
  extractOfficeText, cleanAttachmentName, maxJsonBytes, maxOfficeBytes, isPlainTextFile, db
}) {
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

  const zipReaders = {
    officeKind, readStudyPdf, text: extractTextFromPlainFile,
    officeText: (data, kind, media, zip, maxBytes) => extractOfficeText(data, kind, compactDocumentText, maxBytes, media, zip)
  };

  async function normalizeChatAttachments(input = []) {
    if (!Array.isArray(input)) return [];
    if (input.length > uploadLimits.chatFiles) {
      throw Object.assign(new Error(`每条消息最多上传 ${uploadLimits.chatFiles} 个附件，请分批发送。`), { statusCode: 400 });
    }
    const normalized = [];
    const budget = chatZip.zipBudget(input);
    for (const raw of input) {
      const name = cleanAttachmentName(raw.name || raw.fileName || raw.title);
      const mime = attachmentMime(raw);
      const size = Math.max(0, Math.min(Number(raw.size || 0), maxJsonBytes));
      const dataUrl = String(raw.dataUrl || raw.fileData || "").trim();
      const text = String(raw.text || raw.fileText || "").trim();
      if (chatZip.isZip(raw.name || raw.fileName || raw.title || name, mime)) {
        const files = await chatZip.readChatZip(attachmentBuffer(dataUrl), name, budget, uploadLimits.chatFiles - normalized.length, zipReaders);
        normalized.push(...files);
        continue;
      }
      if (normalized.length >= uploadLimits.chatFiles) throw Object.assign(new Error(chatZip.tooMany), { statusCode: 400 });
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

  function formatAttachmentContext(attachments = []) {
    if (!attachments.length) return "";
    return attachments
      .map((item, index) => {
        const lines = [`Attachment ${index + 1}: ${item.name}`, `type=${item.kind}`, `mime=${item.mime || "unknown"}`];
        if (item.kind === "image") {
          lines.push("The image is attached as vision input. Inspect it directly before answering.");
        } else if (item.kind === "pdf" && item.dataUrl) {
          lines.push(`The original PDF${item.pages ? ` (${item.pages} pages)` : ""} is attached as native file input. Inspect page visuals for all diagrams, table alignment and mathematical notation; extracted text may be scrambled.`);
        } else if (item.text) {
          lines.push(`Extracted/readable content:\n${item.text}`);
        } else {
          lines.push("No readable content was extracted.");
        }
        return lines.join("\n");
      })
      .join("\n\n");
  }

  function chatAttachmentLabel(attachments = []) {
    if (!attachments.length) return "";
    return "\n\nAttachments:\n" + attachments.map((item) => `- ${item.name} (${item.kind}${item.mime ? `, ${item.mime}` : ""})`).join("\n");
  }

  function chatAttachmentMetadata(courseId, reference, attachments) {
    return attachments.map((item, index) => ({
      name: item.name, kind: item.kind, mime: item.mime, size: item.size, excerpt: chatFileLibrary.excerpt(item),
      ...(item.zipSkipped ? { zipSkipped: item.zipSkipped } : {}),
      ...(item.kind === "image" && /^data:image\/(png|jpeg|webp|gif|avif|bmp);base64,/i.test(item.dataUrl || "")
        ? { url: `/api/courses/${encodeURIComponent(courseId)}/attachments/${encodeURIComponent(reference)}?index=${index}` } : {})
    }));
  }

  async function chatMessagesForDisplay(userId, courseId, conversationId = courseConversations.DEFAULT_ID, limit = 80) {
    const messages = await db.listMessages(userId, courseId, limit, conversationId);
    return displayAttachments(userId, courseId, messages);
  }

  async function displayAttachments(userId, courseId, messages) {
    const missing = messages.filter((item) => item.role === "user" && !item.attachments && String(item.content).includes("\n\nAttachments:\n"));
    if (!missing.length) return messages;
    // Older retained uploads already encode their originating message ID.
    const ids = new Set(missing.map(row => row.id));
    const groups = await db.readChatAttachmentGroups(userId, courseId, ids);
    const byMessage = new Map();
    for (const group of groups) {
      const id = group.id.split("#").at(-1);
      if (!byMessage.has(id)) byMessage.set(id, group);
    }
    return messages.map((item) => {
      if (!ids.has(item.id)) return item;
      const group = byMessage.get(item.id);
      if (!group) return item;
      const label = chatAttachmentLabel(group.attachments);
      return { ...item, displayText: item.content.endsWith(label) ? item.content.slice(0, -label.length) : item.content,
        attachments: chatAttachmentMetadata(courseId, group.id, group.attachments) };
    });
  }

  function buildUserPromptContent(text, attachments = []) {
    const context = formatAttachmentContext(attachments);
    const promptText = context ? `${text}\n\nAttached files:\n${context}` : text;
    const visualParts = attachments
      .filter((item) => item.kind === "image" && item.dataUrl)
      .flatMap((item) => [...(item.sourceName ? [{ type: "text", text: `Image source: ${item.name}` }] : []),
        { type: "image_url", image_url: { url: item.dataUrl, detail: "high" } }]);
    visualParts.push(...attachments.filter((item) => item.kind === "pdf" && item.dataUrl).map((item) => ({ type: "file", file: { filename: /\.pdf$/i.test(item.name) ? item.name : item.name + ".pdf", file_data: item.dataUrl } })));
    if (!visualParts.length) return promptText;
    return [{ type: "text", text: promptText }, ...visualParts];
  }

  return {
    buildUserPromptContent, chatAttachmentLabel, chatAttachmentMetadata, chatMessagesForDisplay,
    readStudyPdf, zipReaders, normalizeChatAttachments, displayAttachments
  };
}

module.exports = { createAttachments };
