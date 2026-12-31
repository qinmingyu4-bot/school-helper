"use strict";

const fs = require("fs/promises");
const path = require("path");
const { randomUUID } = require("crypto");
const cleanup = require("../file-cleanup");
const { isDeepStrictEqual } = require("node:util");

module.exports = {
  async listOfficeProjects(userId) {
    return this.dynamo ? this.dynamo.query(`USER#${userId}`, "OFFICE#")
      : this.local.read((state) => Object.values(state.officeProjects || {}).filter((item) => item.userId === userId));
  },

  async getOfficeProject(userId, id) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `OFFICE#${id}`, { consistent: true });
    return this.local.read((state) => { const item = state.officeProjects?.[id]; return item?.userId === userId ? item : null; });
  },

  async saveOfficeProject(record, expected) {
    if (this.dynamo) {
      try {
        await this.dynamo.transactPut([{ pk: `USER#${record.userId}`, sk: `OFFICE#${record.id}`, type: "officeProject", data: record,
          ...(expected ? { expectedData: expected } : { createOnly: true }) }]);
      } catch (error) {
        if (/TransactionCanceled|ConditionalCheckFailed/.test(String(error.message || error))) throw Object.assign(new Error("作品已在另一处更新。请另存副本，避免覆盖。"), { statusCode: 409 });
        throw error;
      }
      return record;
    }
    return this.local.write((state) => {
      state.officeProjects ||= {};
      const existing = state.officeProjects[record.id];
      if (existing && existing.userId !== record.userId) throw Object.assign(new Error("作品不存在。"), { statusCode: 404 });
      if (JSON.stringify(existing || null) !== JSON.stringify(expected || null)) throw Object.assign(new Error("作品已在另一处更新。请另存副本，避免覆盖。"), { statusCode: 409 });
      state.officeProjects[record.id] = record;
      return record;
    }, { batch: true, tables: ["officeProjects"] });
  },

  async saveCreativeJob(record, { expected } = {}) {
    if (this.dynamo && expected) {
      await this.dynamo.transactPut([{ pk: "USER#" + record.userId, sk: "CREATIVE#" + record.id,
        type: "creativeJob", data: record, expectedData: expected }]);
      return record;
    }
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `CREATIVE#${record.id}`, "creativeJob", record);
    return this.local.write((state) => {
      state.creativeJobs ||= {};
      const previous = state.creativeJobs[record.id];
      if ((expected && !isDeepStrictEqual(previous, expected)) ||
          (previous && (previous.userId !== record.userId || previous.id !== record.id))) {
        throw Object.assign(new Error("Creative job conflict."), { statusCode: 409 });
      }
      if (isDeepStrictEqual(previous, record)) return null;
      state.creativeJobs[record.id] = structuredClone(record);
      return record;
    }, { tables: ["creativeJobs"], skipSave: value => !value }).then(() => record);
  },

  async claimCreativeQuota(userId) {
    const timestamp = Date.now();
    const next = (existing) => {
      const timestamps = (existing?.timestamps || []).filter((value) => timestamp - value < 3600000);
      if (timestamps.length >= 10) throw Object.assign(new Error("每小时最多提交 10 个生成任务。"), { statusCode: 429 });
      return { userId, timestamps: [...timestamps, timestamp] };
    };
    if (!this.dynamo) return this.local.write((state) => {
      state.creativeQuota ||= {};
      state.creativeQuota[userId] = next(state.creativeQuota[userId]);
    }, { tables: ["creativeQuota"] });
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await this.dynamo.get(`USER#${userId}`, "CREATIVE_QUOTA");
      const record = next(existing);
      try {
        await this.dynamo.transactPut([{ pk: `USER#${userId}`, sk: "CREATIVE_QUOTA", type: "creativeQuota", data: record, ...(existing ? { expectedData: existing } : { createOnly: true }) }]);
        return;
      } catch (error) {
        if (error.code !== "TransactionCanceledException" || error.cancellationReasons?.[0]?.Code !== "ConditionalCheckFailed") throw error;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
    throw Object.assign(new Error("生成请求较多，请稍后再试。"), { statusCode: 429 });
  },

  async getCreativeJob(userId, id) {
    const record = this.dynamo
      ? await this.dynamo.get(`USER#${userId}`, `CREATIVE#${id}`, { consistent: true })
      : await this.local.read(state => state.creativeJobs?.[id]);
    return record?.id === id && record.userId === userId ? record : null;
  },

  async listCreativeJobs(userId) {
    // Reconciliation may issue a refund. Match the storage key as well as the embedded owner.
    const owned = job => job?.userId === userId && typeof job.id === "string" && job.id.length > 0;
    const records = this.dynamo ? (await this.dynamo.query(`USER#${userId}`, "CREATIVE#", {
      keyMatch: row => row.pk === `USER#${userId}` && owned(row.data) && row.sk === `CREATIVE#${row.data.id}`
    })).filter(owned) : await this.local.read(({ creativeJobs = {} }) =>
      Object.values(creativeJobs).filter(job => owned(job) && creativeJobs[job.id] === job));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
  },

  async resumeFileCleanup() {
    if (!this.dynamo) await cleanup.resume(this.local);
  },

  async deleteCreativeJob(userId, id) {
    if (this.dynamo) {
      const job = await this.getCreativeJob(userId, id);
      if (!job) return;
      await this.dynamo.transactPut([{ pk: "USER#" + userId, sk: "CREATIVE#" + id, deleteOnly: true, expectedData: job }]);
      if (!await this.getCreativeJob(userId, id)) await this.deleteCreativeFiles(userId, id);
      return;
    }
    const token = await this.local.write(state => {
      const job = state.creativeJobs?.[id];
      if (job?.userId !== userId || job.id !== id) return;
      cleanup.checkJobKeys(state, userId, id);
      this.creativeFileDirectory(userId, id);
      const ids = [];
      for (const [key, row] of Object.entries(state.materials || {})) {
        if (row.userId !== userId || row.courseId !== "_creative" || !row.id.startsWith(id + "#")) continue;
        if (key !== userId + "#_creative#" + row.id) throw Error("Material owner mismatch.");
        ids.push(row.id);
        delete state.materials[key];
      }
      delete state.creativeJobs[id];
      return cleanup.stage(state, userId, "_creative", ids, id);
    }, { tables: ["creativeJobs","materials","pendingFileDeletes"], skipSave: key => !key });
    if (token) await cleanup.resume(this.local, token);
  },

  creativeFileDirectory(userId, jobId) {
    return cleanup.creativeDirectory(this.local.file, userId, jobId);
  },

  async saveCreativeFile(userId, jobId, fileId, bytes) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) return this.writeMaterial(userId, "_creative", `${jobId}#${fileId}`, { base64: bytes.toString("base64") });
    const directory = this.creativeFileDirectory(userId, jobId);
    await this.local.write(async state => {
      for (const [key, row] of Object.entries(state.pendingFileDeletes || {})) {
        if (row.userId === userId && row.jobId === jobId && !this.local.writer.completedFileDeletes.has(key)) {
          throw Object.assign(Error("Creative cleanup pending."), { statusCode: 409 });
        }
      }
      const target = path.join(directory, fileId);
      await require("../material-files").checkDirectory(path.dirname(this.local.file), directory);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = target + "." + randomUUID() + ".tmp";
      try {
        await fs.writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
        const publish = () => fs.rename(temporary, target);
        if (this.local.journal) {
          const name = path.relative(path.join(path.dirname(this.local.file), "creative-files"), target);
          await this.local.journal.creative(name, bytes, publish);
        } else await publish();
      } finally { await fs.unlink(temporary).catch(() => {}); }
    }, { tables: ["pendingFileDeletes"], skipSave: () => true });
  },

  async readCreativeFile(userId, jobId, fileId) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) {
      const material = await this.readMaterial(userId, "_creative", `${jobId}#${fileId}`);
      return material?.base64 ? Buffer.from(material.base64, "base64") : null;
    }
    try { return await fs.readFile(path.join(this.creativeFileDirectory(userId, jobId), fileId)); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const legacy = await this.readMaterial(userId, "_creative", `${jobId}#${fileId}`);
      return legacy?.base64 ? Buffer.from(legacy.base64, "base64") : null;
    }
  },

  async deleteCreativeFiles(userId, jobId) {
    if (this.dynamo) return this.deleteMaterials(userId, "_creative", `${jobId}#`);
    await this.local.write(async state => {
      cleanup.checkJobKeys(state, userId, jobId);
      if (state.creativeJobs?.[jobId]?.status === "ready") throw Error("Creative files still in use.");
      await cleanup.removeJob(this.local.file, userId, jobId, this.local.journal);
    }, { tables: ["creativeJobs"], skipSave: () => true });
    await this.deleteMaterials(userId, "_creative", `${jobId}#`);
  },
};
