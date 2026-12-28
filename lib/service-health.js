const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

// Only operational state is exposed: no account data, paths or provider errors.
function workerHealth({ now = Date.now, staleMs = 120000 } = {}) {
  const createdAt = now();
  let lastSuccess = null, lastFailure = null, failed = false;
  return {
    success() { lastSuccess = now(); failed = false; },
    failure() { lastFailure = now(); failed = true; },
    snapshot(enabled) {
      const stale = now() - (lastSuccess ?? createdAt) > staleMs;
      return { enabled, ok: !enabled || (!failed && !stale),
        status: !enabled ? "disabled" : failed ? "failed" : stale ? "stale" : lastSuccess === null ? "starting" : "ok",
        lastSuccess, lastFailure };
    }
  };
}

async function checkDatabase(db) {
  if (db.dynamo) {
    // Uses existing GetItem permission; never creates synthetic application rows.
    await db.dynamo.get("HEALTH", "READINESS", { consistent: true });
    return { ok: true, read: true, write: "not_checked" };
  }
  // Wait on the observed tail only. The existing single-flight probe timeout
  // bounds callers even when the disk works but the writer has stalled.
  await db.local.pending;
  if (db.local.lastSaveFailed) throw Error("Local save failed");
  const state = await db.local.load();
  let handle;
  try {
    handle = await fs.open(db.local.file, "r+");
    if (!(await handle.stat()).size) throw new Error("Empty database");
    await handle.read(Buffer.alloc(1), 0, 1, 0);
  } catch (error) {
    // A fresh installation has no database until its first durable write.
    if (error.code !== "ENOENT" || Object.keys(state.users || {}).length) throw error;
  } finally { await handle?.close(); }
  const directory = path.dirname(db.local.file);
  await fs.mkdir(directory, { recursive: true });
  const probe = path.join(directory, `.health-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(probe, "ready", { flag: "wx", mode: 0o600 });
    if (await fs.readFile(probe, "utf8") !== "ready") throw new Error("Storage probe mismatch");
  } finally { await fs.unlink(probe).catch((error) => { if (error.code !== "ENOENT") throw error; }); }
  return { ok: true, read: true, write: true };
}

function createServiceHealth({ db, workers = () => ({}), probe = () => checkDatabase(db), now = Date.now, cacheMs = 30000, timeoutMs = 3000 }) {
  let pending, cached, checkedTail, expires = 0;
  async function database() {
    const local = db.dynamo ? null : db.local;
    if (local?.lastSaveFailed) {
      cached = null;
      return { ok: false, status: "unavailable" };
    }
    const tail = local?.pending;
    const fresh = cached && now() < expires;
    if (fresh && (!cached.ok || tail === checkedTail)) return cached;
    if (!pending) {
      // A cached disk check says nothing about a writer queued afterwards.
      // Share a bounded wait for that tail without renewing the disk cache.
      const reuse = fresh && cached;
      const check = reuse ? Promise.resolve(tail).then(() => reuse) : Promise.resolve().then(probe);
      pending = check.catch(() => ({ ok: false, status: "unavailable" })).then(value => {
        if (local?.lastSaveFailed) {
          cached = null;
          return { ok: false, status: "unavailable" };
        }
        if (!reuse) {
          cached = value;
          expires = now() + cacheMs;
        }
        if (value.ok) checkedTail = tail;
        return value;
      }).finally(() => { pending = null; });
    }
    // A stuck check stays single-flight; timed-out callers cannot start more probes.
    let timer;
    try {
      return await Promise.race([pending, new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, status: "timeout" }), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  return async () => {
    const storage = await database(), background = workers();
    return { ok: storage.ok && Object.values(background).every((worker) => worker.ok),
      db: db.mode || (db.dynamo ? "dynamodb" : "local"), database: storage, workers: background };
  };
}
module.exports = { workerHealth, checkDatabase, createServiceHealth };
