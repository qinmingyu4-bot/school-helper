"use strict";

const { now } = require("./records");

module.exports = {
  async listClassmates(userId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmate", { consistent: true });
      return rows
        .filter((item) => Array.isArray(item.userIds) && item.userIds.includes(userId))
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    }
    return this.local.read((db) =>
      Object.values(db.classmates || {})
        .filter((item) => Array.isArray(item.userIds) && item.userIds.includes(userId))
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    );
  },

  async hasUnreadDirectMessages(userId) {
    if (this.dynamo) {
      for (const chat of await this.listClassmates(userId)) {
        if ((await this.listDirectMessages(chat.id, Infinity)).some((message) => message.senderId !== userId && !message.readAt)) return true;
      }
      return false;
    }
    return this.local.read((state) => {
      const chats = new Set(Object.values(state.classmates || {}).filter((chat) => chat.userIds?.includes(userId)).map((chat) => chat.id));
      return Object.values(state.directMessages || {}).some((message) => chats.has(message.chatId) && message.senderId !== userId && !message.readAt);
    });
  },

  async getClassmate(userId, classmateId) {
    if (this.dynamo) {
      const row = await this.dynamo.get(`CLASSMATE#${classmateId}`, "META", { consistent: true });
      return row?.userIds?.includes(userId) ? row : null;
    }
    return this.local.read((db) => {
      const row = db.classmates?.[classmateId];
      return row?.userIds?.includes(userId) ? row : null;
    });
  },

  async findClassmateByUsers(userId, peerId) {
    const [a, b] = [userId, peerId].sort();
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmate");
      return rows.find((item) => item.userIds?.[0] === a && item.userIds?.[1] === b) || null;
    }
    return this.local.read((db) =>
      Object.values(db.classmates || {}).find((item) => item.userIds?.[0] === a && item.userIds?.[1] === b) || null
    );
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
      db.classmates[record.id] = record;
      return record;
    });
  },

  async listClassmateRequests(userId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest", { consistent: true });
      return rows
        .filter((item) => item.fromUserId === userId || item.toUserId === userId)
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    }
    return this.local.read((db) =>
      Object.values(db.classmateRequests || {})
        .filter((item) => item.fromUserId === userId || item.toUserId === userId)
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    );
  },

  async findClassmateRequestByUsers(fromUserId, toUserId) {
    if (this.dynamo) {
      const rows = await this.dynamo.scanType("classmateRequest");
      return rows.find((item) => item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending") || null;
    }
    return this.local.read((db) =>
      Object.values(db.classmateRequests || {}).find(
        (item) => item.fromUserId === fromUserId && item.toUserId === toUserId && (item.status || "pending") === "pending"
      ) || null
    );
  },

  async createClassmateRequest(request) {
    const record = { ...request, kind: "classmateRequest", status: request.status || "pending", createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`CLASSMATE_REQUEST#${record.id}`, "META", "classmateRequest", record);
    return this.local.write((db) => {
      db.classmateRequests ||= {};
      db.classmateRequests[record.id] = record;
      return record;
    });
  },

  async getClassmateRequest(userId, requestId) {
    if (this.dynamo) {
      const row = await this.dynamo.get(`CLASSMATE_REQUEST#${requestId}`, "META", { consistent: true });
      return row?.fromUserId === userId || row?.toUserId === userId ? row : null;
    }
    return this.local.read((db) => {
      const row = db.classmateRequests?.[requestId];
      return row?.fromUserId === userId || row?.toUserId === userId ? row : null;
    });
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
      if (!existing) return null;
      db.classmateRequests[requestId] = { ...existing, ...patch, updatedAt: now() };
      return db.classmateRequests[requestId];
    });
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
      db.directMessages[record.id] = record;
      return record;
    });
  },

  async markDirectMessagesRead(chatId, userId, messageIds) {
    const ids = new Set(messageIds);
    const readable = (message) => message.chatId === chatId && message.senderId !== userId && ids.has(message.id) && !message.readAt;
    if (this.dynamo) {
      const messages = (await this.listDirectMessages(chatId, Infinity)).filter(readable);
      for (let offset = 0; offset < messages.length; offset += 20) {
        await Promise.all(messages.slice(offset, offset + 20).map((message) =>
          this.dynamo.put(`DM#${chatId}`, `MSG#${message.createdAt}#${message.id}`, "directMessage", { ...message, readAt: now() })
        ));
      }
      return messages.length;
    }
    return this.local.write((db) => {
      let count = 0;
      for (const message of Object.values(db.directMessages || {})) {
        if (!readable(message)) continue;
        message.readAt = now();
        count += 1;
      }
      return count;
    });
  }
};
