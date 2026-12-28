const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
function javascriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? javascriptFiles(file) : /\.(?:js|mjs)$/.test(entry.name) ? [file] : [];
  });
}

const files = [
  path.join(root, "server.js"),
  ...["lib", "shared", "public", "scripts", "tests", "client"].flatMap((directory) => javascriptFiles(path.join(root, directory)))
];
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || `Could not check ${file}\n`);
    process.exit(1);
  }
}

for (const name of ["office-editor.min.js", "office-editor-LICENSE.txt"]) {
  if (!fs.existsSync(path.join(root, "public/vendor", name))) throw new Error(`Missing Office editor asset: ${name}; run npm run build:office.`);
}
const officeHash = require("node:crypto").createHash("sha256")
  .update(fs.readFileSync(path.join(root, "public/vendor/office-editor.min.js")))
  .digest("hex").slice(0, 24);
if (!fs.readFileSync(path.join(root, "public/office-loader.js"), "utf8")
  .includes(`/vendor/office-editor.min.js?asset=${officeHash}`)) {
  throw new Error("Office editor cache key is stale; run npm run build:office.");
}
const { pages, assets } = require("./check-entry-assets").checkEntryAssets(path.join(root, "public"));
for (const entry of ["index.html", "landing.html", "sample-course.html", "login.html"]) {
  if (!pages.includes(entry)) throw new Error("Missing release entry: public/" + entry);
}
const { modules, edges } = require("./check-module-cycles").checkModuleCycles(root);
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
if (pkg.version !== lock.version || pkg.version !== lock.packages[""].version) {
  throw new Error("Package and lockfile versions must match.");
}
if (!pkg.engines?.node || pkg.engines.node !== lock.packages[""].engines?.node) {
  throw new Error("Package and lockfile Node requirements must match.");
}
console.log(`Checked ${files.length} JavaScript files, package versions, ${pages.length} pages, ${assets} local targets, ${modules} modules and ${edges} dependencies.`);
