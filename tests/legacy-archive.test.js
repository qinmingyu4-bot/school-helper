"use strict";
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { gunzipSync } = require("node:zlib");

test("archived 1.1.26 frontend matches the four original segments without executing it", async () => {
  const read = name => readFile(path.resolve(__dirname, "../docs", name), "utf8");
  const parts = await Promise.all([1, 2, 3, 4].map(i => read("restore/appjs-1126.part0" + i + ".b64")));
  const encoded = (await read("rollback/appjs-1.1.26.gz.b64")).trim();
  assert.ok(encoded === parts.map(s => s.trim()).join(""), "1.1.26 archive differs from original segments");
  const bytes = Buffer.from(encoded, "base64");
  assert.ok(bytes.toString("base64") === encoded, "invalid archive encoding");
  const source = gunzipSync(bytes, { maxOutputLength: 57949 });
  assert.equal(createHash("sha256").update(source).digest("hex"),
    "f3d14cb9f4e9457bbd65c97e56fb29c21d2d06fcf63b3dcc5d09fa3475e0be8b");
});
