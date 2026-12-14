"use strict";
// Input is a disposable, read-only copy of the fixed archive, never the live store.
const fs = require("node:fs/promises");
const path = require("node:path");
const { preflight, dailySnapshot, restore } = require("./lib/local-backup");
const { backupRelease } = require("./scripts/release-backup");
async function exercise() {
  const [kind, work] = process.argv.slice(2);
  const root = process.cwd(), file = path.join(root, "database.json");
  const location = path.join(work, kind === "daily" ? "daily.json" : "release");
  const db = { local: { file, read: async cb => cb(JSON.parse(await fs.readFile(file,"utf8"))) } };
  await preflight(file, work);
  if (kind === "daily") await dailySnapshot(db, location);
  else if (kind === "release") await backupRelease({
    root, directory:location, env:{LOCAL_DB_FILE:"database.json",STUDYBRIDGE_DB:"local"},
    previousCommit:"ef83d02fdeb5d2cb933f13e089c7cf3bca0bc7e0",
    targetCommit:"96ee45aeee861f63a7f5394480d5520ab17c7901"
  });
  else throw Error("Unrecognized mode.");
  await restore(location, path.join(work, "recovered"), kind === "daily");
}
exercise().catch(()=>{process.exitCode=1});
