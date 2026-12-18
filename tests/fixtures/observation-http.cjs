"use strict";
if (!process.send || process.env.NODE_ENV !== "test" || !process.env.LOCAL_DB_FILE) throw Error("Fixture only");
const fs = require("node:fs");
const path = require("node:path");
const { Server } = require("node:http");
// Ignore developer credentials and serve only on loopback. All model calls
// are handled by the existing synthetic transport, which rejects other URLs.
const exists = fs.existsSync;
const config = path.resolve(__dirname, "../../.env");
fs.existsSync = file => file !== config && exists(file);
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, host, callback) {
  return listen.call(this, port, "127.0.0.1", callback);
};
require("./echo-ai");
const observation = require("../../lib/performance-observation");
let control;
console.log = line => {
  const port = String(line).match(/localhost:(\d+)/);
  if (port) process.send(Number(port[1]));
};
process.on("message", action => {
  if (action === "start") {
    if (observation.enabled) throw Error("Expected opt-in only");
    control = observation.start({ sampleRate: 1 });
  } else if (action === "snapshot") return process.send(control.snapshot());
  else if (action === "stop") control.stop();
  process.send(observation.enabled);
});
require("../../server");
