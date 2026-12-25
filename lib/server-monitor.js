"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");

const INTERVAL = 15000;
const DAY = 86400000;
const round = value => Math.round(value * 100) / 100;
const limits = { cpu: 85, memory: 85, disk: 80 };

function capacity(total, available) {
  if (!Number.isFinite(total) || !Number.isFinite(available) || total <= 0 || available < 0 || available > total) return null;
  return { total, available, percent: round(100 * (1 - available / total)) };
}

function linuxMemory(text) {
  const kb = key => Number(text.match(new RegExp("^" + key + ":\\s+(\\d+) kB", "m"))?.[1]) * 1024;
  return capacity(kb("MemTotal"), kb("MemAvailable"));
}

function cpuCounters() {
  let idle = 0, total = 0;
  const cores = os.cpus();
  for (const { times } of cores) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.irq + times.idle;
  }
  return { total, idle, cores: cores.length };
}

function cpuPercent(previous, current) {
  if (!previous || !current || previous.cores !== current.cores) return null;
  const total = current.total - previous.total, idle = current.idle - previous.idle;
  return total > 0 && idle >= 0 && idle <= total ? round(100 * (1 - idle / total)) : null;
}

async function readHost(directory) {
  // Keep a failed probe isolated. No paths, raw proc data or OS errors leave the process.
  let cpu;
  try { cpu = cpuCounters(); } catch { cpu = null; }
  const [memory, disk] = await Promise.all([
    (process.platform === "linux"
      ? fs.readFile("/proc/meminfo", "utf8").then(linuxMemory)
      : Promise.resolve().then(() => capacity(os.totalmem(), os.freemem()))).catch(() => null),
    fs.statfs(directory).then(s => capacity(s.blocks * s.bsize, s.bavail * s.bsize)).catch(() => null)
  ]);
  return { cpu, memory, disk };
}

function summarize(rows, key) {
  const last = rows.at(-1), current = last?.[key] ?? null;
  const samples = rows.filter(row => row[key] != null);
  const values = samples.map(row => row[key]);
  const threshold = limits[key];
  let highSince = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row[key] == null || row[key] < threshold || (highSince != null && highSince - row.at > 1.5 * INTERVAL)) break;
    highSince = row.at;
  }
  const highMs = highSince == null ? 0 : last.at - highSince;
  const firstCapacity = samples[0]?.[key + "Capacity"], lastCapacity = last?.[key + "Capacity"];
  const bytesChange = samples.length > 1 && firstCapacity && lastCapacity && firstCapacity.total === lastCapacity.total
    ? firstCapacity.available - lastCapacity.available : null;
  const peak = values.length ? Math.max(...values) : null;
  const alert = key === "disk" ? current >= 90 : highMs >= 300000;
  const level = current == null ? "missing" : (key === "memory" && last.freeOnly) ? "estimate" :
    current < threshold ? "normal" : alert ? "alert" : "watch";
  return {
    current, threshold, level, highMs, count: values.length,
    average: values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
    peak, peakAt: samples.find(row => row[key] === peak)?.at ?? null, bytesChange,
    change: values.length > 1 && current != null ? round(current - values[0]) : null
  };
}

function report(history, minutes, now) {
  const windowMinutes = [15, 60, 1440].includes(minutes) ? minutes : 15;
  const rows = history.filter(row => row.at >= now - windowMinutes * 60000);
  const last = rows.at(-1);
  if (!last || now < last.at || now - last.at > 2 * INTERVAL) return null;
  const metrics = {};
  for (const key of Object.keys(limits)) metrics[key] = summarize(rows, key);
  // Bound the plot without losing short peaks from the summary or inventing samples in gaps.
  const points = [];
  const size = Math.ceil(rows.length / 120);
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size);
    const point = { at: group.at(-1).at };
    if (i && group[0].at - rows[i - 1].at > 1.5 * INTERVAL) point.gap = true;
    const hasGap = group.some((r, j) => j && r.at - group[j - 1].at > 1.5 * INTERVAL);
    for (const key of Object.keys(limits)) {
      point[key] = hasGap || group.some(r => r[key] == null)
        ? null : round(group.reduce((sum, r) => sum + r[key], 0) / group.length);
    }
    points.push(point);
  }
  return { at: last.at, start: rows[0].at, windowMinutes, intervalMs: INTERVAL, groupSize: size,
    cores: last.cores, memory: last.memoryCapacity, disk: last.diskCapacity, metrics, points };
}

function createMonitor(directory, read = readHost, clock = Date.now) {
  const history = [];
  let previous, busy = false;
  async function sample() {
    if (busy) return;
    busy = true;
    try {
      const { cpu, memory, disk } = await read(directory);
      const at = clock();
      const last = history.at(-1);
      if (last && at < last.at) { history.length = 0; previous = null; }
      const recent = last && at - last.at <= 1.5 * INTERVAL;
      history.push({ at, freeOnly: process.platform !== "linux", cores: cpu?.cores || null, cpu: recent ? cpuPercent(previous, cpu) : null,
        memory: memory?.percent ?? null, disk: disk?.percent ?? null, memoryCapacity: memory, diskCapacity: disk });
      previous = cpu;
      while (history.length > DAY / INTERVAL + 2 || history[0].at < at - DAY) history.shift();
    } finally { busy = false; }
  }
  function start() {
    const tick = () => sample().catch(() => { previous = null; });
    void tick();
    const warmup = setTimeout(tick, 1000).unref();
    const timer = setInterval(tick, INTERVAL).unref();
    return () => { clearTimeout(warmup); clearInterval(timer); };
  }
  return { start, sample, report: minutes => report(history, minutes, clock()) };
}

module.exports = { createMonitor, cpuPercent, linuxMemory, capacity, report };
