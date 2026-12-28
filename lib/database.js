"use strict";

const { DynamoStore } = require("./aws-dynamodb");
const { LocalStore } = require("./local-store");
const materialCommit = require("./material-commit");
const chatWrite = require("./chat-write-store");
const { decodeMaterial } = require("./repositories/records");

class StudyBridgeDatabase {
  constructor() {
    this.mode = process.env.STUDYBRIDGE_DB || "local";
    this.local = new LocalStore(process.env.LOCAL_DB_FILE);
    this.dynamo = this.mode === "dynamodb" ? new DynamoStore() : null;
  }

  // Keep material commit and read compatibility checks on the public facade.
  async writeMaterial(userId, courseId, id, value, { concurrency = 1, documentWrites = [], sourceDocument, jobGuard, batch } = {}) {
    const materials = [{ id, value, concurrency }];
    if (jobGuard) return chatWrite.saveStudyMaterial(this, userId, courseId, materials, jobGuard, batch);
    if (!this.dynamo) return materialCommit.saveLocal(this.local, userId, courseId, materials, state => {
      if (sourceDocument) {
        const current = state.documents[sourceDocument.id];
        if (current?.id !== sourceDocument.id || current.userId !== userId || current.courseId !== courseId || current.updatedAt !== sourceDocument.updatedAt) {
          throw new Error("Source changed during indexing.");
        }
      }
    }, { materialOnly: true, checkSource: !!sourceDocument });
    const writes = [...documentWrites];
    if (sourceDocument) writes.push({ pk: `USER#${userId}`, sk: `COURSE#${courseId}#DOC#${sourceDocument.id}`,
      expectedData: sourceDocument.materialStored ? { ...sourceDocument, text: "" } : sourceDocument, checkOnly: true });
    return materialCommit.saveCloud(this.dynamo, userId, courseId, materials, writes);
  }

  async readMaterial(userId, courseId, id) {
    if (!this.dynamo) {
      const record = await this.local.read(state => materialCommit.localRecord(state, userId, courseId, id));
      if (!record) return null;
      if (record.file) return require("./material-files").read(this.local.file, userId, courseId, id, record.file);
      return record.value ?? null;
    }
    const pk = `MATERIAL#${userId}#${courseId}`;
    const manifest = await this.dynamo.get(pk, `${id}#META`, { consistent: true });
    if (!manifest) throw Object.assign(new Error("Saved material is missing. Please upload it again."), { materialIssue: "missing" });
    const parts = await this.dynamo.query(pk, `${id}#PART#${manifest.revision}#`);
    // Tag only a bad document. Database reads above must retain their failure semantics.
    try { return decodeMaterial(manifest, parts); }
    catch (error) { throw Object.assign(error, { materialIssue: "corrupt" }); }
  }
}

// Repositories contribute methods only. All of them use the same store,
// writer queue and transaction boundaries through the database instance.
for (const repository of [
  require("./repositories/releases"),
  require("./repositories/identity"),
  require("./repositories/invitations"),
  require("./repositories/sessions"),
  require("./repositories/usage"),
  require("./repositories/courses"),
  require("./repositories/documents"),
  require("./repositories/attachments"),
  require("./repositories/classmates"),
  require("./repositories/conversations"),
  require("./repositories/workspace")
]) {
  for (const [name, value] of Object.entries(repository)) {
    if (Object.hasOwn(StudyBridgeDatabase.prototype, name)) throw new Error("Duplicate database method: " + name);
    Object.defineProperty(StudyBridgeDatabase.prototype, name, { value, writable: true, configurable: true });
  }
}

// Preserve the original extension order and enumerable descriptors.
Object.assign(StudyBridgeDatabase.prototype, require("./course-removal"));
Object.assign(StudyBridgeDatabase.prototype, require("./schedule-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./community-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./classmate-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./direct-message-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./mailbox-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./study-job-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./learning-loop-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./billing-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./push-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./ai-usage-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./grade-planner-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./ai-cost-store"));
Object.assign(StudyBridgeDatabase.prototype, require("./calendar-refresh-store"));

module.exports = { StudyBridgeDatabase };
