"use strict";

function now() {
  return new Date().toISOString();
}

function activityDue(existing, timestamp) {
  const last = Date.parse(existing?.lastSeenAt);
  return !Number.isFinite(last) || timestamp - last >= 60000;
}

function decodeMaterial(manifest, parts) {
  parts.sort((a, b) => a.index - b.index);
  if (parts.length !== manifest.count || parts.some((part, index) => part.index !== index)) throw new Error("Saved material is incomplete. Please upload it again.");
  return JSON.parse(parts.map((part) => part.text).join(""));
}

module.exports = { now, decodeMaterial, activityDue };
