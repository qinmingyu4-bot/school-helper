"use strict";

// Start the installed package as the beta service account, using only a
// disposable local store. Never read the live config, session key or database.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

function probe(port, route, expected) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: route, headers: { host: "beta.example.test" } }, res => {
      res.resume();
      if (res.statusCode === expected) resolve();
      else reject(new Error("Unexpected status on " + route + ": " + res.statusCode));
    });
    request.setTimeout(4000, () => request.destroy(new Error("Probe timed out")));
    request.on("error", reject);
  });
}

async function check() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-beta-boot-"));
  let child, exit, timer;
  try {
    const file = path.join(dir, "config");
    await fs.writeFile(file, [
      "APP_BASE_URL=https://beta.example.test", "PORT=0", "BETA_ROLE_ORIGIN=https://main.example.test",
      "BETA_ROLE_KEY=" + randomBytes(32).toString("hex"), "BETA_OWNER_EMAIL=admin@example.test",
      "SMTP_HOST=localhost", "MAIL_FROM=noreply@example.test", "LOCAL_DB_BACKUP_DISABLED=true",
      "BETA_DATA_DIR=" + dir
    ].join("\n"), { mode: 0o600 });
    child = spawn(process.execPath, [path.join(__dirname, "start-private-beta.js")], {
      env: { PATH: process.env.PATH, BETA_CONFIG_FILE: file }, stdio: ["ignore", "pipe", "inherit"]
    });
    exit = once(child, "exit");
    const port = await Promise.race([
      new Promise(resolve => {
        let output = "";
        child.stdout.on("data", chunk => {
          output += chunk;
          const match = output.match(/http:\/\/localhost:(\d+)\n/);
          if (match) resolve(Number(match[1]));
        });
      }),
      exit.then(() => { throw new Error("Beta startup exited before readiness"); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Beta startup timed out")), 25000); })
    ]);
    await probe(port, "/beta/signed-out", 200);
    await probe(port, "/api/health", 403);
    console.log("Verified isolated beta startup on " + process.version);
  } finally {
    clearTimeout(timer);
    if (child && child.exitCode === null) child.kill("SIGKILL");
    if (exit) await exit.catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
}
check().catch(error => { console.error(error.message); process.exitCode = 1; });
