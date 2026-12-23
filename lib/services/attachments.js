"use strict";

const chatFileLibrary = require("../chat-file-library");
const courseConversations = require("../../public/course-conversations");

module.exports = function createAttachments({ db }) {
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
      ...(item.kind === "image" && /^data:image\/(png|jpeg|webp|gif|avif|bmp);base64,/i.test(item.dataUrl || "")
        ? { url: `/api/courses/${encodeURIComponent(courseId)}/attachments/${encodeURIComponent(reference)}?index=${index}` } : {})
    }));
  }

  async function chatMessagesForDisplay(userId, courseId, conversationId = courseConversations.DEFAULT_ID, limit = 80) {
    const messages = await db.listMessages(userId, courseId, limit, conversationId);
    const missing = messages.filter((item) => item.role === "user" && !item.attachments && String(item.content).includes("\n\nAttachments:\n"));
    if (!missing.length) return messages;
    // Older retained uploads already encode their originating message ID.
    const groups = await db.listChatAttachmentGroups(userId, courseId);
    return messages.map((item) => {
      if (!missing.includes(item)) return item;
      const group = groups.find((entry) => entry.id.endsWith(`#${item.id}`));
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

  return { buildUserPromptContent, chatAttachmentLabel, chatAttachmentMetadata, chatMessagesForDisplay };
};
