"use strict";
// Operator-only local commands. No administrative routes on the public host.
const { openStore } = require("./monitor");
const { randomUUID } = require("node:crypto");
const db = openStore();
const [command, ...args] = process.argv.slice(2);
switch (command) {
  case "reports":
    for (const row of db
      .prepare(
        "SELECT id, created, service, kind, description, email FROM reports WHERE done=0 ORDER BY created DESC",
      )
      .iterate())
      console.log(JSON.stringify({ ...row, created: new Date(row.created).toISOString() }));
    break;
  case "done":
    if (!db.prepare("UPDATE reports SET done=1 WHERE id=?").run(args[0]).changes)
      throw Error("Unknown report");
    break;
  case "schedule": {
    const [from, until, zh, en] = args,
      start = Date.parse(from),
      end = Date.parse(until);
    if (
      ![from, until].every((t) => /T.*(Z|[+-]\d\d:\d\d)$/.test(t)) ||
      !(start < end) ||
      !zh?.trim() ||
      !en?.trim() ||
      Math.max(zh.length, en.length) > 300
    )
      throw Error("Supply ISO times with offsets and both public notices");
    const id = randomUUID();
    db.prepare("INSERT INTO maintenance VALUES(?,?,?,?,?)").run(id, start, end, zh, en);
    console.log(id);
    break;
  }
  case "cancel":
    if (!db.prepare("DELETE FROM maintenance WHERE id=? AND start>?").run(args[0], Date.now()).changes)
      throw Error("Unknown or started maintenance");
    break;
  case "windows":
    for (const item of db.prepare("SELECT * FROM maintenance ORDER BY start DESC").iterate())
      console.log(JSON.stringify(item));
    break;
  default:
    throw Error("Expected reports, done ID, schedule FROM UNTIL ZH EN, windows or cancel ID");
}
db.close();
