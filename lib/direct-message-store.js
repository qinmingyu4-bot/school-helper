"use strict";
const { randomUUID, createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { metadata } = require("./direct-message-attachments");
const materialCommit = require("./material-commit");
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const materialOwner = "_classmates";
const messageKey = message => `MSG#${message.createdAt}#${message.id}`;

// Request receipts and attachment indexes can outlive the message. Only
// readAt is allowed to change after the message has been published.
function sameMessage(saved, current) {
  return saved && current && isDeepStrictEqual({ ...saved, readAt: null }, { ...current, readAt: null });
}
async function liveMessage(db, chatId, saved) {
  if (!saved?.id || saved.chatId !== chatId || !saved.createdAt) return null;
  const current = db.dynamo
    ? await db.dynamo.get(`DM#${chatId}`, messageKey(saved), { consistent: true })
    : await db.local.read(state => state.directMessages?.[saved.id]);
  return sameMessage(saved, current) ? current : null;
}

// The HTTP handler checks membership before reading the request body. Verify
// that same connection again when publishing, including on a client retry.
function checkConnection(connection, chatId, userId, current) {
  if (!connection) return;
  if (connection.id !== chatId || connection.deletedAt || !Array.isArray(connection.userIds) ||
      connection.userIds.length !== 2 || connection.userIds[0] === connection.userIds[1] ||
      !connection.userIds.includes(userId) || !isDeepStrictEqual(connection, current)) {
    throw fail(404, "Classmate chat not found.");
  }
}
async function verifyConnection(db, connection, chatId, userId) {
  if (connection) checkConnection(connection, chatId, userId, await db.getClassmate(userId, chatId));
}
const guard = connection => connection
  ? [{ pk: `CLASSMATE#${connection.id}`, sk: "META", expectedData: connection, checkOnly: true }]
  : [];

module.exports = {
  async sendDirectMessage({ chatId, senderId, content, attachments = [], clientId }, { connection } = {}) {
    const fingerprint = createHash("sha256").update(JSON.stringify({ content, attachments })).digest("hex");
    const requestKey = clientId ? `REQUEST#${senderId}#${clientId}` : "";
    const localKey = `${chatId}#${requestKey}`;
    const id = `dm_${randomUUID()}`, createdAt = new Date().toISOString();
    const attachmentRef = attachments.length ? `DM#${id}#${randomUUID()}` : "";
    const message = { id, chatId, senderId, content, kind: "directMessage", createdAt,
      ...(attachmentRef ? { attachmentRef, attachments: metadata(chatId, id, attachments) } : {}) };
    const request = { fingerprint, message };
    function repeat(saved, current) {
      if (!current || saved.fingerprint !== fingerprint || saved.message?.chatId !== chatId || saved.message.senderId !== senderId) {
        throw fail(409, "这条消息的内容已经变更，请重新发送。");
      }
      return saved.message;
    }
    const files = attachments.map((value, index) => ({ id: `${attachmentRef}#FILE#${index}`, value, concurrency: 8 }));
    if (!this.dynamo) {
      const materials = [];
      const change = state => {
        checkConnection(connection, chatId, senderId, state.classmates?.[chatId]);
        const saved = requestKey && state.directMessageRequests?.[localKey];
        if (saved) return repeat(saved, sameMessage(saved.message, state.directMessages?.[saved.message?.id]));
        materials.push(...files);
        (state.directMessages ||= {})[id] = message;
        if (requestKey) (state.directMessageRequests ||= {})[localKey] = request;
        return message;
      };
      if (!files.length) {
        return this.local.write(change, {
          batch: true, tables: ["classmates", "directMessages", "directMessageRequests"],
          skipSave: result => result !== message
        });
      }
      return materialCommit.saveLocal(this.local, materialOwner, chatId, materials, change);
    }
    const pk = `DM#${chatId}`;
    const recover = async saved => {
      const current = await liveMessage(this, chatId, saved.message);
      await verifyConnection(this, connection, chatId, senderId);
      return repeat(saved, current);
    };
    if (requestKey) {
      const saved = await this.dynamo.get(pk, requestKey, { consistent: true });
      if (saved) return recover(saved);
    }
    await verifyConnection(this, connection, chatId, senderId);
    try {
      await materialCommit.saveCloud(this.dynamo, materialOwner, chatId, files, [
        ...guard(connection),
        { pk, sk: `MSG#${createdAt}#${id}`, type: "directMessage", data: message, createOnly: true },
        { pk, sk: `META#${id}`, type: "directMessageIndex", data: message, createOnly: true },
        ...(requestKey ? [{ pk, sk: requestKey, type: "directMessageRequest", data: request, createOnly: true }] : [])
      ]);
      return message;
    } catch (error) {
      // A transport error can follow a successful commit.
      const saved = await this.dynamo.get(pk, requestKey || `META#${id}`, { consistent: true }).catch(() => null);
      if (saved && requestKey) return recover(saved);
      await verifyConnection(this, connection, chatId, senderId);
      if (!sameMessage(saved, message) || !await liveMessage(this, chatId, message)) throw error;
      return message;
    }
  },

  async getDirectMessage(chatId, messageId) {
    const message = this.dynamo
      ? await this.dynamo.get(`DM#${chatId}`, `META#${messageId}`, { consistent: true })
      : await this.local.read(state => state.directMessages?.[messageId]);
    if (message?.chatId !== chatId || message.id !== messageId) return null;
    return this.dynamo ? liveMessage(this, chatId, message) : message;
  },

  async readDirectMessageAttachment(chatId, message, index, { connection, userId } = {}) {
    if (message?.chatId !== chatId || !message.attachmentRef?.startsWith(`DM#${message.id}#`) ||
        !Number.isInteger(index) || index < 0 || !message.attachments?.[index]) return null;
    if (connection && !connection.userIds?.includes(message.senderId)) return null;
    const file = await this.readMaterial(materialOwner, chatId, `${message.attachmentRef}#FILE#${index}`);
    await verifyConnection(this, connection, chatId, userId);
    return await liveMessage(this, chatId, message) ? file : null;
  },

  async markDirectMessagesRead(chatId, userId, messageIds, { connection } = {}) {
    const ids = new Set(messageIds);
    const readable = message => message?.chatId === chatId && message.senderId !== userId &&
      (!connection || connection.userIds.includes(message.senderId)) && ids.has(message.id) && !message.readAt;
    const mark = message => ({ ...message, readAt: new Date().toISOString() });
    if (!this.dynamo) return this.local.write(state => {
      checkConnection(connection, chatId, userId, state.classmates?.[chatId]);
      let count = 0;
      for (const message of Object.values(state.directMessages || {})) {
        if (!readable(message)) continue;
        message.readAt = new Date().toISOString();
        count++;
      }
      return count;
    }, { batch: true, tables: ["classmates", "directMessages"], skipSave: count => !count });

    await verifyConnection(this, connection, chatId, userId);
    const messages = (await this.listDirectMessages(chatId, Infinity)).filter(readable);
    const pk = `DM#${chatId}`;
    let count = 0;
    for (let offset = 0; offset < messages.length; offset += 20) {
      let pending = messages.slice(offset, offset + 20);
      // Legacy callers without a relationship snapshot may use a simple key/value store.
      if (!connection && !this.dynamo.transactPut) {
        await Promise.all(pending.map(m => this.dynamo.put(pk, messageKey(m), "directMessage", mark(m))));
        count += pending.length;
        continue;
      }
      for (let attempt = 0; pending.length; attempt++) {
        try {
          await this.dynamo.transactPut([...guard(connection), ...pending.map(m => ({
            pk, sk: messageKey(m), type: "directMessage", data: mark(m), expectedData: m
          }))]);
          count += pending.length;
          break;
        } catch (error) {
          if (error.code !== "TransactionCanceledException" || attempt >= 3) throw error;
          await verifyConnection(this, connection, chatId, userId);
          // Never recreate a removed row or count a concurrent receipt twice.
          pending = (await Promise.all(pending.map(m => liveMessage(this, chatId, m)))).filter(readable);
        }
      }
    }
    return count;
  }
};
