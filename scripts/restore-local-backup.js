"use strict";
// Standalone local recovery, never boots a server, contacts a provider or
// evaluates an archived environment file. No merge or overwrite mode.
const { verify, copySnapshot, restore } = require("../lib/local-backup");
async function main() {
  process.umask(0o077);
  const [action, type, source, dest, ...extras] = process.argv.slice(2);
  if (!["daily", "release"].includes(type) || !source || extras.length) throw new Error("Invalid arguments.");
  const daily = type === "daily";
  if (action === "verify" && dest === undefined) {
    await verify(source, daily);
    console.log("Local snapshot verified.");
  } else if (action === "copy" && dest) {
    await copySnapshot(source, dest, daily);
    console.log("Independent local snapshot copied and verified.");
  } else if (action === "restore" && dest) {
    await restore(source, dest, daily);
    console.log("Recovered to a new private directory. No application started.");
  } else throw new Error("Invalid arguments.");
}
main().catch(() => {
  console.error("Local backup check failed. Use verify <daily|release> <source> or <copy|restore> <daily|release> <source> <new-directory>.");
  process.exitCode = 1;
});
