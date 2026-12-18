"use strict";
// Launched by the isolated rehearsal, never by the product or deployment.
const fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const root = process.env.SB_DRILL_ROOT;
if (process.env.NODE_ENV !== "test" || !root || process.cwd() !== root ||
    process.env.LOCAL_DB_FILE !== path.join(root, "data", "fixture.json") ||
    process.env.PM2_HOME !== path.join(root, "pm2")) throw Error("Isolated runner required");
const at = name => path.join(root, name);
const candidate = path.resolve(__dirname, "../..");
const selected = fs.readFileSync(at("release"), "utf8");
const source = selected === "legacy" ? path.join(candidate, "legacy") : candidate;
if (fs.existsSync(path.join(source, ".env"))) throw Error("Refusing a configured checkout");
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (port, _host, ready) {
  return listen.call(this, port, "127.0.0.1", ready);
};
process.on("exit", code => fs.writeFileSync(at("exit-" + process.pid), String(code)));
let signaled = false;
process.on("SIGINT", () => {
  signaled = true;
  fs.writeFileSync(at("signal-" + process.pid), "INT");
});
const { LocalStore } = require(path.join(source, "lib/local-store"));
const save = LocalStore.prototype.save;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
LocalStore.prototype.save = async function (state) {
  if (fs.existsSync(at("armed")) && Object.keys(state.users || {}).length === 2) {
    fs.unlinkSync(at("armed"));
    fs.writeFileSync(at("writing"), "1");
    const end = performance.now() + 20000;
    while (!signaled && performance.now() < end) await delay(10);
    if (!signaled) throw Error("Signal missing in fixture");
    await delay(2300);
  }
  return save.call(this, state);
};
// Observe completion of the actual drain promise without replacing a worker
// or equating admission closure to completed disk activity.
if (selected === "candidate") {
  const lifecycle = require(path.join(source, "lib/service-drain"));
  const create = lifecycle.createServiceDrain;
  lifecycle.createServiceDrain = (...args) => {
    const service = create(...args);
    const stop = service.stop;
    service.stop = options => {
      const done = stop(options);
      done.then(() => fs.writeFileSync(at("flushed-" + process.pid), "ok"), () => {});
      return done;
    };
    return service;
  };
}
const app = require(path.join(source, "server"));
fs.writeFileSync(at("capability-" + process.pid), typeof app.tryHandoff === "function" ? "drain" : "legacy");
// Only this disposable fixture has a command channel. Never send a stop if
// the process cannot attest idle before the request expires.
const timer = setInterval(() => {
  if (!fs.existsSync(at("request"))) return;
  const wait = Number(fs.readFileSync(at("request"), "utf8"));
  fs.unlinkSync(at("request"));
  if (typeof app.tryHandoff !== "function") return fs.writeFileSync(at("answer"), "unsupported");
  const limit = performance.now() + wait;
  function check() {
    if (app.tryHandoff(limit)) fs.writeFileSync(at("answer"), "accepted");
    else if (performance.now() >= limit) fs.writeFileSync(at("answer"), "busy");
    else setTimeout(check, 10);
  }
  check();
}, 20);
timer.unref();
