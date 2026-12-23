"use strict";

const { DynamoStore } = require("./aws-dynamodb");
const { LocalStore } = require("./local-store");

class StudyBridgeDatabase {
  constructor() {
    this.mode = process.env.STUDYBRIDGE_DB || "local";
    this.local = new LocalStore(process.env.LOCAL_DB_FILE);
    this.dynamo = this.mode === "dynamodb" ? new DynamoStore() : null;
  }
}

// All store methods run on the same database instance. In particular, there
// must be exactly one local write queue, including for cross-domain operations.
const stores = [
  require("./stores/releases"),
  require("./stores/identity"),
  require("./stores/invitations"),
  require("./stores/sessions"),
  require("./stores/usage"),
  require("./stores/courses"),
  require("./stores/documents"),
  require("./stores/schedule"),
  require("./stores/materials"),
  require("./stores/classmates"),
  require("./stores/conversations"),
  require("./stores/workspace")
];

for (const store of stores) {
  for (const [name, value] of Object.entries(store)) {
    if (Object.hasOwn(StudyBridgeDatabase.prototype, name)) throw new Error("Duplicate database method: " + name);
    // Preserve the non-enumerable, writable descriptors of the original class.
    Object.defineProperty(StudyBridgeDatabase.prototype, name, { value, configurable: true, writable: true });
  }
}

// Existing extension methods keep their original registration order and descriptors.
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
