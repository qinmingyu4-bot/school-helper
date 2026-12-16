"use strict";
const chatWrite = require("./chat-write-store");
const materialCommit = require("./material-commit");
const { randomUUID } = require("node:crypto");
const conflict = () => Object.assign(new Error("Study task changed; retry."), { statusCode: 409, code: "StudyConflict" });
const { isActiveStudyJob: active } = require("./study-job-status");
const record = (job) => ({ pk: `USER#${job.userId}`, sk: `COURSE#${job.courseId}#STUDYJOB#${job.id}`, type: "studyJob", data: job });
const queueRecord = (job) => ({ pk: "STUDY_QUEUE", sk: `JOB#${job.id}`, type: "studyQueue", data: { userId: job.userId, courseId: job.courseId, id: job.id, active: active(job), createdAt: job.createdAt } });

// Only new requests, retries and newly linked request IDs need admission.
// Worker progress continues to use the individual job's revision.
function admission(old, next) {
  if (active(next) && !active(old || {})) return { key: next.id, retry: Boolean(old) };
  if ((next.requestAliases?.length || 0) > (old?.requestAliases?.length || 0)) return { key: next.requestAliases.at(-1) };
}
function checkAdmission(jobs, next, claim, overlaps) {
  for (const job of jobs) {
    if (job.id === next.id || job.userId !== next.userId || job.courseId !== next.courseId || job.conversationId !== next.conversationId) continue;
    if (job.id === claim.key || job.requestAliases?.includes(claim.key)) throw conflict();
    if (claim.key !== next.id || (!active(job) && !overlaps?.(job))) continue;
    if (claim.retry) throw Object.assign(new Error("当前对话的整套题仍在处理中，可以先停止该任务。"), { statusCode: 409 });
    throw conflict();
  }
}

module.exports = {
  async pruneMaterialRevisions(userId, courseId, prefix, keep) {
    const ids = this.dynamo
      ? (await this.dynamo.query(`MATERIAL#${userId}#${courseId}`, prefix)).filter((item) => item.sk.endsWith("#META")).map((item) => item.id)
      : await this.local.read((state) => Object.values(state.materials || {}).filter((item) => item.userId === userId && item.courseId === courseId && item.id.startsWith(prefix)).map((item) => item.id));
    for (const id of ids) if (id !== keep) await this.deleteMaterials(userId, courseId, id + "#");
  },
  async saveStudyMessage(message, options) {
    return chatWrite.saveMessage(this, { ...message, kind: "message" },
      { ...options, courseGuard: { id: message.courseId } });
  },
  async getStudyJob(userId, courseId, id) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#STUDYJOB#${id}`, { consistent: true });
    return this.local.read((state) => { const job = state.studyJobs?.[id]; return job?.userId === userId && job.courseId === courseId ? job : null; });
  },
  async saveStudyJob(job, revision = null, overlaps = null, { courseGuard, input } = {}) {
    const next = { ...job, kind: "studyJob", revision: (revision ?? 0) + 1, updatedAt: new Date().toISOString() };
    const materials = input ? [{ id: job.acceptRef, value: input }] : [];
    const guarded = courseGuard || (job.requestId && active(next));
    if (!this.dynamo) return materialCommit.saveLocal(this.local, job.userId, job.courseId, materials, state => {
      if (guarded) chatWrite.checkLocalParents(state, job);
      state.studyJobs ||= {};
      const old = state.studyJobs[job.id];
      if (old && (old.userId !== job.userId || old.courseId !== job.courseId || old.conversationId !== job.conversationId)) throw conflict();
      if (revision === null ? Boolean(old) : old?.revision !== revision) throw conflict();
      const claim = admission(old, next);
      if (claim) checkAdmission(Object.values(state.studyJobs), next, claim, overlaps);
      state.studyJobs[job.id] = next;
      return next;
    });
    const old = await this.getStudyJob(job.userId, job.courseId, job.id);
    if (old && old.conversationId !== job.conversationId) throw conflict();
    if (revision === null ? Boolean(old) : old?.revision !== revision) throw conflict();
    const writes = [{ ...record(next), ...(old ? { expectedData: old } : { createOnly: true }) },
      active(next) ? queueRecord(next) : { pk: "STUDY_QUEUE", sk: `JOB#${next.id}`, deleteOnly: true }];
    const claim = admission(old, next);
    if (claim) {
      // Read the fence BEFORE listing jobs, including jobs created by older versions.
      // A competing admission invalidates this transaction, even with a different job ID.
      const pk = `MATERIAL#${job.userId}#${job.courseId}`, sk = `STUDYADMIT#${encodeURIComponent(job.conversationId)}#`;
      const previous = await this.dynamo.get(pk, sk, { consistent: true });
      checkAdmission(await this.listStudyJobs(job.userId, job.courseId, job.conversationId), next, claim, overlaps);
      writes.push({ pk, sk, type: "studyAdmission", data: { sk, version: randomUUID() },
        ...(previous ? { expectedData: previous } : { createOnly: true }) });
    }
    if (guarded) writes.push(...await chatWrite.studyParentChecks(this.dynamo, job));
    try { await materialCommit.saveCloud(this.dynamo, job.userId, job.courseId, materials, writes); }
    catch (error) { if (error.code === "TransactionCanceledException") throw conflict(); throw error; }
    return next;
  },
  async updateStudyJob(userId, courseId, id, change) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const old = await this.getStudyJob(userId, courseId, id);
      if (!old) return null;
      const next = await change(structuredClone(old));
      if (!next) return old;
      try { return await this.saveStudyJob(next, old.revision); }
      catch (error) { if (error.code !== "StudyConflict" || attempt === 7) throw error; }
    }
  },
  async listStudyJobs(userId, courseId, conversationId) {
    const jobs = this.dynamo ? await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}#STUDYJOB#`)
      : await this.local.read((state) => Object.values(state.studyJobs || {}).filter((job) => job.userId === userId && job.courseId === courseId));
    return jobs.filter((job) => job.conversationId === conversationId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async pendingStudyJobs() {
    if (!this.dynamo) return this.local.read((state) => Object.values(state.studyJobs || {}).filter(active));
    const references = (await this.dynamo.query("STUDY_QUEUE", "JOB#")).filter((item) => item.active);
    const jobs = [];
    for (const ref of references) { const job = await this.getStudyJob(ref.userId, ref.courseId, ref.id); if (job && active(job)) jobs.push(job); }
    return jobs;
  },
  async studySlot(slot, token, expiresAt, acquire = false) {
    if (!Number.isInteger(slot) || slot < 0 || slot > 1) throw new Error("Invalid study slot.");
    const next = { token, expiresAt };
    if (!this.dynamo) return this.local.write((state) => {
      state.studySlots ||= {};
      const old = state.studySlots[slot];
      if (acquire ? old?.expiresAt > Date.now() : old?.token !== token) return false;
      state.studySlots[slot] = next;
      return true;
    }, { skipSave: (changed) => !changed });
    const pk = "STUDY_QUEUE", sk = `SLOT#${slot}`, old = await this.dynamo.get(pk, sk, { consistent: true });
    if (acquire ? old?.expiresAt > Date.now() : old?.token !== token) return false;
    try { await this.dynamo.transactPut([{ pk, sk, type: "studySlot", data: next, ...(old ? { expectedData: old } : { createOnly: true }) }]); return true; }
    catch (error) { if (error.code === "TransactionCanceledException") return false; throw error; }
  },
  async compactStudyMaterials() {
    if (this.dynamo) return;
    const records = await this.local.read((state) => Object.values(state.materials || {}).filter((item) => !item.file && /^(CHAT#|DOCFILE#)/.test(item.id)).map(({ userId, courseId, id }) => ({ userId, courseId, id })));
    const files = require("./material-files");
    for (const { userId, courseId, id } of records) {
      const key = `${userId}#${courseId}#${id}`;
      const old = await this.local.read((state) => state.materials?.[key]);
      if (!old || old.file) continue;
      const digest = files.hash(JSON.stringify(old.value));
      const file = await files.write(this.local.file, userId, courseId, id, old.value);
      await files.read(this.local.file, userId, courseId, id, file);
      await this.local.write((state) => {
        const current = state.materials?.[key];
        if (current && !current.file && files.hash(JSON.stringify(current.value)) === digest) state.materials[key] = { userId, courseId, id, file };
      });
    }
  }
};
