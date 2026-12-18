"use strict";
// Offline reviewer for two independently selected, closed half-hour windows.
// No service imports, collection switch, file or remote endpoint. This cannot
// establish provenance or grant acceptance. Verify the source separately.
const halfHour = 30 * 60000;
const requirements = {
  login: ["auth", "session", "queue", "save"],
  chat: ["queue", "save", "provider", "firstDelta"],
  schedule: ["queue", "save"],
  note: ["queue", "save"]
};
const fields = ["total", "queue", "save", "query", "file", "auth", "session", "activity", "provider", "headers", "firstDelta"];
const count = n => Number.isSafeInteger(n) && n >= 0;
function reject(reason) { return { comparable: false, reason }; }

function inspect(entry, minimum) {
  const report = entry?.summary;
  if (entry?.interference !== false || !Number.isSafeInteger(entry.start) || entry.start < 0 ||
      entry.start % halfHour || entry.zone !== "UTC" || entry.mode !== "local" ||
      typeof entry.commit !== "string" || !/^[a-f0-9]{40}$/.test(entry.commit) ||
      report?.windowMs !== halfHour || report.units !== "ms" || report.percentiles !== "upper bounds" ||
      !Number.isFinite(report.sampleRate) || report.sampleRate < .01 || report.sampleRate > 1 ||
      !Array.isArray(report.windows) || report.windows.length !== 1) return null;
  const slot = report.windows[0];
  if (slot?.start !== entry.start || slot.closed !== true || slot.loss !== false ||
      !Array.isArray(slot.incomplete) || slot.incomplete.length) return null;
  const business = {};
  let volume = 0;
  for (const [name, required] of Object.entries(requirements)) {
    const row = slot.business?.[name];
    if (row?.loss !== false || row.pending !== 0 || row.dropped !== 0 || row.missing !== 0 || row.invalidStage !== 0 ||
        ![row.total, row.success, row.valid, row.sampled, row.unsampled, row.aborted, row.failed].every(count) ||
        row.success + row.aborted + row.failed !== row.total || row.sampled + row.unsampled !== row.total ||
        row.valid < minimum || row.valid > row.sampled || row.valid > row.success ||
        row.valid < row.success - row.unsampled || row.coverage !== row.valid / row.total) return null;
    const metrics = {};
    for (const field of fields) {
      const value = row.metrics?.[field];
      if (value === null || value === undefined) {
        metrics[field] = null;
        continue;
      }
      const { n, overflow, p50, p95 } = value;
      if (!count(n) || !n || n > row.valid || overflow !== 0 || !Number.isFinite(p50) || !Number.isFinite(p95) ||
          p50 < 0 || p95 < p50) return null;
      metrics[field] = n < minimum ? null : { n, p50, p95 };
    }
    if (metrics.total?.n !== row.valid || required.some(field => !metrics[field])) return null;
    volume += row.total;
    business[name] = { total: row.total, valid: row.valid, failed: row.failed, aborted: row.aborted,
      coverage: row.coverage, metrics };
  }
  return Number.isSafeInteger(volume) ? { start: slot.start, volume, business } : null;
}

function compareWindows(peak, ordinary, minimum) {
  if (!count(minimum) || !minimum) return reject("minimum-unset");
  const high = inspect(peak, minimum), normal = inspect(ordinary, minimum);
  if (!high || !normal) return reject("incomplete-or-contaminated");
  if (peak.commit !== ordinary.commit || peak.summary.sampleRate !== ordinary.summary.sampleRate ||
      Math.abs(high.start - normal.start) < halfHour) return reject("mismatched-windows");
  if (high.volume <= normal.volume) return reject("unconfirmed-traffic-order");
  // Preserve interval upper bounds and stage-specific counts. Never derive
  // network latency by subtracting quantiles or infer a migration decision.
  return { comparable: true, zone: "UTC", units: "ms", percentiles: "upper bounds",
    sampleRate: peak.summary.sampleRate, peak: high, ordinary: normal };
}
module.exports = { compareWindows };
