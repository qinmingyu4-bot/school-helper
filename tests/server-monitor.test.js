"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMonitor, cpuPercent, linuxMemory, capacity, report } = require("../lib/server-monitor");

test("CPU is a host-wide delta. Cold starts, empty intervals and topology changes are gaps", () => {
  const a = { total: 200, idle: 100, cores: 4 }, b = { total: 600, idle: 400, cores: 4 };
  assert.equal(cpuPercent(a, b), 25);
  for (const pair of [[a, a], [null, b], [b, a], [a, { ...b, cores: 8 }], [a, null]]) {
    assert.equal(cpuPercent(...pair), null);
  }
});

test("Linux discounts reclaimable RAM and invalid capacities are unavailable", () => {
  assert.deepEqual(linuxMemory("MemTotal:  100 kB\nMemFree: 2 kB\nMemAvailable:  40 kB\n"),
    { total: 102400, available: 40960, percent: 60 });
  assert.equal(linuxMemory("MemFree: 1 kB"), null);
  for (const args of [[0, 0], [1, -1], [10, 11], [null, null]]) assert.equal(capacity(...args), null);
  assert.equal(capacity(500, 0).percent, 100);
});

test("sustained thresholds need five minutes of consecutive samples and disk thresholds are immediate", () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ at: 15000 * i, cpu: 85, memory: 90, disk: 80 }));
  const read = () => report(rows, 15, rows.at(-1).at).metrics;
  assert.equal(read().memory.level, "alert");
  assert.equal(read().cpu.highMs, 300000);
  assert.equal(read().disk.level, "watch");
  rows[10].cpu = null;
  rows[20].disk = 90;
  rows[20].memory = 10;
  assert.equal(read().cpu.level, "watch");
  assert.equal(read().disk.level, "alert");
  assert.equal(read().memory.level, "normal");
  rows[20].memory = null;
  assert.equal(read().memory.level, "missing");
  assert.equal(read().memory.current, null);
  rows.splice(10, 1);
  assert.equal(read().cpu.highMs, 135000);
  assert.equal(report(rows, 15, rows.at(-1).at).points[10].gap, true);
});

test("window aggregation keeps peaks and gaps, clips old data and expires stale snapshots", () => {
  const rows = Array.from({ length: 6001 }, (_, i) => ({ at: i * 15000, cpu: 20, memory: 70, disk: 3 }));
  const now = rows.at(-1).at;
  rows[5900].cpu = 95;
  rows[5945].memory = null;
  assert.equal(report(rows, 99, now).windowMinutes, 15);
  assert.equal(report(rows, 15, now).metrics.cpu.peak, 20);
  assert.equal(report(rows, 60, now).metrics.cpu.peakAt, rows[5900].at);
  const day = report(rows, 1440, now);
  assert.equal(day.metrics.cpu.count, 5761);
  assert.equal(day.metrics.cpu.peak, 95);
  assert.ok(day.points.length <= 120);
  assert.ok(day.points.some(p => p.memory == null));
  assert.equal(report(rows, 60, now + 31000), null);
  assert.equal(report([], 15, now), null);
});

test("reports only use previously collected samples and reveal no host paths or identifiers", async () => {
  let at = 1000, calls = 0;
  const monitor = createMonitor("/private/path", async () => {
    calls++;
    return { cpu: { total: calls * 200, idle: calls * 150, cores: 2 }, memory: null,
      disk: capacity(1000, 500 - calls * 10), hostname: "private-host" };
  }, () => at);
  await monitor.sample();
  assert.equal(monitor.report(15).metrics.cpu.current, null);
  at += 15000;
  await monitor.sample();
  const sample = monitor.report(15);
  assert.equal(sample.metrics.cpu.current, 25);
  assert.equal(sample.metrics.disk.bytesChange, 10);
  assert.equal(sample.metrics.memory.average, null);
  assert.doesNotMatch(JSON.stringify(sample), /private|path|hostname/);
  assert.equal(calls, 2);
  at += 90000000;
  await monitor.sample();
  assert.equal(monitor.report(1440).points.length, 1);
  assert.equal(monitor.report(1440).metrics.cpu.current, null);
});
