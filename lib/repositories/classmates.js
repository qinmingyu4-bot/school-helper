"use strict";

const classmateRecords = require("../classmate-records");
const { now } = require("./records");

module.exports = {
  async listClassmates(userId) {
    const rows = this.dynamo
      ? await this.dynamo.scanType("classmate", { consistent: true, keyMatch: classmateRecords.keyMatch("CLASSMATE#") })
      : await this.local.read(state => classmateRecords.localRows(state.classmates));
    return rows.filter(item => classmateRecords.connection(item) && item.userIds.includes(userId))
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  },

  async hasUnreadDirectMessages(userId) {
    if (this.dynamo) {
      for (const chat of await this.listClassmates(userId)) {
        if ((await this.listDirectMessages(chat.id, Infinity)).some((message) => message.senderId !== userId && !message.readAt)) return true;
      }
      return false;
    }
    return this.local.read((state) => {
      const chats = new Set(classmateRecords.localRows(state.classmates)
        .filter(chat => classmateRecords.connection(chat) && chat.userIds.includes(userId)).map(chat => chat.id));
      return Object.values(state.directMessages || {}).some((message) => chats.has(message.chatId) && message.senderId !== userId && !message.readAt);
    });
  },

  async getClassmate(userId, classmateId) {
    const row = this.dynamo ? await this.dynamo.get(`CLASSMATE#${classmateId}`, "META", { consistent: true })
      : await this.local.read(state => state.classmates?.[classmateId]);
    return classmateRecords.connection(row, classmateId) && row.userIds.includes(userId) ? row : null;
  },

  async findClassmateByUsers(userId, peerId) {
    if (userId === peerId) return null;
    return (await this.listClassmates(userId)).find(row => row.userIds.includes(peerId)) || null;
  },

  async createClassmate(connection) {
    const record = {
      ...connection,
      userIds: [...connection.userIds].sort(),
      kind: "classmate",
      createdAt: now(),
      updatedAt: now()
    };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE#${record.id}`, "META", "classmate", record);
    return this.local.write((db) => {
      db.classmates ||= {};
      if (Object.hasOwn(db.classmates, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.classmates[record.id] = record;
      return record;
    }, { tables: ["classmates"] });
  },

  async listClassmateRequests(userId) {
    const rows = this.dynamo
      ? await this.dynamo.scanType("classmateRequest", { consistent: true, keyMatch: classmateRecords.keyMatch("CLASSMATE_REQUEST#") })
      : await this.local.read(state => classmateRecords.localRows(state.classmateRequests));
    return rows.filter(item => classmateRecords.request(item) && (item.fromUserId === userId || item.toUserId === userId))
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  },

  async findClassmateRequestByUsers(fromUserId, toUserId) {
    return (await this.listClassmateRequests(fromUserId)).find(item =>
      item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending") || null;
  },

  async createClassmateRequest(request) {
    const record = { ...request, kind: "classmateRequest", status: request.status || "pending", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE_REQUEST#${record.id}`, "META", "classmateRequest", record);
    return this.local.write((db) => {
      db.classmateRequests ||= {};
      if (Object.hasOwn(db.classmateRequests, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.classmateRequests[record.id] = record;
      return record;
    }, { tables: ["classmateRequests"] });
  },

  async getClassmateRequest(userId, requestId) {
    const row = this.dynamo ? await this.dynamo.get(`CLASSMATE_REQUEST#${requestId}`, "META", { consistent: true })
      : await this.local.read(state => state.classmateRequests?.[requestId]);
    return classmateRecords.request(row, requestId) &&
      (row.fromUserId === userId || row.toUserId === userId) ? row : null;
  },

  async updateClassmateRequest(requestId, patch) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest");
      const existing = rows.find((item) => item.id === requestId);
      if (!existing) return null;
      const updated = { ...existing, ...patch, updatedAt: now() };
      await this.dynamo.put(`CLASSMATE_REQUEST#${updated.id}`, "META", "classmateRequest", updated);
      return updated;
    }
    return this.local.write((db) => {
      const existing = db.classmateRequests?.[requestId];
      if (existing?.id !== requestId) return null;
      db.classmateRequests[requestId] = { ...existing, ...patch, updatedAt: now() };
      return db.classmateRequests[requestId];
    }, { tables: ["classmateRequests"], skipSave: result => !result });
  },

  async localClassmateSummaries(connections, viewerId) {
    if (this.dynamo) return null;
    const summaries = new Map(connections.map(({ id }) => [id, { last: null, unread: 0 }]));
    if (!summaries.size) return summaries;
    return this.local.read((state) => {
      for (const message of Object.values(state.directMessages || {})) {
        const summary = summaries.get(message.chatId);
        if (!summary) continue;
        if (!summary.last || String(message.createdAt).localeCompare(String(summary.last.createdAt)) >= 0) summary.last = message;
        if (message.senderId !== viewerId && !message.readAt) summary.unread++;
      }
      return summaries;
    });
  },

  async listDirectMessages(chatId, limit = 80) {
    if (this.dynamo) {
      const rows = await this.dynamo.query(`DM#${chatId}`, "MSG#");
      return rows
        .filter(message => message?.chatId === chatId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit);
    }
    return this.local.read((db) =>
      Object.values(db.directMessages || {})
        .filter((message) => message.chatId === chatId)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(-limit)
    );
  },

  async createDirectMessage(message) {
    const record = { ...message, kind: "directMessage", createdAt: now() };
    if (this.dynamo) {
      return this.dynamo.put(`DM#${record.chatId}`, `MSG#${record.createdAt}#${record.id}`, "directMessage", record);
    }
    return this.local.write((db) => {
      db.directMessages ||= {};
      if (Object.hasOwn(db.directMessages, record.id)) throw Object.assign(new Error("Record ID already exists."), { statusCode: 409 });
      db.directMessages[record.id] = record;
      return record;
    }, { tables: ["directMessages"] });
  },
};
