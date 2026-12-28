"use strict";
const { createHash, randomUUID } = require("node:crypto");

// Keep the old input key so a drained worker can be rolled back independently.
// Never weaken the key to match a changed prompt, visual or thinking effort.
function inputKey(prompt, effort, files) {
  const hash = createHash("sha256").update(JSON.stringify([prompt, effort]));
  for (const file of files) hash.update(JSON.stringify(file));
  return hash.digest("hex");
}
const base = (job, batch) => `STUDYRESULT#${job.id}#draft#${batch.id}`;
const digest = (job, batch, revisions, key, raw) => createHash("sha256")
  .update(JSON.stringify([job.userId, job.courseId, job.conversationId, job.id, batch.id,
    batch.questionIds, revisions, key, raw])).digest("hex");

function scoped(job, batch, ref) {
  const prefix = base(job, batch);
  if (typeof ref !== "string") return false;
  return ref === prefix || (ref.startsWith(prefix + ":") && /^[0-9a-f-]{36}$/.test(ref.slice(prefix.length + 1)));
}

async function discard(db, job, batch, ref) {
  if (ref && scoped(job, batch, ref)) {
    // Only this private revision. A concurrent retry owns a different UUID.
    await db.deleteMaterials(job.userId, job.courseId, ref + "#").catch(() => {});
  }
}

async function read(db, job, batch, revisions, key) {
  const ref = batch.draft;
  if (!scoped(job, batch, ref)) return null;
  let draft;
  try { draft = await db.readMaterial(job.userId, job.courseId, ref); }
  catch (error) {
    if (["missing", "corrupt"].includes(error.materialIssue)) return null;
    throw error; // Preserve the reference on transient storage failures.
  }
  if (draft?.key !== key || typeof draft.raw !== "string") return null;
  if (ref !== base(job, batch) && draft.digest !== digest(job, batch, revisions, key, draft.raw)) return null;
  return draft.raw;
}

function expired(cause) {
  return Object.assign(new Error("Study draft claim expired.", { cause }), { code: "StudyClaimLost", statusCode: 409 });
}

async function save(db, job, batch, revisions, key, raw, signal) {
  const ref = base(job, batch) + ":" + randomUUID();
  try {
    await db.writeMaterial(job.userId, job.courseId, ref, {
      key, raw, digest: digest(job, batch, revisions, key, raw)
    }, { jobGuard: job, batch });
    signal.throwIfAborted();
  } catch (error) {
    if (error.code === "StudyClaimLost") throw expired(error);
    await discard(db, job, batch, ref);
    throw error;
  }
  // Publish the reference only after every part is durable. If the write
  // acknowledgement is lost, the reference may be live: never delete it blindly.
  const saved = await db.updateStudyJob(job.userId, job.courseId, job.id, current => {
    const item = current.batches.find(item => item.id === batch.id);
    if (signal.aborted || current.status !== "running" || item?.status !== "running" || item.token !== batch.token) return null;
    item.draft = ref;
    return current;
  });
  if (saved?.batches.find(item => item.id === batch.id)?.draft !== ref) {
    await discard(db, job, batch, ref);
    throw expired();
  }
  return ref;
}
module.exports = { inputKey, read, save, discard, legacy: (job, batch) => batch.draft === base(job, batch) };
