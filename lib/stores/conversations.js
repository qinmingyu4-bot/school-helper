"use strict";

const { randomUUID } = require("crypto");
const conversations = require("../../public/course-conversations");
const { now } = require("./records");

module.exports = {
  async listMessages(userId, courseId, limit = 80, conversationId = null) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#MSG#`);
      return rows.filter((message) => conversationId === null || (message.conversationId || conversations.DEFAULT_ID) === conversationId).slice(-limit);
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
    if (record) return record.deletedAt ? null : record;
    if (id !== conversations.DEFAULT_ID) return null;
    return { id, userId, courseId, kind: "conversation", title: "默认对话", createdAt: "1970-01-01T00:00:00.000Z", updatedAt: "1970-01-01T00:00:00.000Z" };
  },

  async listConversations(userId, courseId) {
    const rows = this.dynamo ? await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#CONV#`)
      : await this.local.read((state) => Object.values(state.conversations || {}).filter((item) => item.userId === userId && item.courseId === courseId));
    if (!rows.some((item) => item.id === conversations.DEFAULT_ID)) rows.push(await this.getConversation(userId, courseId, conversations.DEFAULT_ID));
    return rows.filter((item) => !item.deletedAt).sort((a, b) => a.id === conversations.DEFAULT_ID ? -1 : b.id === conversations.DEFAULT_ID ? 1 : b.updatedAt.localeCompare(a.updatedAt));
  },

  async createConversation(userId, courseId, title = "新对话") {
    const record = { id: `chat_${randomUUID()}`, userId, courseId, kind: "conversation", title: conversations.title(title), titleEdited: title !== "新对话", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${userId}`, `COURSE#${courseId}#CONV#${record.id}`, "conversation", record);
    return this.local.write((state) => { state.conversations ||= {}; state.conversations[conversations.key(userId, courseId, record.id)] = record; return record; });
  },

  async renameConversation(userId, courseId, id, title) {
    title = conversations.title(title);
    if (!this.dynamo) return this.local.write((state) => {
      const key = conversations.key(userId, courseId, id);
      const previous = state.conversations?.[key] || (id === conversations.DEFAULT_ID ? { id, userId, courseId, kind: "conversation", createdAt: now() } : null);
      if (!previous || previous.deletedAt) return null;
      state.conversations ||= {};
      return state.conversations[key] = { ...previous, title, titleEdited: true, updatedAt: now() };
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (previous?.deletedAt || !previous && id !== conversations.DEFAULT_ID) return null;
      const record = { ...(previous || await this.getConversation(userId, courseId, id)), title, titleEdited: true, updatedAt: now() };
      try { await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: record, ...(previous ? { expectedData: previous } : { createOnly: true }) }]); return record; }
      catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
  },

  async deleteConversation(userId, courseId, id) {
    const key = conversations.key(userId, courseId, id);
    const matches = (message) => message.userId === userId && message.courseId === courseId && (message.conversationId || conversations.DEFAULT_ID) === id;
    if (!this.dynamo) {
      const removed = [];
      const deleted = await this.local.write((state) => {
        const original = state.conversations?.[key];
        if (!original && id !== conversations.DEFAULT_ID) return false;
        const ids = new Set(Object.values(state.messages).filter(matches).map((message) => message.id));
        const jobs = new Set(Object.values(state.studyJobs || {}).filter((job) => job.userId === userId && job.courseId === courseId && job.conversationId === id).map((job) => job.id));
        for (const jobId of jobs) delete state.studyJobs[jobId];
        state.conversations ||= {};
        state.conversations[key] = { id, userId, courseId, kind: "conversation", deletedAt: now() };
        for (const [messageId, message] of Object.entries(state.messages)) if (matches(message)) delete state.messages[messageId];
        if (state.materials) delete state.materials[`${userId}#${courseId}#FILENUM#${encodeURIComponent(id)}#`];
        for (const [materialKey, material] of Object.entries(state.materials || {})) {
          if (material.userId === userId && material.courseId === courseId && (/^(?:STUDYSOURCE#)?CHAT#/.test(material.id) && ids.has(material.id.split("#").at(-1)) || material.id.split("#").some((part) => jobs.has(part)))) {
            removed.push(material.id);
            delete state.materials[materialKey];
          }
        }
        return true;
      });
      for (const materialId of removed) await require("../material-files").remove(this.local.file, userId, courseId, materialId);
      return deleted;
    }
    const pk = `USER#${userId}`, sk = `COURSE#${courseId}#CONV#${id}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      if (!previous && id !== conversations.DEFAULT_ID) return false;
      if (previous?.deletedAt) break;
      try {
        // A tombstone blocks late replies and prevents the virtual default chat reappearing.
        await this.dynamo.transactPut([{ pk, sk, type: "conversation", data: { id, userId, courseId, kind: "conversation", deletedAt: now() }, ...(previous ? { expectedData: previous } : { createOnly: true }) }]);
        break;
      } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
    }
    await this.deleteMaterials(userId, courseId, "FILENUM#" + encodeURIComponent(id) + "#");
    const messages = (await this.listMessages(userId, courseId, Infinity)).filter(matches);
    const ids = new Set(messages.map((message) => message.id));
    for (const material of await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#")) {
      if (ids.has((material.id || material.sk.split("#PART#")[0].replace(/#META$/, "")).split("#").at(-1))) await this.dynamo.delete(`MATERIAL#${userId}#${courseId}`, material.sk);
    }
    for (const message of messages) await this.dynamo.delete(pk, `COURSE#${courseId}#MSG#${message.createdAt}#${message.id}`);
    for (const message of messages) if (message.attachmentRef) await this.deleteMaterials(userId, courseId, `STUDYSOURCE#${message.attachmentRef}#`);
    for (const job of await this.listStudyJobs(userId, courseId, id)) {
      await this.dynamo.delete(pk, `COURSE#${courseId}#STUDYJOB#${job.id}`);
      await this.dynamo.delete("STUDY_QUEUE", `JOB#${job.id}`);
      for (const prefix of ["STUDYINPUT#", "STUDYPLAN#", "STUDYRESULT#", "STUDYACCEPT#"]) await this.deleteMaterials(userId, courseId, prefix + job.id);
    }
    return true;
  },

  async createMessage(message) {
    const record = { ...message, kind: "message", createdAt: now() };
    const conversationId = record.conversationId || conversations.DEFAULT_ID;
    const defaultConversation = { id: conversationId, userId: record.userId, courseId: record.courseId, kind: "conversation", title: "默认对话", createdAt: record.createdAt };
    if (this.dynamo) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const pk = `USER#${record.userId}`, sk = `COURSE#${record.courseId}#CONV#${conversationId}`;
        const previous = await this.dynamo.get(pk, sk, { consistent: true });
        if (previous?.deletedAt || !previous && conversationId !== conversations.DEFAULT_ID) throw new Error("Conversation not found.");
        try {
          await this.dynamo.transactPut([
            { pk, sk: `COURSE#${record.courseId}#MSG#${record.createdAt}#${record.id}`, type: "message", data: record, createOnly: true },
            { pk, sk, type: "conversation", data: conversations.touch(previous || defaultConversation, record), ...(previous ? { expectedData: previous } : { createOnly: true }) }
          ]);
          return record;
        } catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 3) throw error; }
      }
    }
    const key = conversations.key(record.userId, record.courseId, conversationId);
    return this.local.write((db) => {
      const originalConversation = db.conversations?.[key];
      if (originalConversation?.deletedAt || !originalConversation && conversationId !== conversations.DEFAULT_ID) throw new Error("Conversation not found.");
      db.conversations ||= {};
      db.conversations[key] = conversations.touch(originalConversation || defaultConversation, record);
      db.messages[record.id] = record;
      return record;
    });
  }
};
