"use strict";

const { now } = require("./records");

function documentSummary(doc) {
  const { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt } = doc;
  return { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt, ...(blankNote && doc.paperTemplate ? {paperTemplate:doc.paperTemplate} : {}), ...(blankNote && doc.blankOrientation ? {blankOrientation:doc.blankOrientation} : {}), ...(doc.originalFileName ? {originalFileName:doc.originalFileName, originalIsPdf:doc.originalIsPdf} : {}) };
}

module.exports = {
  async listDocuments(userId, courseId, { summary = false } = {}) {
    const documents = this.dynamo
      ? await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#DOC#`)
      : await this.local.read((db) => Object.values(db.documents)
        .filter((doc) => doc.userId === userId && doc.courseId === courseId)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    if (summary) return documents.map(documentSummary);
    if (!this.dynamo) return documents;
    return Promise.all(documents.map(async (doc) => doc.materialStored
      ? { ...doc, text: (await this.readMaterial(userId, courseId, `DOC#${doc.id}`)).text }
      : doc));
  },

  async getDocumentHeader(userId,courseId,id) {
    const doc=this.dynamo ? await this.dynamo.get(`USER#${userId}`,`COURSE#${courseId}#DOC#${id}`,{consistent:true})
      : await this.local.read(state=>state.documents[id]);
    return doc?.userId===userId && doc.courseId===courseId ? doc : null;
  },

  async readDocumentContent(userId, courseId, id) {
    const doc = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${id}`, { consistent: true })
      : await this.local.read((db) => db.documents[id]);
    if (!doc || doc.userId !== userId || doc.courseId !== courseId) return null;
    const text = this.dynamo && doc.materialStored
      ? (await this.readMaterial(userId, courseId, `DOC#${id}`)).text
      : doc.text;
    return { ...documentSummary(doc), text };
  },

  async createDocument(document, {courseGuard} = {}) {
    const record = { ...document, kind: "document", createdAt: now(), updatedAt: now() };
    if (this.dynamo) {
      const stored = await this.documentRecord(record);
      if (courseGuard) {
        const pk = `USER#${record.userId}`;
        await this.dynamo.transactPut([
          { pk, sk: `COURSE#${record.courseId}`, type: "course", expectedData: courseGuard, checkOnly: true },
          { pk, sk: `COURSE#${record.courseId}#DOC#${record.id}`, type: "document", data: stored, createOnly: true }
        ]);
        return record;
      }
      await this.dynamo.put(
        `USER#${record.userId}`,
        `COURSE#${record.courseId}#DOC#${record.id}`,
        "document",
        stored
      );
      return record;
    }
    return this.local.write((db) => {
      if (courseGuard && db.courses[record.courseId]?.userId !== record.userId) throw new Error("Course removed.");
      if (courseGuard && db.documents[record.id]) throw Object.assign(new Error("Document already exists."), {code:"DocumentExists"});
      db.documents[record.id] = record;
      return record;
    });
  },

  async updateDocument(userId, courseId, documentId, patch, expectedUpdatedAt) {
    const conflict = () => Object.assign(new Error("资料已在另一处更新，请刷新后重试。"), { statusCode: 409 });
    const apply = existing => {
      if (!existing || existing.userId !== userId || existing.courseId !== courseId) return null;
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw conflict();
      const timestamp = Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1);
      return { ...existing, ...patch, id: documentId, userId, courseId, kind: "document", updatedAt: new Date(timestamp).toISOString() };
    };
    if (!this.dynamo) return this.local.write(state => {
      const updated = apply(state.documents[documentId]);
      if (updated) state.documents[documentId] = updated;
      return updated;
    }, { skipSave: result => !result });

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#DOC#${documentId}`;
    const existing = await this.dynamo.get(pk, sk, { consistent: true });
    const updated = apply(existing);
    if (!updated) return null;
    const preserveBody = existing.materialStored && patch.text === undefined;
    const materialStored = preserveBody || Buffer.byteLength(updated.text || "", "utf8") >= 60000;
    const data = { ...updated, materialStored, text: materialStored ? "" : updated.text };
    const documentWrite = { pk, sk, type: "document", data, expectedData: existing };
    try {
      if (preserveBody) updated.text = (await this.readMaterial(userId, courseId, `DOC#${documentId}`)).text;
      if (materialStored && !preserveBody) {
        await this.writeMaterial(userId, courseId, `DOC#${documentId}`, { text: updated.text }, { documentWrite });
      } else await this.dynamo.transactPut([documentWrite]);
      return updated;
    } catch (error) {
      if (error.code !== "TransactionCanceledException") throw error;
      if (!await this.dynamo.get(pk, sk, { consistent: true })) return null;
      if (error.cancellationReasons?.some(reason => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code))) throw conflict();
      throw error;
    }
  },

  async deleteDocument(userId, courseId, documentId) {
    // Remove the document first so an overlapping edit cannot publish a new body during cleanup.
    if (this.dynamo) {
      await this.dynamo.delete(`USER#${userId}`, `COURSE#${courseId}#DOC#${documentId}`);
      const notes = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#NOTES#${documentId}#`);
      await Promise.all(notes.map(note => this.dynamo.delete(`USER#${userId}`, note.sk)));
    } else await this.local.write(state => {
      if (state.documents[documentId]?.userId === userId && state.documents[documentId]?.courseId === courseId) delete state.documents[documentId];
      for (const [key, note] of Object.entries(state.courseNotes || {})) if (note.userId === userId && note.courseId === courseId && note.documentId === documentId) delete state.courseNotes[key];
    });
    await this.deleteMaterials(userId, courseId, `DOC#${documentId}#`);
    await this.deleteMaterials(userId, courseId, `DOCFILE#${documentId}#`);
  },

  async documentRecord(record) {
    if (Buffer.byteLength(record.text || "", "utf8") < 60000) return { ...record, materialStored: false };
    await this.writeMaterial(record.userId, record.courseId, `DOC#${record.id}`, { text: record.text });
    return { ...record, text: "", materialStored: true };
  }
};
