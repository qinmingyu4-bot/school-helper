"use strict";
// Exercise the production entry point with a disposable account. No live services.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
async function withBrowser(engine, check) {
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-promotion-141-"));
  const password = randomUUID();
  const child = spawn(process.execPath, [require.resolve("./promotion-141.cjs"), "--local-server"], {
    cwd: root, stdio: ["ignore", "pipe", "inherit"],
    env: { NODE_ENV: "test", PORT: "0", HOME: dir, TMPDIR: dir, LOCAL_DB_FILE: path.join(dir, "db.json"),
      STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: randomUUID(), SAMPLE_PASSWORD: password }
  });
  let browser;
  try {
    const baseURL = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Local server timeout")), 20000);
      let output = "";
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timer); reject(Error("Local server stopped")); });
      child.stdout.on("data", bytes => {
        output += bytes;
        const port = output.match(/http:\/\/localhost:(\d+)/)?.[1];
        if (port) { clearTimeout(timer); resolve("http://127.0.0.1:" + port); }
      });
    });
    browser = await pw[engine].launch({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1,localhost" } });
    await check(browser, engine, baseURL, password);
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}

module.exports = { withBrowser };
