"use strict";
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

const INTERVAL = 30_000,
  DAY = 86_400_000,
  SLOW = 2_000;
const routes = { home: "/", login: "/login", api: "/api/health" };
const workers = ["study", "mailbox", "push"];
const services = [...Object.keys(routes), "storage", ...workers];

function openStore(folder = process.env.STATUS_DATA_DIR || path.join(__dirname, "../.data/status")) {
  process.umask(0o077);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(folder, "status.sqlite"));
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS samples(t INTEGER PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, created INTEGER, service TEXT, kind TEXT,
      description TEXT, email TEXT, sender TEXT, done INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS report_time ON reports(created);
    CREATE TABLE IF NOT EXISTS maintenance(id TEXT PRIMARY KEY, start INTEGER, end INTEGER, zh TEXT, en TEXT);`);
  return db;
}

// A single independent observer. Never follow redirects, forward cookies or call a paid model.
async function probe(key, request = fetch, now = Date.now) {
  const start = now();
  try {
    const res = await request("https://studybridge.ink" + routes[key], {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "StudyBridge-Status/1.0", "cache-control": "no-cache" },
    });
    const body = await res.text();
    const ms = Math.max(1, now() - start);
    const state = ms >= SLOW ? "slow" : "ok";
    if (key !== "api") {
      const valid = res.status === 200 && /<title>[^<]*StudyBridge[^<]*<\/title>/i.test(body);
      return { [key]: { state: valid ? state : "down", ms } };
    }
    const data = JSON.parse(body);
    if (typeof data?.ok !== "boolean" || res.status !== (data.ok ? 200 : 503)) throw Error();
    const health = (value) => ({ state: value === true ? "ok" : value === false ? "down" : "unknown" });
    const parts = { api: { state, ms }, storage: health(data.database?.ok) };
    for (const name of workers) {
      const worker = data.workers?.[name];
      parts[name] = health(worker?.enabled && worker.status !== "starting" ? worker.ok : undefined);
    }
    if (!data.ok && !Object.values(parts).some((p) => p.state === "down")) parts.api.state = "down";
    return parts;
  } catch {
    return { [key]: { state: "down" } };
  }
}

async function collect(db, request = fetch, now = Date.now) {
  const t = now();
  const sample = Object.assign(
    {},
    ...(await Promise.all(Object.keys(routes).map((key) => probe(key, request, now)))),
  );
  for (const key of services) sample[key] ||= { state: "unknown" };
  db.prepare("INSERT OR IGNORE INTO samples VALUES (?,?)").run(t, JSON.stringify(sample));
  db.prepare("DELETE FROM samples WHERE t < ?").run(t - 91 * DAY);
  db.prepare("DELETE FROM reports WHERE created < ?").run(t - 90 * DAY);
  return sample;
}

function start(db) {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await collect(db);
    } catch {
      console.error("Status sample could not be stored");
    } finally {
      busy = false;
    }
  }
  tick();
  return setInterval(tick, INTERVAL);
}
module.exports = { services, routes, INTERVAL, DAY, SLOW, openStore, probe, collect, start };
if (require.main === module) start(openStore());
