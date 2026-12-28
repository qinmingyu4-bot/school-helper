"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");

const source = /\.[cm]?js$/;
function entries(root, dir = "") {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(item => {
    const file = path.posix.join(dir, item.name);
    if (item.isFile() && source.test(file)) return [file];
    if (!item.isDirectory() || ["vendor", "tests", "node_modules"].includes(item.name)) return [];
    if (!dir && !["lib", "shared", "public", "client", "scripts"].includes(item.name)) return [];
    return entries(root, file);
  });
}

function checkModuleCycles(root, onModule) {
  const entryPoints = entries(root).sort();
  // A browser import such as /export.mjs?v=2 refers to public/export.mjs, not the host filesystem.
  const web = new Map();
  for (const file of entryPoints) {
    if (file.startsWith("public/")) web.set(file.slice("public".length), file);
  }
  const urls = [...web.keys()].flatMap(url => [url, url + "?*", url + "#*"]);

  // Parse actual import and require expressions, including standalone browser entries.
  // Never execute application code or emit bundles into the checkout.
  const { metafile: { inputs } } = buildSync({
    absWorkingDir: path.resolve(root), entryPoints,
    bundle: true, write: false, metafile: true, logLevel: "silent",
    platform: "node", packages: "external", external: ["./public/vendor/*", "/vendor/*", "./tests/*", ...urls],
    outdir: "check-modules", outbase: ".", entryNames: "[dir]/[name]-[hash]"
  });

  const done = new Set(), stack = new Set();
  let edges = 0;
  function visit(file) {
    if (done.has(file)) return;
    if (stack.has(file)) {
      const chain = [...stack];
      const cycle = chain.slice(chain.indexOf(file)).concat(file);
      throw new Error("Circular module dependency: " + cycle.join(" -> "));
    }
    stack.add(file);
    const targets = new Set();
    for (const dep of inputs[file].imports) {
      const [name] = dep.path.split(/[?#]/, 1);
      // esbuild treats imports guarded by try/catch as optional. A browser still needs the file.
      if (file.startsWith("public/") && dep.external && name.startsWith("/") && !name.startsWith("//")) {
        const asset = path.join(root, "public", path.posix.normalize(name));
        if (!fs.statSync(asset, { throwIfNoEntry: false })?.isFile()) {
          throw new Error("Missing browser import in " + file + ": " + dep.path);
        }
      }
      const target = dep.external ? web.get(name) : name;
      if (target && source.test(target) && Object.hasOwn(inputs, target)) targets.add(target);
    }
    onModule?.(file, [...targets].sort());
    edges += targets.size;
    for (const target of targets) {
      visit(target);
      // Feature modules may depend on shared code, never on application
      // bootstrap or operator scripts, even when the graph is acyclic.
      if (/^(lib|public|client|shared)\//.test(file) &&
          (target === "server.js" || target === "public/app.js" || target.startsWith("scripts/") ||
           (file.startsWith("public/") && target.startsWith("lib/")))) {
        throw new Error("Invalid feature dependency: " + file + " -> " + target);
      }
    }
    stack.delete(file);
    done.add(file);
  }
  for (const file of Object.keys(inputs).filter(name => source.test(name)).sort()) visit(file);
  return { modules: done.size, edges };
}

module.exports = { checkModuleCycles };
