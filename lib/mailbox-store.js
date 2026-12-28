const { randomUUID } = require("node:crypto");
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const connectionKey = (userId, provider) => ({ pk: `USER#${userId}`, sk: `MAILBOX#${provider}` });
const draftKey = (userId, id) => ({ pk: `MAILBOX#${userId}`, sk: `DRAFT#${id}` });
const conflict = (error) => error.code === "TransactionCanceledException";

// A stale or misplaced connection must never be presented as the signed-in
// user's mailbox, overwritten by a reconnect, or used to approve a draft.
function binding(row, userId, provider) {
  if (row && (row.userId !== userId || row.provider !== provider)) {
    throw fail(409, "邮箱连接信息不一致，请联系管理员核对。");
  }
  return row;
}

module.exports = {
  async getMailbox(userId, provider) {
    const key = connectionKey(userId, provider);
    const row = this.dynamo ? await this.dynamo.get(key.pk, key.sk, { consistent: true })
      : await this.local.read(state => state.mailboxes?.[`${userId}:${provider}`] || null);
    return binding(row, userId, provider);
  },
  async changeMailbox(userId, provider, mutate, { draft, analysis } = {}) {
    binding(draft, userId, provider);
    binding(analysis, userId, provider);
    const tables = ["mailboxes"];
    if (draft) tables.push("mailboxDrafts");
    if (analysis) tables.push("mailboxAnalyses");
    if (!this.dynamo) return this.local.write((state) => {
      state.mailboxes ||= {};
      const key = `${userId}:${provider}`;
      const before = binding(state.mailboxes[key] || null, userId, provider);
      const next = binding(mutate(before), userId, provider);
      if (!next) return null;
      state.mailboxes[key] = next;
      if (draft) (state.mailboxDrafts ||= {})[`${userId}:${draft.id}`] ||= draft;
      if (analysis) (state.mailboxAnalyses ||= {})[`${userId}:${analysis.id}`] = analysis;
      return next;
    }, { tables, skipSave: (result) => !result });
    for (let attempt = 0; attempt < 6; attempt++) {
      const before = await this.getMailbox(userId, provider), next = binding(mutate(before), userId, provider);
      if (!next) return null;
      const records = [{ ...connectionKey(userId, provider), type: "mailbox", data: next, ...(before ? { expectedData: before } : { createOnly: true }) },
        { pk: "MAILBOX_JOBS", sk: `${userId}#${provider}`, type: "mailboxJob", data: { userId, provider, active: next.active } }];
      if (draft) {
        const key = draftKey(userId, draft.id);
        if (!await this.dynamo.get(key.pk, key.sk, { consistent: true })) records.push({ ...key, type: "mailboxDraft", data: draft, createOnly: true });
      }
      if (analysis) records.push({ pk: `MAILBOX#${userId}`, sk: `ANALYZED#${analysis.id}`, type: "mailboxAnalysis", data: analysis });
      try { await this.dynamo.transactPut(records); return next; }
      catch (error) { if (!conflict(error) || attempt === 5) throw error; }
    }
  },
  async getMailboxAnalysis(userId, id) {
    return this.dynamo ? this.dynamo.get(`MAILBOX#${userId}`, `ANALYZED#${id}`, { consistent: true })
      : this.local.read(state => state.mailboxAnalyses?.[`${userId}:${id}`] || null);
  },
  async getLegacyGmailAnalysisHashes(userId, generation) {
    const hashes = new Set();
    const collect = (rows) => {
      for (const row of rows) {
        if (row.userId !== userId || row.provider !== "gmail" || row.generation !== generation) continue;
        const hash = /#gmail#([a-f0-9]{32})$/.exec(row.id)?.[1];
        if (hash) hashes.add(hash);
      }
    };
    if (this.dynamo) {
      for (const prefix of ["DRAFT#", "ANALYZED#"]) {
        let cursor;
        do {
          const page = await this.dynamo.queryPage(`MAILBOX#${userId}`, { prefix, limit: 100, cursor });
          collect(page.rows);
          cursor = page.cursor;
        } while (cursor);
      }
    } else {
      await this.local.read((state) => {
        collect(Object.values(state.mailboxDrafts || {}));
        collect(Object.values(state.mailboxAnalyses || {}));
      });
    }
    return hashes;
  },
  async listMailboxJobs(cursor) {
    if (this.dynamo) return this.dynamo.queryPage("MAILBOX_JOBS", { limit: 25, cursor });
    return this.local.read((state) => {
      const jobs = Object.entries(state.mailboxes || {})
        .filter(([key, row]) => row && key === `${row.userId}:${row.provider}`)
        .map(([, { userId, provider, active }]) => ({ userId, provider, active }))
        .sort((a, b) => `${a.userId}:${a.provider}`.localeCompare(`${b.userId}:${b.provider}`));
      const offset = Number(cursor) || 0;
      return { rows: jobs.slice(offset, offset + 25), cursor: jobs.length > offset + 25 ? offset + 25 : null };
    });
  },
  async getMailboxDraft(userId, id) {
    const key = draftKey(userId, id);
    const row = this.dynamo ? await this.dynamo.get(key.pk, key.sk, { consistent: true })
      : await this.local.read(state => state.mailboxDrafts?.[`${userId}:${id}`] || null);
    return row?.userId === userId && row.id === id ? row : null;
  },
  async listMailboxDrafts(userId, before = "") {
    if (this.dynamo) {
      const page = await this.dynamo.queryPage(`MAILBOX#${userId}`, { prefix: "DRAFT#", before: before ? `DRAFT#${before}` : "", limit: 20 });
      const drafts = page.rows.filter(row => row?.userId === userId);
      const nextBefore = page.cursor?.sk?.S?.slice("DRAFT#".length) || null;
      return { drafts, nextBefore };
    }
    return this.local.read((state) => {
      const rows = Object.entries(state.mailboxDrafts || {})
        .filter(([key, row]) => row?.userId === userId && key === `${userId}:${row.id}` && (!before || row.id < before))
        .map(([, row]) => row).sort((a, b) => b.id.localeCompare(a.id));
      return { drafts: rows.slice(0, 20), nextBefore: rows.length > 20 ? rows[19].id : null };
    });
  },
  // The reviewed draft and imported schedule commit together. A retry, another
  // browser, a changed mailbox, or an unlink cannot silently add a second copy.
  async resolveMailboxDraft(userId, id, items, action, generation) {
    const confirm = action === "confirm";
    function settled(draft, connection) {
      if (!draft || draft.userId !== userId || draft.id !== id) throw fail(404, "邮件事项不存在。");
      binding(connection, userId, draft.provider);
      if (!connection?.active || !draft.generation || connection.generation !== draft.generation || generation !== draft.generation) {
        throw fail(409, "邮箱连接已变更，请重新读取邮件助手。");
      }
      if (draft.status !== "pending") return { draft, saved: 0, duplicates: 0, records: [], courses: [], done: true };
    }
    function apply(draft, courses, documents) {
      const result = confirm ? require("./mailbox-changes").prepare(userId, items, courses, documents)
        : { saved: 0, duplicates: 0, records: [], courses: [] };
      return { ...result, draft: { ...draft, status: confirm ? "confirmed" : "dismissed", changes: result.changed || [], resolvedAt: new Date().toISOString() } };
    }
    // Dismissals never inspect schedules. A retry still checks the live binding
    // before returning the receipt, but does not perform a second write.
    const tables = ["mailboxDrafts", "mailboxes"];
    if (confirm) tables.push("courses", "documents");
    if (!this.dynamo) return this.local.write((state) => {
      const key = `${userId}:${id}`;
      const draft = state.mailboxDrafts?.[key];
      const receipt = settled(draft, state.mailboxes?.[`${userId}:${draft?.provider}`]);
      if (receipt) return receipt;
      const result = confirm ? apply(draft, Object.values(state.courses), Object.values(state.documents)) : apply(draft);
      if (result.originals?.some(doc => state.documents[doc.id] !== doc)) {
        throw fail(409, "原日程记录不一致，请刷新邮件通知并重新核对。");
      }
      if (result.newCourse) state.courses[result.course.id] = result.course;
      result.records.forEach((record) => { state.documents[record.id] = record; });
      (result.deleted || []).forEach(record => { delete state.documents[record.id]; });
      state.mailboxDrafts[key] = result.draft;
      return result;
    }, { batch: true, tables, skipSave: result => result.done });
    for (let attempt = 0; attempt < 6; attempt++) {
      const draft = await this.getMailboxDraft(userId, id);
      const connection = draft ? await this.getMailbox(userId, draft.provider) : null;
      const receipt = settled(draft, connection);
      if (receipt) return receipt;
      const guard = confirm && await this.dynamo.get(`USER#${userId}`, "SCHEDULE#IMPORT", { consistent: true });
      const courses = confirm && await this.listCourses(userId);
      const documents = confirm && await this.listScheduleDocuments(userId, courses);
      const result = apply(draft, courses, documents);
      const pk = `USER#${userId}`;
      const records = [{ ...draftKey(userId, id), type: "mailboxDraft", data: result.draft, expectedData: draft },
        { ...connectionKey(userId, draft.provider), checkOnly: true, expectedData: connection }];
      if (confirm) records.push({ pk, sk: "SCHEDULE#IMPORT", type: "scheduleImportGuard", data: { version: randomUUID() }, ...(guard ? { expectedData: guard } : { createOnly: true }) });
      if (result.newCourse) records.push({ pk, sk: `COURSE#${result.course.id}`, type: "course", data: result.course, createOnly: true });
      records.push(...result.records.map((record) => ({ pk, sk: `COURSE#${record.courseId}#DOC#${record.id}`, type: "document", data: record, ...(result.originals?.find(d => d.id === record.id) ? {expectedData: result.originals.find(d => d.id === record.id)} : {createOnly:true}) })));
      records.push(...(result.deleted || []).map(record => ({pk,sk:`COURSE#${record.courseId}#DOC#${record.id}`,deleteOnly:true,expectedData:record})));
      try { await this.dynamo.transactPut(records); return result; }
      catch (error) { if (!conflict(error)) throw error; }
    }
    throw fail(409, "邮件事项正在更新，请重试。");
  },
  async purgeMailboxDrafts(userId, provider, generation) {
    const matches = row => row?.userId === userId && row.provider === provider && row.generation === generation;
    const tables = ["mailboxDrafts", "mailboxAnalyses"];
    if (!this.dynamo) {
      await this.local.write((state) => {
        let changed = false;
        for (const table of tables) {
          for (const [key, row] of Object.entries(state[table] || {})) {
            if (!matches(row) || key !== `${userId}:${row.id}`) continue;
            delete state[table][key];
            changed = true;
          }
        }
        return changed;
      }, { tables, skipSave: changed => !changed });
      return;
    }
    const pk = `MAILBOX#${userId}`;
    const purgePage = async (prefix, cursor) => {
      for (let attempt = 0; attempt < 6; attempt++) {
        const page = await this.dynamo.queryPage(pk, { prefix, limit: 50, cursor });
        const rows = page.rows.filter(matches);
        if (!rows.length) return page.cursor;
        try {
          await this.dynamo.transactPut(rows.map(row => ({
            pk, sk: `${prefix}${row.id}`, deleteOnly: true, expectedData: row
          })));
          return page.cursor;
        } catch (error) {
          // A second unlink may have cleared this page. Read it again rather
          // than deleting data that no longer matches the reviewed generation.
          if (!conflict(error)) throw error;
        }
      }
      throw fail(409, "邮件事项正在更新，请重试。");
    };
    for (const prefix of ["DRAFT#", "ANALYZED#"]) {
      let cursor;
      do { cursor = await purgePage(prefix, cursor); } while (cursor);
    }
  }
};
