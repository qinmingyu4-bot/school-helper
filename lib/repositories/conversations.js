"use strict";

const { randomUUID } = require("crypto");
const cleanup = require("../file-cleanup");
const chatWrite = require("../chat-write-store");
const conversations = require("../../shared/study").courseConversations;
const { now } = require("./records");

module.exports = {
  async listMessages(userId, courseId, limit = 80, conversationId = null) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#MSG#`);
      return rows.filter(message => message?.userId === userId && message.courseId === courseId &&
        (conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId)).slice(-limit);
    }
    return this.local.read((db) =>
      Object.values(db.messages)
        .filter((message) => message.userId === userId && message.courseId === courseId)
        .filter((message) => conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit)
    );
  },

  async getConversation(userId, courseId, id) {
    const record = this.dynamo ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#CONV#${id}`, { consistent: true })
      : await this.local.read((state) => state.conversations?.[conversations.key(userId, courseId, id)] || null);
    if (record) return !record.deletedAt && record.userId === userId && record.courseId === courseId && record.id === id ? record : null;
    if (id !== conversations.DEFAULT_ID) return null;
    return { id, userId, courseId, kind: "conversation", title: "默认对话", createdAt: "1970-01-01T00:00:00.000Z", updatedAt: "1970-01-01T00:00:00.000Z" };
  },

  async listConversations(userId, courseId) {
    const belongs = item => item?.userId === userId && item.courseId === courseId;
    const rows = this.dynamo ? (await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#CONV#`)).filter(belongs)
      : await this.local.read(state => Object.entries(state.conversations || {})
        .filter(([key, item]) => belongs(item) && key === conversations.key(userId, courseId, item.id))
        .map(([, item]) => item));
    if (!rows.some(item => item.id === conversations.DEFAULT_ID)) {
      const fallback = await this.getConversation(userId, courseId, conversations.DEFAULT_ID);
      if (fallback) rows.push(fallback);
    }
    return rows.filter((item) => !item.deletedAt).sort((a, b) => a.id === conversations.DEFAULT_ID ? -1 : b.id === conversations.DEFAULT_ID ? 1 : b.updatedAt.localeCompare(a.updatedAt));
  },

  async createConversation(userId, courseId, title = "新对话", { courseGuard } = {}) {
    const record = { id: `chat_${randomUUID()}`, userId, courseId, kind: "conversation", title: conversations.title(title), titleEdited: title !== "新对话", createdAt: now(), updatedAt: now() };
    if (this.dynamo) {
      const checks = await chatWrite.courseChecks(this.dynamo, courseGuard, userId, courseId);
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${record.id}`;
      if (!checks.length) return this.dynamo.put(pk, sk, "conversation", record);
      await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, createOnly: true }, ...checks]);
      return record;
    }
    return this.local.write((state) => {
      if (chatWrite.courseRequired(courseGuard, userId, courseId)) chatWrite.checkCourse(state.courses[courseId], userId, courseId);
      (state.conversations ||= {})[conversations.key(userId, courseId, record.id)] = record;
      return record;
    }, { batch: true, tables: ["courses", "conversations"] });
  },

  async renameConversation(userId, courseId, id, title, { courseGuard } = {}) {
    title = conversations.title(title);
    if (!this.dynamo) return this.local.write((state) => {
      if (chatWrite.courseRequired(courseGuard, userId, courseId)) chatWrite.checkCourse(state.courses[courseId], userId, courseId);
      const key = conversations.key(userId, courseId, id);
      const previous = state.conversations?.[key] || (id === conversations.DEFAULT_ID ? { id, userId, courseId, kind: "conversation", createdAt: now() } : null);
      if (!previous || previous.deletedAt) return null;
      state.conversations ||= {};
      return state.conversations[key] = { ...previous, title, titleEdited: true, updatedAt: now() };
    }, { batch: true, tables: ["courses", "conversations"], skipSave: result => !result });
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
      const checks = await chatWrite.courseChecks(this.dynamo, courseGuard, userId, courseId);
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (previous?.deletedAt || !previous && id !== conversations.DEFAULT_ID) return null;
      const record = { ...(previous || await this.getConversation(userId, courseId, id)), title, titleEdited: true, updatedAt: now() };
      try { await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, ...(previous ? { expectedData: previous } : { createOnly: true }) }, ...checks]); return record; }
      catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
  },

  async deleteConversation(userId, courseId, id) {
    const key = conversations.key(userId, courseId, id);
    const matches = (message) => message.userId === userId && message.courseId === courseId && (message.conversationId || conversations.DEFAULT_ID) === id;
    if (!this.dynamo) {
      let token;
      const deleted = await this.local.write((state) => {
        const original = state.conversations?.[key];
        if (original && (original.id !== id || original.userId !== userId || original.courseId !== courseId)) return false;
        if (!original && id !== conversations.DEFAULT_ID) return false;
        // Never use an embedded ID to delete a different record or its files.
        const ids = new Set(), jobs = new Set();
        for (const [key, message] of Object.entries(state.messages)) {
          if (!matches(message)) continue;
          if (!key || key !== message.id) throw Object.assign(Error("Message key mismatch."), { statusCode: 409 });
          ids.add(key);
        }
        for (const [key, job] of Object.entries(state.studyJobs || {})) {
          if (job.userId !== userId || job.courseId !== courseId || job.conversationId !== id) continue;
          if (!key || key !== job.id) throw Object.assign(Error("Study job key mismatch."), { statusCode: 409 });
          jobs.add(key);
        }
        for (const jobId of jobs) delete state.studyJobs[jobId];
        state.conversations ||= {};
        state.conversations[key] = { id, userId, courseId, kind: "conversation", deletedAt: now() };
        for (const messageId of ids) delete state.messages[messageId];
        const removed = [];
        for (const [materialKey, material] of Object.entries(state.materials || {})) {
          if (material.userId !== userId || material.courseId !== courseId) continue;
          const [kind, jobId] = material.id.split("#", 2);
          const jobFile = ["STUDYINPUT", "STUDYPLAN", "STUDYRESULT", "STUDYACCEPT"].includes(kind) && jobs.has(jobId);
          if (material.id === "FILENUM#" + encodeURIComponent(id) + "#" || jobFile || /^(?:STUDYSOURCE#)?CHAT#/.test(material.id) && ids.has(material.id.split("#").at(-1))) {
            if (materialKey !== userId + "#" + courseId + "#" + material.id) throw Error("Material owner mismatch.");
            removed.push(material.id);
            delete state.materials[materialKey];
          }
        }
        token = cleanup.stage(state, userId, courseId, removed);
        return true;
      }, { tables: ["conversations", "messages", "studyJobs", "materials","pendingFileDeletes"], skipSave: changed => !changed });
      if (token) await cleanup.resume(this.local, token);
      return deleted;
    }
    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (!previous && id !== conversations.DEFAULT_ID) return false;
      if (previous && (previous.id !== id || previous.userId !== userId || previous.courseId !== courseId)) return false;
      if (previous?.deletedAt) break;
      try {
        // A tombstone blocks late replies and prevents the virtual default chat reappearing.
        await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: { id, userId, courseId, kind: "conversation", deletedAt: now() }, ...(previous ? { expectedData: previous } : { createOnly: true }) }]);
        break;
      } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
    // Validate the physical keys before removing any files. A conflict leaves
    // the tombstone in place for repair and retry, including on later pages.
    const prefix = `COURSE#${courseId}#MSG#`;
    const messages = (await this.dynamo.query(pk, prefix, { keyMatch: row => {
      if (!matches(row.data)) return false;
      if (row.pk !== pk || !row.data.id || row.sk !== prefix + row.data.createdAt + "#" + row.data.id) {
        throw Object.assign(Error("Message key mismatch."), { statusCode: 409 });
      }
      return true;
    } })).filter(matches);
    const jobs = await this.listStudyJobs(userId, courseId, id);
    await this.deleteMaterials(userId, courseId, "FILENUM#" + encodeURIComponent(id) + "#");
    await this.deleteMaterials(userId, courseId, "STUDYADMIT#" + encodeURIComponent(id) + "#");
    const ids = new Set(messages.map((message) => message.id));
    // Keep message and job IDs available until their files are gone, so
    // an interrupted cleanup can resume from the conversation tombstone.
    const materials = `MATERIAL#${userId}#${courseId}`;
    for (const prefix of ["CHAT#", "STUDYSOURCE#CHAT#"]) {
      for (const material of await this.dynamo.query(materials, prefix)) {
        const reference = material.id || material.sk.split("#PART#")[0].replace(/#META$/, "");
        if (material.sk.startsWith(prefix) && ids.has(reference.split("#").at(-1))) await this.dynamo.delete(materials, material.sk);
      }
    }
    for (const message of messages) await this.dynamo.delete(pk, `COURSE#${courseId}#MSG#${message.createdAt}#${message.id}`);
    for (const job of jobs) {
      if (job.userId !== userId || job.courseId !== courseId) continue;
      for (const prefix of ["STUDYINPUT#", "STUDYPLAN#", "STUDYRESULT#", "STUDYACCEPT#"]) {
        await this.deleteMaterials(userId, courseId, prefix + job.id + "#");
      }
      const queueKey = "JOB#" + job.id;
      const queued = await this.dynamo.get("STUDY_QUEUE", queueKey, { consistent: true });
      const writes = [{ pk, sk: `COURSE#${courseId}#STUDYJOB#${job.id}`, deleteOnly: true, expectedData: job }];
      if (queued?.userId === userId && queued.courseId === courseId) {
        writes.push({ pk: "STUDY_QUEUE", sk: queueKey, deleteOnly: true, expectedData: queued });
      }
      await this.dynamo.transactPut(writes);
    }
    return true;
  },

  async createMessage(message, options) {
    return chatWrite.saveMessage(this, { ...message, kind: "message", createdAt: now() }, options);
  },
};
