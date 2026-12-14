"use strict";
// Standalone local recovery, never boots a server, contacts a provider or
// evaluates an archived environment file. No merge or overwrite mode.
const { verify, restore } = require("../lib/local-backup");
const path = require("node:path");
async function main() {
  process.umask(0o077);
  const [action, type, source, dest, ...extras] = process.argv.slice(2);
  if (!["daily", "release"].includes(type) || !source || extras.length ||
      !(action === "verify" && !dest || action === "restore" && dest)) {
    throw new Error("Invalid arguments.");
  }
  if (action === "verify") await verify(path.resolve(source), type === "daily");
  else await restore(path.resolve(source), path.resolve(dest), type === "daily");
  console.log(action === "verify" ? "Local snapshot verified." : "Recovered to a new private directory. No application started.");
}
main().catch(() => {
  console.error("Local backup check failed. Use verify <daily|release> <source> or restore <daily|release> <source> <new-directory>.");
  process.exitCode = 1;
});
