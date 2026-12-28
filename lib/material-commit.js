"use strict";
const { randomUUID } = require("node:crypto");
const files = require("./material-files");

function localRecord(state, userId, courseId, id) {
  const saved = state.materials?.[`${userId}#${courseId}#${id}`];
  if (saved && (saved.id !== id || saved.userId !== userId || saved.courseId !== courseId)) {
    throw Error("Material owner mismatch.");
  }
  return saved;
}

// A file becomes visible only when its reference and the owning record are
// saved together. Failed commits must not remove files another writer kept.
async function saveLocal(local, userId, courseId, materials, change, { materialOnly = false, checkSource = false } = {}) {
  const staged = [];
  // Only standalone material writes may elide a save. Job and message
  // callbacks can update other tables even when every file is unchanged.
  const options = materialOnly ? { tables: checkSource ? ["materials","documents"] : ["materials"],
    skipSave: () => !staged.length } : {};
  try {
    return await local.write(async state => {
      const result = change(state);
      for (const { id, value } of materials) {
        const key = `${userId}#${courseId}#${id}`;
        const saved = localRecord(state, userId, courseId, id);
        if (materialOnly && await files.identical(local.file, userId, courseId, id, saved?.file, value)) continue;
        staged.push({ key, id });
        const file = await files.write(local.file, userId, courseId, id, value);
        (state.materials ||= {})[key] = { userId, courseId, id, file };
      }
      return result;
    }, options);
  } catch (error) {
    if (staged.length) await local.write(async state => {
      for (const { key, id } of staged) {
        if (!state.materials?.[key]) await files.remove(local.file, userId, courseId, id);
      }
    }, { tables: ["materials"], skipSave: () => true }).catch(() => console.warn("Unreferenced material cleanup deferred."));
    throw error;
  }
}

// Parts use a fresh revision, never the active manifest's revision. Only
// publish their pointers after all parts are durable and owner checks pass.
async function saveCloud(store, userId, courseId, materials, writes = []) {
  const pk = `MATERIAL#${userId}#${courseId}`, keys = [], manifests = [];
  let publishing = false;
  try {
    for (const { id, value, concurrency = 1 } of materials) {
      const serialized = JSON.stringify(value), revision = randomUUID();
      const count = Math.ceil(serialized.length / 60000);
      for (let start = 0; start < count; start += concurrency) {
        const batch = Array.from({ length: Math.min(concurrency, count - start) }, async (_, offset) => {
          const index = start + offset, text = serialized.slice(index * 60000, (index + 1) * 60000);
          const sk = `${id}#PART#${revision}#${String(index).padStart(6, "0")}`;
          keys.push(sk);
          await store.put(pk, sk, "materialPart", { sk, index, text });
        });
        const failed = (await Promise.allSettled(batch)).find(r => r.status === "rejected");
        if (failed) throw failed.reason;
      }
      const sk = `${id}#META`;
      manifests.push({ pk, sk, type: "material", data: { sk, id, revision, count, bytes: Buffer.byteLength(serialized) } });
    }
    publishing = true;
    if (writes.length) return await store.transactPut([...writes, ...manifests]);
    const { sk, type, data } = manifests[0];
    return await store.put(pk, sk, type, data);
  } catch (error) {
    // A transport failure after dispatch can mean success. Never delete
    // referenced data based on a missing response.
    const rejected = ["TransactionCanceledException", "TransactionConflictException",
      "ValidationException", "AccessDeniedException"].includes(error.code);
    if (!publishing || rejected) {
      for (const sk of keys) await store.delete(pk, sk).catch(() => console.warn("Unpublished material cleanup deferred."));
    }
    throw error;
  }
}

module.exports = { localRecord, saveLocal, saveCloud };
