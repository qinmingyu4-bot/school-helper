"use strict";
const crypto = require("node:crypto");
const { renderSource, lineStarts, lineAt } = require("./study-citations");
const digest = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stop = new Set("the and for with this that from what which how explain please course lecture notes material question answer 解释 帮我 什么 怎么 课程 资料 题目".split(" "));
function terms(text) {
  const normalized = String(text || "").normalize("NFKC").toLowerCase();
  const words = normalized.match(/[a-z0-9_]{2,}/g) || [];
  for (const run of normalized.match(/[\u3400-\u9fff]+/g) || []) for (let i = 0; i < run.length - 1; i++) words.push(run.slice(i, i + 2));
  return [...new Set(words)].filter((word) => !stop.has(word));
}
function revision(source) { return digest([source.text || "", source.sourcePages || [], source.name]); }
function createStudyIndex({ db, maxCacheBytes = 4 * 1024 * 1024, now = Date.now }) {
  const cache = new Map(), building = new Map(); let cacheBytes = 0;
  const indexKey = (source, stamp) => `STUDYINDEX#${digest(source.id)}#${stamp}`;
  const materialId = source => indexKey(source, revision(source));
  const invalidate = (userId, courseId) => {
    const prefix = JSON.stringify([userId, courseId]);
    for (const [key, item] of cache) if (item.scope === prefix) { cacheBytes -= item.bytes; cache.delete(key); }
  };
  async function prepare(userId, courseId, source) {
    return load(userId, courseId, source, revision(source));
  }
  async function load(userId, courseId, source, stamp) {
    const id = indexKey(source, stamp), key = JSON.stringify([userId, courseId, id]);
    if (building.has(key)) return building.get(key);
    const work = (async () => {
      const saved = await db.readMaterial(userId, courseId, id).catch((error) => { if (/material is missing/i.test(error.message)) return null; throw error; });
      if (saved?.revision === stamp) return saved;
      const text = source.text || "", chunks = [], postings = Object.create(null);
      for (let start = 0; start < text.length; start += 1400) {
        const excerpt = text.slice(start, start + 1600), index = chunks.length;
        chunks.push({ start, end: start + excerpt.length, text: excerpt });
        for (const term of terms(excerpt)) (postings[term] ||= []).push(index);
        if (index % 128 === 0) await new Promise((resolve) => setImmediate(resolve));
        if (start + 1600 >= text.length) break;
      }
      const result = { version: 1, revision: stamp, name: source.name, sourcePages: source.sourcePages || [], chunks, postings };
      let doc;
      if (source.id.startsWith("doc:") && db.getDocument) {
        doc = await db.getDocument(userId, courseId, source.id.slice(4));
        if (!doc || revision({ name: doc.title, text: doc.text, sourcePages: doc.sourcePages }) !== result.revision) throw new Error("Source changed during indexing.");
      }
      await db.writeMaterial(userId, courseId, id, result, { sourceDocument: doc });
      if (db.pruneMaterialRevisions) await db.pruneMaterialRevisions(userId, courseId, `STUDYINDEX#${digest(source.id)}#`, id);
      return result;
    })();
    building.set(key, work);
    try { return await work; } finally { building.delete(key); }
  }
  function entries(sources) {
    return sources.map(source => ({ source, stamp: revision(source) }));
  }
  async function retrieve(userId, courseId, sources, question, alternatives, options) {
    return select(userId, courseId, entries(sources), question, alternatives, options);
  }
  async function select(userId, courseId, items, question, alternatives = [], { limit = 6, referencePrefix = "S", coverageQuery = "" } = {}) {
    // A revision identifies indexed text. A cached citation also identifies
    // the current attachment, which can move while the text stays unchanged.
    const refs = items.map(({ source, stamp }) => [source.id, stamp, source.kind, source.materialId, source.attachmentIndex]);
    const key = digest([userId, courseId, refs, question, alternatives, limit, referencePrefix, coverageQuery]);
    const hit = cache.get(key);
    if (hit && hit.until > now()) { cache.delete(key); cache.set(key, hit); return structuredClone(hit.value); }
    if (hit) { cacheBytes -= hit.bytes; cache.delete(key); }
    const weights = new Map();
    for (const term of alternatives.flatMap(terms)) weights.set(term, 1);
    for (const term of terms(question)) weights.set(term, 2);
    // Keep the best *body* hit for each question term. Filename matches and
    // generated synonyms alone cannot supply evidence for a missing concept.
    const focus = terms(coverageQuery), best = new Map();
    const ranked = [];
    for (const item of items) {
      const { source, stamp } = item;
      const index = item.index || await load(userId, courseId, source, stamp), scores = new Map(), title = new Set(terms(source.name));
      for (const [term, weight] of weights) {
        const matches = Object.hasOwn(index.postings, term) ? index.postings[term] : [], rarity = 1 + Math.log(1 + index.chunks.length / (1 + matches.length));
        for (const number of matches) scores.set(number, (scores.get(number) || 0) + weight * rarity);
        if (title.has(term)) for (let number = 0; number < index.chunks.length; number++) scores.set(number, (scores.get(number) || 0) + weight);
      }
      for (const term of focus) {
        if (!Object.hasOwn(index.postings, term)) continue;
        for (const number of index.postings[term]) {
          const score = scores.get(number) || 0;
          if (score > (best.get(term)?.score || 0)) best.set(term, { item, source, chunk: index.chunks[number], score });
        }
      }
      for (const [number, score] of scores) if (score > 0) ranked.push({ item, source, chunk: index.chunks[number], score });
    }
    ranked.sort((a, b) => b.score - a.score || a.source.id.localeCompare(b.source.id) || a.chunk.start - b.chunk.start);
    const selected = [], excerpts = new Set();
    for (const match of ranked) {
      const fingerprint = digest(match.chunk.text);
      if (excerpts.has(fingerprint)) continue;
      if (selected.some((old) => old.item === match.item && Math.abs(old.chunk.start - match.chunk.start) < 1400)) continue;
      selected.push(match); excerpts.add(fingerprint); if (selected.length >= limit) break;
    }
    // Chat only. Append within the downstream prompt budget, never displace
    // an existing passage or change the fixed-size question-batch contract.
    if (best.size && selected.length === limit) {
      const covered = new Set(selected.flatMap(hit => terms(hit.chunk.text)));
      for (const [term, match] of best) {
        if (covered.has(term)) continue;
        selected.push(match);
        for (const word of terms(match.chunk.text)) covered.add(word);
        if (selected.length === limit + 4) break;
      }
    }
    const directHits = new Set(Array.from(best.values(), match => match.chunk));
    const result = selected.map(({ item, source, chunk }, index) => {
      const pages = (source.sourcePages || []).filter((page) => page.start < chunk.end && page.end > chunk.start).map((page) => page.page);
      const starts = item.starts ||= lineStarts(source.text);
      const before = lineAt(starts, chunk.start), lines = before + (chunk.text.match(/\n/g) || []).length;
      const ref = `${referencePrefix}${index + 1}`;
      return { ref, ...(directHits.has(chunk) && { directHit: true }), sourceId: source.id, revision: item.stamp, name: source.name, kind: source.kind, materialId: source.materialId, attachmentIndex: source.attachmentIndex,
        pages, start: chunk.start, end: chunk.end, location: pages.length ? `PDF 第 ${pages.join("、")} 页` : `提取文本第 ${before}–${lines} 行（字符 ${chunk.start + 1}–${chunk.end}）`,
        text: chunk.text, context: renderSource({ ...source, lineStarts: starts, reference: ref, origin: "Course source" }, chunk.text, "retrieved passage", chunk.start) };
    });
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (bytes <= maxCacheBytes) {
      while (cache.size && cacheBytes + bytes > maxCacheBytes) { const oldest = cache.keys().next().value; cacheBytes -= cache.get(oldest).bytes; cache.delete(oldest); }
      cache.set(key, { value: structuredClone(result), bytes, scope: JSON.stringify([userId, courseId]), until: now() + 60000 }); cacheBytes += bytes;
    }
    return result;
  }
  async function retrieveBatch(userId, courseId, sources, questions) {
    // Keep full indexes only during this batch; retain just selected fragments afterward.
    const items = entries(sources);
    for (const item of items) item.index = await load(userId, courseId, item.source, item.stamp);
    const evidence = {};
    for (const question of questions) evidence[question.id] = await select(userId, courseId, items, question.text, question.queries, { limit: 4, referencePrefix: `${question.id}.S` });
    return evidence;
  }
  return { prepare, retrieve, retrieveBatch, invalidate, revision, materialId, cacheSize: () => cacheBytes };
}
module.exports = { createStudyIndex, terms, revision };
