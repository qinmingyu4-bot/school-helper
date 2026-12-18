"use strict";
// Private IPC for the isolated supervisor only. No route, signal override,
// PID discovery or operator channel is installed by the application.
if (process.env.NODE_ENV !== "test" || !process.send || !process.env.LOCAL_DB_FILE) throw Error("Fixture only");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { LocalStore } = require("../../lib/local-store");
const exists = fs.existsSync;
const config = path.resolve(__dirname, "../../.env");
fs.existsSync = file => file !== config && exists(file);
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (port, host, ready) {
  return listen.call(this, port, "127.0.0.1", ready);
};

let pause = process.env.TEST_GATE === "yes", release;
const save = LocalStore.prototype.save;
LocalStore.prototype.save = async function (state) {
  if (pause && Object.keys(state.users || {}).length) {
    pause = false;
    await new Promise(resolve => { release = resolve; process.send("saving"); });
  }
  return save.call(this, state);
};
console.log = line => {
  const found = String(line).match(/localhost:(\d+)/);
  if (found) process.send(Number(found[1]));
};
const app = require("../../server");
process.on("message", message => {
  if (message === "resume") return release();
  const deadline = performance.now() + message.wait;
  function poll() {
    if (app.tryHandoff(deadline)) {
      process.send("closing", () => process.disconnect());
    } else if (performance.now() >= deadline) process.send("expired");
    else setTimeout(poll, 10);
  }
  poll();
});
