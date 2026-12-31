const trace = require("./request-trace");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

// Stored values are JSON data. Copy mutable containers while sharing immutable
// strings, including large encoded uploads, instead of copying their bytes.
function draftOf(value) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(draftOf);
  const copy = {};
  for (const key of Object.keys(value)) {
    const item = draftOf(value[key]);
    if (key === "__proto__") {
      Object.defineProperty(copy, key, { value: item, enumerable: true, writable: true, configurable: true });
    } else copy[key] = item;
  }
  return copy;
}

// A process may open several handles for the same file. Share the ordering
// and invalidation signal, not cached data. New handles still read the disk.
// External processes must continue to obey the single-writer deployment rule.
const writers = new Map();
const released = new FinalizationRegistry(({ file, ref }) => {
  if (writers.get(file) === ref) writers.delete(file);
});

function writerFor(file) {
  const current = writers.get(file)?.deref();
  if (current) return current;
  const writer = { completedFileDeletes: new Set(), pending: Promise.resolve(), revision: 0, saveFailures: 0, lastSaveFailed: false };
  const ref = new WeakRef(writer);
  writers.set(file, ref);
  released.register(writer, { file, ref });
  return writer;
}

class LocalStore {
  #enqueue;
  constructor(file, { writeMode = process.env.LOCAL_DB_WRITE_MODE || "grouped" } = {}) {
    if (writeMode !== "grouped" && writeMode !== "serial") throw Error("Invalid LOCAL_DB_WRITE_MODE");
    // Recovery is a startup decision. Serial mode must boot even if the
    // optional grouping module cannot load. Never switch a live writer.
    if (writeMode === "grouped") {
      this.#enqueue = require("./local-write-group").enqueue;
      if (typeof this.#enqueue !== "function") throw Error("Local write group unavailable");
    }
    this.file = file || ".data/studybridge.json";
  }

  set file(value) {
    const file = path.resolve(value);
    if (file === this.file) return;
    if (this.loading || this.writing) throw Error("Cannot change an active database path");
    this.filename = file;
    this.writer = writerFor(file);
    this.state = null;
    this.loading = null;
    this.writing = 0;
  }

  get writeMode() { return this.#enqueue ? "grouped" : "serial"; }
  get file() { return this.filename; }
  get journal() { return this.writer.journal; }
  set journal(value) { this.writer.journal = value; }
  get pending() { return this.writer.pending; }
  get lastSaveFailed() { return this.writer.lastSaveFailed || Boolean(this.journal?.failed); }
  get saveFailures() { return this.writer.saveFailures; }

  async load() {
    if (this.state && this.revision === this.writer.revision) return this.state;
    if (this.loading) return this.loading;
    this.loading = this.loadCurrent();
    try { return await this.loading; } finally { this.loading = null; }
  }

  async loadCurrent() {
    // A rename from another handle can overtake a slow initial read.
    do {
      const revision = this.writer.revision;
      const state = await this.loadFile();
      if (revision !== this.writer.revision) continue;
      this.revision = revision;
      this.state = state;
      return state;
    } while (true);
  }

  async loadFile() {
    let state;
    try {
      state = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.journal?.verifyDatabase(state);
    }
    catch (error) {
      if (error.code !== "ENOENT" || this.journal) throw error;
      state = { emailIndex: {}, users: {}, sessions: {}, courses: {}, documents: {}, messages: {}, invites: {}, authCodes: {},
        communityPosts: {}, classmates: {}, classmateRequests: {}, directMessages: {} };
    }
    for (const key of ["invites", "authCodes", "communityPosts", "classmates", "classmateRequests", "directMessages"]) state[key] ||= {};
    return state;
  }

  async save(state = this.state) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporaryFile = `${this.file}.${randomUUID()}.tmp`;
    try {
      const body = this.journal ? Buffer.from(JSON.stringify(state)) : JSON.stringify(state);
      await fs.writeFile(temporaryFile, body, { flag: "wx", mode: 0o600, flush: Boolean(this.journal) });
      const publish = () => fs.rename(temporaryFile, this.file);
      if (this.journal) await this.journal.database(body, publish, state);
      else await publish();
    } catch (error) {
      if (error.code !== "EEXIST") await fs.unlink(temporaryFile).catch(() => {});
      throw error;
    }
  }

  async publish(next) {
    // Acknowledge completed deletes on the next real commit, without a
    // second whole-database save. Until then a restart can safely replay.
    const done = this.writer.completedFileDeletes;
    if (done.size && next.pendingFileDeletes) {
      next = { ...next, pendingFileDeletes: { ...next.pendingFileDeletes } };
      for (const key of done) delete next.pendingFileDeletes[key];
      if (!Object.keys(next.pendingFileDeletes).length) delete next.pendingFileDeletes;
    }
    try { await this.save(next); }
    catch (error) {
      this.writer.saveFailures++;
      this.writer.lastSaveFailed = true;
      throw error;
    }
    done.clear();
    this.writer.lastSaveFailed = false;
    this.revision = ++this.writer.revision;
    this.state = next;
  }

  async waitForCommit(commit) {
    const saved = trace.timer("save");
    await commit;
    saved?.();
  }

  async prepare(current, mutator, { tables, skipSave, batch, replaceRows }) {
    // Only audited whole-row replacements can share existing records. These
    // writers never mutate nested values or hand them to external callbacks.
    const copy = key => key === replaceRows ? { ...current[key] } : draftOf(current[key]);
    const draft = tables
      ? Object.fromEntries(tables.filter(key => Object.hasOwn(current, key)).map(key => [key, copy(key)]))
      : draftOf(current);
    let result = mutator(draft);
    if (batch && typeof result?.then === "function") {
      Promise.resolve(result).catch(() => {});
      throw Error("Grouped local writes require a synchronous mutator");
    }
    if (!batch) result = await result;
    if (skipSave?.(result)) return { result };
    if (tables) {
      if (Object.keys(draft).some(key => !tables.includes(key))) throw Error("Unexpected table in local write");
      const next = { ...current, ...draft };
      for (const key of tables) if (!Object.hasOwn(draft, key)) delete next[key];
      return { result, next };
    }
    return { result, next: draft };
  }

  async write(mutator, options = {}) {
    const queuedAt = performance.now();
    this.writing++;
    try {
      if (this.#enqueue && options.batch) {
        return await this.#enqueue(this, mutator, options, queuedAt);
      }
      // Serial writes depend only on the file's completion promise. A failed
      // caller keeps its error. Later writers re-read the last good revision.
      const writer = this.writer;
      writer.open = null;
      const operation = writer.pending.then(() => trace.storage(async () => {
        const change = await this.prepare(await this.load(), mutator, options);
        if (change.next) await this.waitForCommit(this.publish(change.next));
        return change.result;
      }, queuedAt));
      writer.pending = operation.catch(() => {});
      return await operation;
    } finally { this.writing--; }
  }

  async read(selector) {
    return trace.storage(async () => selector(await this.load()), undefined, "localRead");
  }
}

module.exports = { LocalStore };
