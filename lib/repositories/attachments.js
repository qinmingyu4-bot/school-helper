"use strict";

const materialCommit = require("../material-commit");
const conversations = require("../../shared/study").courseConversations;
const { now, decodeMaterial } = require("./records");

module.exports = {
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
      const saved = await this.local.read(state => materialCommit.localRecord(state, userId, courseId, prefix)?.starts);
      if (saved && groups.every(group => saved[group.id])) return saved;
      return this.local.write(state => {
        const starts = {};
        state.materials ||= {};
        const ledger = materialCommit.localRecord(state, userId, courseId, prefix) || { id: prefix, userId, courseId, starts: {}, next: 1 };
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
      }, { batch: true, tables: ["materials"], skipSave: result => !result.changed }).then(result => result.starts);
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

  async listChatAttachmentSources(userId, courseId, conversationId, reference) {
    const groups = [], seen = new Set();
    const add = async (id, original) => {
      if (seen.has(id)) return;
      seen.add(id);
      const optional = key => this.readMaterial(userId, courseId, key).catch(error => {
        if (error.materialIssue === "missing" || /material is missing/i.test(error.message)) return null;
        throw error;
      });
      let attachments = await optional(`STUDYSOURCE#${id}`);
      if (!attachments) {
        const files = original || await (reference ? optional(id) : this.readMaterial(userId, courseId, id));
        if (!files && reference) return;
        attachments = files.map(({ dataUrl, figures, ...item }) => item);
        if (!reference) await this.writeMaterial(userId, courseId, `STUDYSOURCE#${id}`, attachments);
      }
      groups.push({ id, attachments });
    };
    if (reference) {
      // A stored citation must still belong to this conversation. Upload and
      // message timestamps can differ, so the cloud key cannot be inferred.
      const messageId = reference.split("#").at(-1);
      const message = this.dynamo
        ? (await this.listMessages(userId, courseId, Infinity, conversationId)).find(row => row.id === messageId)
        : await this.local.read(state => state.messages[messageId]);
      if (message?.id === messageId && message.userId === userId && message.courseId === courseId &&
          (message.conversationId || conversations.DEFAULT_ID) === conversationId && message.role === "user" &&
          (!message.attachmentRef || message.attachmentRef === reference)) await add(reference);
      return groups;
    }
    const messages = await this.listMessages(userId, courseId, Infinity, conversationId);
    for (const message of messages) if (message.attachmentRef) await add(message.attachmentRef);
    if (messages.some(message => message.attachments?.length && !message.attachmentRef)) {
      // Keep older content-only uploads in this fallback without querying the conversation twice.
      const ids = new Set(messages.map(message => message.id));
      for (const group of await this.readChatAttachmentGroups(userId, courseId, ids, { pageOnly: false })) await add(group.id, group.attachments);
    }
    return groups.sort((a, b) => a.id.localeCompare(b.id));
  },

  async listChatAttachments(userId, courseId, conversationId = null) {
    const groups = await this.listChatAttachmentGroups(userId, courseId, conversationId);
    return groups.flatMap(item => item.attachments);
  },

  async getStudyQuestion(userId, courseId, conversationId, job) {
    if (!job?.id || !job.messageId || !job.createdAt || job.userId !== userId ||
        job.courseId !== courseId || job.conversationId !== conversationId) return;
    const row = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#MSG#${job.createdAt}#${job.messageId}`, { consistent: true })
      : await this.local.read(state => state.messages[job.messageId]);
    if (row?.userId === userId && row.courseId === courseId && row.id === job.messageId &&
        row.createdAt === job.createdAt && row.role === "user" && row.studyJobId === job.id &&
        (row.conversationId || conversations.DEFAULT_ID) === conversationId) return row;
  },

  async listChatAttachmentGroups(userId, courseId, conversationId = null) {
    const messageIds = conversationId === null ? null : new Set((await this.listMessages(userId, courseId, Infinity, conversationId)).map((message) => message.id));
    // Full AI context still uses the bulk query, including when scoped to one conversation.
    return this.readChatAttachmentGroups(userId, courseId, messageIds, { pageOnly: false });
  },

  async readChatAttachmentGroups(userId, courseId, messageIds, { pageOnly = true } = {}) {
    if (!this.dynamo) {
      const records = await this.local.read((state) => Object.values(state.materials || {})
      .filter((item) => item.userId === userId && item.courseId === courseId && item.id.startsWith("CHAT#") && (!messageIds || messageIds.has(item.id.split("#").at(-1))))
        .sort((a, b) => a.id.localeCompare(b.id)));
      const groups = [];
      for (const record of records) groups.push({ id: record.id, attachments: record.file
        ? await require("../material-files").read(this.local.file, userId, courseId, record.id, record.file) : record.value });
      return groups;
    }
    // Old uploads may predate attachmentRef. Find manifest keys first, never
    // transfer every file in the course just to render the current page.
    if (pageOnly && messageIds && this.dynamo.queryPage) {
      const ids = [];
      let cursor;
      do {
        const page = await this.dynamo.queryPage(`MATERIAL#${userId}#${courseId}`,
          { prefix: "CHAT#", limit: 100, cursor, keysOnly: true });
        for (const sk of page.rows) {
          if (sk.endsWith("#META") && messageIds.has(sk.split("#").at(-2))) ids.push(sk.slice(0, -5));
        }
        cursor = page.cursor;
      } while (cursor);
      const groups = [];
      for (const id of ids.sort((a, b) => a.localeCompare(b))) groups.push({ id, attachments: await this.readMaterial(userId, courseId, id) });
      return groups;
    }
    const rows = await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, "CHAT#");
    const manifests = rows.filter((item) => item.sk.endsWith("#META") && (!messageIds || messageIds.has(item.id.split("#").at(-1)))).sort((a, b) => a.id.localeCompare(b.id));
    // Only collect parts of the selected revisions. Avoid rescanning every
    // chunk for each manifest, including unrelated conversations and revisions.
    const selected = new Map(manifests.map(item => [`${item.id}#PART#${item.revision}`, []]));
    for (const part of rows) {
      const key = part.sk.slice(0, part.sk.lastIndexOf("#"));
      selected.get(key)?.push(part);
    }
    return manifests.map(item => ({
      id: item.id, attachments: decodeMaterial(item, selected.get(`${item.id}#PART#${item.revision}`))
    }));
  },
};
