"use strict";

function createStudySources(db) {
  // Scope files to the entire conversation, including uploads older than the
  // 80 messages sent to the model. Both projections use the same message read.
  async function studyHistory(userId, courseId, conversationId, referencedFiles, attachments) {
    if (referencedFiles.length) {
      const history = await db.listMessages(userId, courseId, 80, conversationId);
      return { history, groups: [{ attachments: [...referencedFiles, ...attachments] }] };
    }
    const messages = await db.listMessages(userId, courseId, Infinity, conversationId);
    const ids = new Set(messages.map(message => message.id));
    const groups = await db.readChatAttachmentGroups(userId, courseId, ids, { pageOnly: false });
    return { history: messages.slice(-80), groups };
  }

  async function documentsFor(userId, courseId, sourceId) {
    if (!sourceId) return db.listDocuments(userId, courseId);
    if (!sourceId.startsWith("doc:")) return [];
    const doc = await db.getDocument(userId, courseId, sourceId.slice(4));
    return doc ? [doc] : [];
  }

  async function studySources({ userId, courseId, conversationId }, sourceId) {
    const attachment = sourceId && /^attachment:(CHAT#[^#]+#[^#:]+):(?:0|[1-9]\d*)$/.exec(sourceId);
    const [documents, groups] = await Promise.all([
      documentsFor(userId, courseId, sourceId),
      !sourceId || attachment ? db.listChatAttachmentSources(userId, courseId, conversationId, attachment?.[1]) : []
    ]);
    return [...documents.filter((doc) => doc.type !== "Schedule" && !doc.blankNote).map((doc) => ({ id: `doc:${doc.id}`, name: doc.title, text: doc.text || "", sourcePages: doc.sourcePages || [],
      kind: doc.hasSourcePdf ? "pdf" : "text", figureCount: doc.figureCount, omittedFigures: doc.omittedFigures,
      ...(doc.hasSourcePdf || doc.figureCount ? { materialId: `DOCFILE#${doc.id}#${doc.hasSourcePdf ? "PDF" : "FIGURES"}` } : {}) })),
      ...groups.flatMap(group => group.attachments.flatMap(({ dataUrl, ...item }, index) => {
        const id = `attachment:${group.id}:${index}`;
        return sourceId && id !== sourceId ? [] : [{ ...item, id, materialId: group.id, attachmentIndex: index }];
      }))];
  }
  async function studyVisual(job, source) {
    if (!source.materialId) return null;
    const value = await db.readMaterial(job.userId, job.courseId, source.materialId);
    return Array.isArray(value) ? value[source.attachmentIndex] : value;
  }

  return { studySources, studyVisual, studyHistory };
}

module.exports = { createStudySources };
