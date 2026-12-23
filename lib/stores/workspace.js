"use strict";

const fs = require("fs/promises");
const path = require("path");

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
    });
  },

  async saveCreativeJob(record) {
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `CREATIVE#${record.id}`, "creativeJob", record);
    return this.local.write((state) => {
      state.creativeJobs ||= {};
      state.creativeJobs[record.id] = record;
      return record;
    });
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
    });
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
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `CREATIVE#${id}`);
    return this.local.read((state) => {
      const record = state.creativeJobs?.[id];
      return record?.userId === userId ? record : null;
    });
  },

  async listCreativeJobs(userId) {
    const records = this.dynamo ? await this.dynamo.query(`USER#${userId}`, "CREATIVE#")
      : await this.local.read((state) => Object.values(state.creativeJobs || {}).filter((record) => record.userId === userId));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
  },

  async deleteCreativeJob(userId, id) {
    await this.deleteCreativeFiles(userId, id);
    if (this.dynamo) return this.dynamo.delete(`USER#${userId}`, `CREATIVE#${id}`);
    return this.local.write((state) => { if (state.creativeJobs?.[id]?.userId === userId) delete state.creativeJobs[id]; });
  },

  creativeFileDirectory(userId, jobId) {
    if (!/^[\w-]{1,100}$/.test(jobId)) throw new Error("Invalid creative job ID.");
    const owner = require("node:crypto").createHash("sha256").update(String(userId)).digest("hex");
    const root = path.resolve(path.dirname(this.local.file), "creative-files");
    const directory = path.resolve(root, owner, jobId);
    if (!directory.startsWith(root + path.sep)) throw new Error("Invalid creative file path.");
    return directory;
  },

  async saveCreativeFile(userId, jobId, fileId, bytes) {
    if (!/^[\w-]{1,100}$/.test(fileId)) throw new Error("Invalid creative file ID.");
    if (this.dynamo) return this.writeMaterial(userId, "_creative", `${jobId}#${fileId}`, { base64: bytes.toString("base64") });
    const directory = this.creativeFileDirectory(userId, jobId);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(directory, fileId), bytes, { mode: 0o600 });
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
    // The resolved directory is checked against the private storage root before removal.
    await fs.rm(this.creativeFileDirectory(userId, jobId), { recursive: true, force: true });
    await this.deleteMaterials(userId, "_creative", `${jobId}#`);
  }
};
