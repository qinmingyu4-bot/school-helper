"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const files = require("../../lib/material-files");

// Reproduce pre-v2 storage only in disposable fixtures.
module.exports = async function legacyLinks(database, state, destination) {
  const entries = [];
  for (const {file, userId, courseId, id} of Object.values(state.materials)) {
    if (!file) continue;
    const name = path.join(files.hash(JSON.stringify([userId, courseId])), files.hash(id), file.digest + ".json");
    const source = path.join(files.root(database), name);
    const target = path.join(destination, name);
    await fs.mkdir(path.dirname(target), {recursive:true});
    await fs.link(source, target);
    entries.push({name});
  }
  return entries;
};
