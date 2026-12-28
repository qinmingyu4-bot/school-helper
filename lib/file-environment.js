"use strict";

// Match application startup when inspecting a stopped writer. Inherited
// settings win, then the first assignment in the file, including empty values.
function fileEnvironment(text, inherited = {}) {
  const env = { ...inherited };
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim(), index = value.indexOf("=");
    if (!value || value.startsWith("#") || index < 1) continue;
    const key = value.slice(0, index).trim();
    if (env[key] !== undefined) continue;
    let item = value.slice(index + 1).trim();
    if ((item.startsWith('"') && item.endsWith('"')) || (item.startsWith("'") && item.endsWith("'"))) item = item.slice(1, -1);
    env[key] = item;
  }
  return env;
}

module.exports = { fileEnvironment };
