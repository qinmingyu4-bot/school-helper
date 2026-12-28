"use strict";

const materialCommit = require("../material-commit");
const scheduleBatch = require("../schedule-batch");
const courseReads = require("../course-reads");
const noteRemoval = require("../note-removal");
const { now } = require("./records");

function documentSummary(doc) {
  const { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt } = doc;
  return { id, courseId, title, type, blankNote, hasSourcePdf, sourcePageCount, createdAt, updatedAt, ...(blankNote && doc.paperTemplate ? {paperTemplate:doc.paperTemplate} : {}), ...(blankNote && doc.blankOrientation ? {blankOrientation:doc.blankOrientation} : {}), ...(doc.originalFileName ? {originalFileName:doc.originalFileName, originalIsPdf:doc.originalIsPdf} : {}) };
}

module.exports = {
  async listDocuments(userId, courseId, { summary = false, scheduleOnly = false, headersOnly = false } = {}) {
    let documents = this.dynamo
      ? (await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#DOC#`, {
          keyMatch: row => row.data?.id && row.pk === `USER#${userId}` && row.sk === `COURSE#${courseId}#DOC#${row.data.id}`
        }))
        .filter(doc => doc?.userId === userId && doc.courseId === courseId)
      : await this.local.read((db) => Object.values(db.documents)
        .filter((doc) => doc && db.documents[doc.id] === doc && doc.userId === userId && doc.courseId === courseId)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    if (scheduleOnly) documents = documents.filter(scheduleBatch.isScheduleDocument);
    if (summary) return documents.map(documentSummary);
    if (!this.dynamo || headersOnly) return documents;
    return courseReads.mapReads(documents, doc => this.hydrateDocument(doc));
  },

  async getDocumentHeader(userId, courseId, id) {
    const doc = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${id}`, { consistent: true })
      : await this.local.read(state => state.documents[id]);
    return doc && doc.id === id && doc.userId === userId && doc.courseId === courseId ? doc : null;
  },

  async hydrateDocument(doc) {
    if (!this.dynamo || !doc?.materialStored) return doc;
    const body = await this.readMaterial(doc.userId, doc.courseId, `DOC#${doc.id}`);
    return { ...doc, text: body.text };
  },

  async getDocument(userId, courseId, id) {
    return this.hydrateDocument(await this.getDocumentHeader(userId, courseId, id));
  },

  async readDocumentContent(userId, courseId, id) {
    const doc = await this.getDocument(userId, courseId, id);
    return doc && { ...documentSummary(doc), text: doc.text };
  },

  async createDocument(document, options) {
    const [saved] = await this.createDocuments([document], options);
    return saved;
  },

  // Publish all records and private originals from a ZIP in one commit.
  async createDocuments(documents, { courseGuard, materials = [] } = {}) {
    const records = documents.map(document => ({ ...document, kind: "document", createdAt: now(), updatedAt: now() }));
    const { userId, courseId } = records[0];
    const markers = records.map(noteRemoval.marker).filter(Boolean);
    const removed = () => Object.assign(new Error("Course not found."), { statusCode: 404 });
    const duplicate = () => Object.assign(new Error("Document already exists."), { code: "DocumentExists", statusCode: 409 });
    if (courseGuard && (courseGuard.id !== courseId || courseGuard.userId !== userId)) throw removed();
    if (records.some(r => r.courseId !== courseId || r.userId !== userId)) throw removed();
    if (new Set(records.map(r => r.id)).size !== records.length) throw duplicate();
    const createLocal = state => {
      if (courseGuard && (state.courses[courseId]?.id !== courseId || state.courses[courseId].userId !== userId)) throw removed();
      if (markers.some(marker => state.removedNotes?.[marker.key])) throw noteRemoval.conflict();
      if (records.some(record => state.documents[record.id])) throw duplicate();
      for (const record of records) state.documents[record.id] = record;
      return records;
    };
    if (!this.dynamo) {
      if (materials.length) return materialCommit.saveLocal(this.local, userId, courseId, materials, createLocal);
      return this.local.write(createLocal, { batch: true, tables: ["documents", "courses", "removedNotes"] });
    }

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}`;
    const parts = [...materials], writes = [];
    if (courseGuard) writes.push({ pk, sk, type: "course", expectedData: courseGuard, checkOnly: true });
    for (const record of records) {
      const materialStored = Buffer.byteLength(record.text || "", "utf8") >= 60000;
      const data = materialStored ? { ...record, text: "", materialStored } : { ...record, materialStored };
      if (materialStored) parts.push({ id: `DOC#${record.id}`, value: { text: record.text } });
      writes.push({ pk, sk: `${sk}#DOC#${record.id}`, type: "document", data, createOnly: true });
    }
    for (const marker of markers) writes.push({ pk, sk: marker.sk, checkOnly: true, createOnly: true });
    if (records.some(scheduleBatch.isScheduleDocument)) writes.push(scheduleBatch.guardWrite(userId));
    if (parts.length + writes.length > 100) {
      throw Object.assign(new Error("ZIP 中的大文件或图片过多，请分批上传。"), { statusCode: 400 });
    }
    try {
      await materialCommit.saveCloud(this.dynamo, userId, courseId, parts, writes);
    } catch (error) {
      if (error.code === "TransactionCanceledException") {
        if (courseGuard && !await this.dynamo.get(pk, sk, { consistent: true })) throw removed();
        for (const marker of markers) if (await this.dynamo.get(pk, marker.sk, { consistent: true })) throw noteRemoval.conflict();
        error.statusCode = 409;
      }
      throw error;
    }
    return records;
  },

  async updateDocument(userId, courseId, documentId, patch, expectedUpdatedAt) {
    const conflict = () => Object.assign(new Error("资料已在另一处更新，请刷新后重试。"), { statusCode: 409 });
    const apply = existing => {
      if (existing?.id !== documentId || existing.userId !== userId || existing.courseId !== courseId) return null;
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw conflict();
      const timestamp = Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1);
      return { ...existing, ...patch, id: documentId, userId, courseId, kind: "document", updatedAt: new Date(timestamp).toISOString() };
    };
    if (!this.dynamo) return this.local.write(state => {
      const updated = apply(state.documents[documentId]);
      if (updated) state.documents[documentId] = updated;
      return updated;
    }, { batch: true, tables: ["documents"], skipSave: result => !result });

    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#DOC#${documentId}`;
    const existing = await this.dynamo.get(pk, sk, { consistent: true });
    const updated = apply(existing);
    if (!updated) return null;
    const preserveBody = existing.materialStored && patch.text === undefined;
    const materialStored = preserveBody || Buffer.byteLength(updated.text || "", "utf8") >= 60000;
    const data = { ...updated, materialStored, text: materialStored ? "" : updated.text };
    const writes = [{ pk, sk, type: "document", data, expectedData: existing }];
    if (scheduleBatch.isScheduleDocument(existing) || scheduleBatch.isScheduleDocument(data)) writes.push(scheduleBatch.guardWrite(userId));
    try {
      if (preserveBody) updated.text = (await this.readMaterial(userId, courseId, `DOC#${documentId}`)).text;
      if (materialStored && !preserveBody) {
        await this.writeMaterial(userId, courseId, `DOC#${documentId}`, { text: updated.text }, { documentWrites: writes });
      } else await this.dynamo.transactPut(writes);
      return updated;
    } catch (error) {
      if (error.code !== "TransactionCanceledException") throw error;
      if (!await this.dynamo.get(pk, sk, { consistent: true })) return null;
      if (error.cancellationReasons?.some(reason => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code))) throw conflict();
      throw error;
    }
  },
};
