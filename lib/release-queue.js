"use strict";
const { createHash } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const catalog = require("../releases/beta-updates.json");
const { version } = require("../package.json");

const legacyBuilds = new Map([
  ["f7d00c7172e41ce52b833029b78a93f2d0009fbc96f775deed9530bde7957650", { version: "1.23.3", ids: [] }],
  ["a484c617fa5350c11436883a52d09dd6f50611458f61630effa2ec43ff6326dd", { version: "1.23.4", ids: ["project-walkthrough"] }],
  ["deb6793b27b550e10b536121fa80095dea01b09232009b3b5771bce52e1ec0b7", { version: "1.24.0", ids: ["project-walkthrough", "isolated-private-beta", "beta-entry", "beta-account-roles"] }],
  ["360226dac367af0eba82eaf3bbcc4a95695d6783ae8f3621bb6d619ccd2922f4", { version: "1.24.1", ids: ["project-walkthrough", "isolated-private-beta", "beta-entry", "beta-account-roles"] }]
]);
const dayInShanghai = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const shipped = () => ({ version, ids: catalog.map(row => row.id) });

function validCatalog(rows) {
  return Array.isArray(rows) && rows.every(row => row && typeof row.id === "string" && row.id &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.betaDate) && Number.isFinite(Date.parse(row.betaDate)) &&
    (!row.commit || /^[a-f0-9]{40}$/.test(row.commit)) &&
    [row.area, row.title, row.detail].every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === "string" && value.trim()))) &&
    new Set(rows.map(row => row.id)).size === rows.length;
}

function reviewRevision(row) {
  const fields = [row.id, row.betaDate, row.commit || "", row.title, row.detail, row.area];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

function compare(beta, production, now) {
  const ids = new Set(production.ids);
  const today = Date.parse(dayInShanghai.format(now));
  // Seeded example workspaces are a private-beta fixture.
  const pending = beta.filter(row => row.id !== "beta-sample-courses" && !ids.has(row.id)).map(row => ({
    ...row, revision: reviewRevision(row), days: Math.max(0, Math.round((today - Date.parse(row.betaDate)) / 86400000))
  })).sort((a, b) => a.betaDate.localeCompare(b.betaDate));
  return { checkedAt: now.toISOString(), version: production.version, pending };
}

async function readProduction(origin, request) {
  const get = path => request(new URL(path, origin), { redirect: "error", signal: AbortSignal.timeout(4500), headers: { "cache-control": "no-cache" } });
  const response = await get("/api/release-inventory");
  if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
    const data = await response.json();
    if (!/^\d+\.\d+\.\d+$/.test(data.version) || !Array.isArray(data.ids) || !data.ids.every(id => typeof id === "string")) throw Error("Invalid production inventory");
    return data;
  }
  if (response.status !== 404) throw Error("Production inventory unavailable");
  // Older deployments predate the inventory endpoint. Match the actual served
  // artifact, so failed releases, rollbacks and selective promotions stay visible.
  const app = await get("/app.js");
  if (!app.ok) throw Error("Production build unavailable");
  const digest = createHash("sha256").update(Buffer.from(await app.arrayBuffer())).digest("hex");
  const build = legacyBuilds.get(digest);
  if (!build) throw Error("Unrecognized production build");
  return build;
}

function createReleaseQueue({ beta, productionOrigin = "https://studybridge.ink", betaCatalogPath = "/opt/studybridge-beta/current/releases/beta-updates.json", request = fetch }) {
  let loading;
  async function inspect() {
    let activeBeta = catalog, production = shipped();
    if (beta) {
      try { production = await readProduction(productionOrigin, request); }
      catch { return { unavailable: "production" }; }
    } else {
      try {
        activeBeta = JSON.parse(await readFile(betaCatalogPath, "utf8"));
        if (!validCatalog(activeBeta)) throw Error("Invalid beta inventory");
      }
      catch { return { unavailable: "beta" }; }
    }
    return compare(activeBeta, production, new Date());
  }
  // Simultaneous admin refreshes share one live comparison.
  return () => loading ||= inspect().finally(() => { loading = null; });
}
module.exports = { compare, createReleaseQueue, shipped, validCatalog };
