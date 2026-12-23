"use strict";

const { now } = require("./records");

function decodeMaterial(manifest, parts) {
  parts.sort((a, b) => a.index - b.index);
  if (parts.length !== manifest.count || parts.some((part, index) => part.index !== index)) throw new Error("Saved material is incomplete. Please upload it again.");
  return JSON.parse(parts.map((part) => part.text).join(""));
}

module.exports = {
  async writeMaterial(userId, courseId, id, value, { concurrency = 1, documentWrite } = {}) {
    if (!this.dynamo) {
      const file = await require("../material-files").write(this.local.file, userId, courseId, id, value);
      return this.local.write((state) => {
        state.materials ||= {};
        state.materials[`${userId}#${courseId}#${id}`] = { userId, courseId, id, file };
      });
    }
    const serialized = JSON.stringify(value);
    const revision = require("crypto").randomUUID();
    const parts = [];
    // 60k UTF-16 units remain below DynamoDB's item limit even with escaping.
    for (let offset = 0; offset < serialized.length; offset += 60000) parts.push(serialized.slice(offset, offset + 60000));
    for (let offset = 0; offset < parts.length; offset += concurrency) {
      const writes = parts.slice(offset, offset + concurrency).map((text, item) => {
        const index = offset + item;
        const sk = `${id}#PART#${revision}#${String(index).padStart(6, "0")}`;
        return this.dynamo.put(`MATERIAL#${userId}#${courseId}`, sk, "materialPart", { sk, index, text });
      });
      // Settle every in-flight part before callers clean up a failed upload.
      const results = await Promise.allSettled(writes);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    }
    // Publish the manifest only after every part is durable.
    const sk = `${id}#META`;
    const pk = `MATERIAL#${userId}#${courseId}`;
    const data = { sk, id, revision, count: parts.length, bytes: Buffer.byteLength(serialized, "utf8") };
    if (!documentWrite) return this.dynamo.put(pk, sk, "material", data);
    try {
      await this.dynamo.transactPut([documentWrite, { pk, sk, type: "material", data }]);
    } catch (error) {
      // Only a definitively rejected transaction is safe to clean up.
      if (error.code === "TransactionCanceledException") await this.deleteMaterials(userId, courseId, `${id}#PART#${revision}#`);
      throw error;
    }
  },

  async readMaterial(userId, courseId, id) {
    if (!this.dynamo) {
      const record = await this.local.read((state) => state.materials?.[`${userId}#${courseId}#${id}`] || null);
      if (!record) return null;
      if (record.file) return require("../material-files").read(this.local.file, userId, courseId, id, record.file);
      return record.value ?? null;
    }
    const pk = `MATERIAL#${userId}#${courseId}`;
    const manifest = await this.dynamo.get(pk, `${id}#META`, { consistent: true });
    if (!manifest) throw new Error("Saved material is missing. Please upload it again.");
    const parts = await this.dynamo.query(pk, `${id}#PART#${manifest.revision}#`);
    return decodeMaterial(manifest, parts);
  },

  async saveChatAttachments(userId, courseId, messageId, attachments, reference) {
    if (!attachments.length) return null;
    const id = reference || `CHAT#${now()}#${messageId}`;
    const sourceId = `STUDYSOURCE#${id}`;
    await this.writeMaterial(userId, courseId, sourceId, attachments.map(({ dataUrl, figures, ...item }) => item));
    try { await this.writeMaterial(userId, courseId, id, attachments); }
    catch (error) {
      if (!reference) await this.deleteMaterials(userId, courseId, sourceId + "#").catch(() => {});
      throw error;
    }
    return id;
  },

  async chatFileNumbers(userId, courseId, conversationId, groups) {
    const prefix = "FILENUM#" + encodeURIComponent(conversationId) + "#";
    const pk = `MATERIAL#${userId}#${courseId}`;
    if (!this.dynamo) {
      const key = `${userId}#${courseId}#${prefix}`;
      const saved = await this.local.read(state => state.materials?.[key]?.starts);
      if (saved && groups.every(group => saved[group.id])) return saved;
      return this.local.write(state => {
        const starts = {};
        state.materials ||= {};
        const ledger = state.materials[key] || { id: prefix, userId, courseId, starts: {}, next: 1 };
        let changed = false;
        for (const { id, files } of groups) {
          if (!ledger.starts[id]) {
            ledger.starts[id] = ledger.next;
            ledger.next += files.length;
            changed = true;
          }
          starts[id] = ledger.starts[id];
        }
        if (changed) state.materials[key] = ledger;
        return { starts, changed };
      }, { skipSave: result => !result.changed }).then(result => result.starts);
    }
    const saved = await this.dynamo.query(pk, prefix);
    const starts = Object.fromEntries(saved.filter(row => row.reference).map(row => [row.reference, row.first]));
    for (const { id, files } of groups) {
      if (starts[id]) continue;
      const sk = prefix + id;
      for (let attempt = 0; ; attempt++) {
        const previous = await this.dynamo.get(pk, prefix, { consistent: true });
        const existing = await this.dynamo.get(pk, sk, { consistent: true });
        if (existing) { starts[id] = existing.first; break; }
        const first = previous?.next || 1;
        try {
          await this.dynamo.transactPut([
            { pk, sk: prefix, type: "chatFileCounter", data: { sk: prefix, next: first + files.length }, ...(previous ? { expectedData: previous } : { createOnly: true }) },
            { pk, sk, type: "chatFileNumbers", data: { sk, reference: id, first }, createOnly: true }
          ]);
          starts[id] = first;
          break;
        } catch (error) {
          if (!["TransactionCanceledException", "TransactionConflictException"].includes(error.code) || attempt >= 7) throw error;
          await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 8));
        }
      }
    }
    return starts;
  },

  async listChatAttachmentSources(userId, courseId, conversationId) {
    const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
    const groups = [], seen = new Set();
    const add = async (id, original) => {
      if (seen.has(id)) return;
      seen.add(id);
      let attachments = await this.readMaterial(userId, courseId, `STUDYSOURCE#${id}`).catch((error) => { if (/material is missing/i.test(error.message)) return null; throw error; });
      if (!attachments) {
        attachments = (original || await this.readMaterial(userId, courseId, id)).map(({ dataUrl, figures, ...item }) => item);
        await this.writeMaterial(userId, courseId, `STUDYSOURCE#${id}`, attachments);
      }
      groups.push({ id, attachments });
    };
    for (const message of messages) if (message.attachmentRef) await add(message.attachmentRef);
    if (messages.some((message) => message.attachments?.length && !message.attachmentRef)) {
      for (const group of await this.listChatAttachmentGroups(userId, courseId, conversationId)) await add(group.id, group.attachments);
    }
    return groups.sort((a, b) => a.id.localeCompare(b.id));
  },

  async listChatAttachments(userId, courseId, conversationId = null) {
    let groups = await this.listChatAttachmentGroups(userId, courseId, conversationId);
    if (conversationId !== null) {
      const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
      const ids = new Set(messages.map((message) => message.id));
      groups = groups.filter((group) => ids.has(group.id.split("#").at(-1)));
    }
    return groups.flatMap((item) => item.attachments);
  },

  async listChatAttachmentGroups(userId, courseId, conversationId = null) {
    const messageIds = conversationId === null ? null : new Set((await this.listMessages(userId, courseId, Infinity, conversationId)).map((message) => message.id));
    if (!this.dynamo) {
      const records = await this.local.read((state) => Object.values(state.materials || {})
      .filter((item) => item.userId === userId && item.courseId === courseId && item.id.startsWith("CHAT#") && (!messageIds || messageIds.has(item.id.split("#").at(-1))))
        .sort((a, b) => a.id.localeCompare(b.id)));
      const groups = [];
      for (const record of records) groups.push({ id: record.id, attachments: record.file
        ? await require("../material-files").read(this.local.file, userId, courseId, record.id, record.file) : record.value });
      return groups;
    }
    const rows = await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#");
    const manifests = rows.filter((item) => item.sk.endsWith("#META") && (!messageIds || messageIds.has(item.id.split("#").at(-1)))).sort((a, b) => a.id.localeCompare(b.id));
    return manifests.map((item) => ({ id: item.id, attachments: decodeMaterial(item, rows.filter((part) => part.sk.startsWith(`${item.id}#PART#${item.revision}#`))) }));
  },

  async deleteMaterials(userId, courseId, prefix = "") {
    if (this.dynamo) {
      const pk = `MATERIAL#${userId}#${courseId}`;
      const rows = await this.dynamo.query(pk, prefix);
      for (const row of rows) await this.dynamo.delete(pk, row.sk);
      return;
    }
    const removed = await this.local.write((state) => {
      const ids = [];
      for (const [key, item] of Object.entries(state.materials || {})) {
        if (item.userId === userId && item.courseId === courseId && (!prefix || item.id === prefix.replace(/#$/, "") || item.id.startsWith(prefix))) { ids.push(item.id); delete state.materials[key]; }
      }
      return ids;
    });
    for (const id of removed) await require("../material-files").remove(this.local.file, userId, courseId, id);
  }
};
