"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The JSON inode changes on every save. Lock the common directory instead,
// including writers reached through directory aliases. Local POSIX disks only.
// The helper inherits the same open file description. The kernel keeps its
// flock until Node closes the last descriptor, including on abnormal exit.
function acquireWriter(file, { create = false } = {}) {
  const parent = path.dirname(path.resolve(file));
  if (create) fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (info ? !info.isFile() || info.nlink !== 1 : !create) throw Error("Unsafe local database path");
  const fd = fs.openSync(fs.realpathSync(parent), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    const result = spawnSync("python3", ["-IS", "-c",
      "import fcntl; fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)"],
    { stdio: ["ignore", "ignore", "ignore", fd], timeout: 5000 });
    if (result.status !== 0 || result.error) throw Error("Exclusive local writer unavailable");
    return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}
module.exports = { acquireWriter };
