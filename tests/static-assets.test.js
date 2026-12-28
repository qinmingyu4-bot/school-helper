const assert = require("node:assert/strict");
const { test } = require("node:test");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { createStaticAssets, encodingFor } = require("../lib/static-assets");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };

async function serve(t, directory) {
  const assets = createStaticAssets(directory, mime);
  await assets.prepare();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    assets.send(req, res, url.pathname, url).catch(() => { res.writeHead(404); res.end(); });
  });
  return listen(t, server);
}

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (url, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: server.address().port, path: url, headers, method }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject); req.end();
  });
}

test("local landing preview serves the privacy page styles and keeps non-preview routes closed", async (t) => {
  const { createPreviewServer } = require("../scripts/landing-preview");
  const get = await listen(t, createPreviewServer());
  const page = await get("/privacy.html");
  assert.equal(page.status, 200);
  const policy = page.body.toString();
  assert.match(policy, /测试付款不会产生真实扣款。.*正式收银台完成付款会产生实际费用。.*到期手动续费/);
  assert.match(policy, /Test payments do not charge you.*Completing a live payment results in a real charge.*manual renewal/);
  assert.doesNotMatch(policy, /目前仅准备测试流程|不收取真实费用|currently support test flows only|with no real charges/i);
  assert.equal(policy.split('href="https://stripe.com/privacy"').length - 1, 2);
  const styles = [...page.body.toString().matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)];
  assert.ok(styles.some(([, url]) => url.split("?")[0] === "/privacy.css"));
  for (const [, url] of styles) {
    const css = await get(url);
    assert.equal(css.status, 200, url);
    assert.match(css.headers["content-type"], /^text\/css\b/);
    assert.ok(css.body.length > 0);
  }
  for (const url of ["/app.js", "/api/me"]) assert.equal((await get(url)).status, 404, url);
});

test("release entries preserve script order, CSS cascade and fonts with two immutable bundles", async (t) => {
  const get = await serve(t, path.resolve(__dirname, "../public"));
  for (const entry of ["index", "landing", "sample-course", "login"]) {
    const html = await get(`/${entry}.html`, { "accept-encoding": "br, gzip" });
    assert.equal(html.headers["cache-control"], "no-store");
    const text = zlib.brotliDecompressSync(html.body).toString();
    const scripts = [...text.matchAll(/<script[^>]+src="([^"]+)"[^>]*>/g)];
    const styles = [...text.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)];
    assert.equal(scripts.length, 1); assert.match(scripts[0][0], / defer/); assert.equal(styles.length, 1);
    const js = await get(scripts[0][1]);
    assert.match(js.headers["cache-control"], /immutable/);
    new vm.Script(js.body.toString()); // Concatenated UMD/IIFEs must remain valid JavaScript.
    const original = await fs.readFile(path.resolve(__dirname, `../public/${entry}.html`), "utf8");
    let previous = -1;
    for (const script of original.matchAll(/<script[^>]+src="([^"?]+)[^"]*"/g)) {
      const offset = js.body.indexOf(`/* ${script[1]} */`);
      assert.ok(offset > previous, `${script[1]} dependency order`); previous = offset;
    }
    const css = (await get(styles[0][1])).body.toString();
    if (entry === "index") {
      assert.ok(css.indexOf("--ink: #071b3a") < css.indexOf(".admin-"));
      assert.match(css, /url\("\/vendor\/katex-0\.18\.2\/fonts\/KaTeX_Main-Regular\.woff2"\)/);
    }
    for (const match of css.matchAll(/url\(["']?(\/[^)"']+)/g)) assert.equal((await get(match[1])).status, 200, match[1]);
    for (const encoding of ["gzip", "br"]) {
      const zipped = await get(scripts[0][1], { "accept-encoding": encoding });
      const decoded = encoding === "br" ? zlib.brotliDecompressSync(zipped.body) : zlib.gunzipSync(zipped.body);
      assert.deepEqual(decoded, js.body);
      assert.ok(zipped.body.length < js.body.length * 0.4);
      assert.equal(zipped.headers.vary, "Accept-Encoding");
      const head = await get(scripts[0][1], { "accept-encoding": encoding }, "HEAD");
      assert.equal(head.body.length, 0); assert.equal(Number(head.headers["content-length"]), zipped.body.length);
    }
    const unchanged = await get(scripts[0][1], { "if-none-match": js.headers.etag });
    assert.equal(unchanged.status, 304); assert.equal(unchanged.body.length, 0);
  }
  const plain = await get("/app.js?v=old");
  const officeLoader = await fs.readFile(path.resolve(__dirname, "../public/office-loader.js"), "utf8");
  const officeURL = officeLoader.match(/"(\/vendor\/office-editor\.min\.js\?asset=[a-f0-9]+)"/)[1];
  const office = await get(officeURL);
  assert.equal(office.status, 200);
  assert.match(office.headers["cache-control"], /immutable/);
  assert.deepEqual(office.body, await fs.readFile(path.resolve(__dirname, "../public/vendor/office-editor.min.js")));
  assert.match((await get("/vendor/office-editor.min.js?asset=stale")).headers["cache-control"], /must-revalidate/);
  assert.match(plain.headers["cache-control"], /must-revalidate/);
  assert.equal((await get("/app.js?v=old", { "if-none-match": plain.headers.etag })).status, 304);
  assert.equal((await get("/push-worker.js")).headers["cache-control"], "no-store");
  assert.equal((await get("/index.html", { "if-none-match": "*" })).status, 200);
  assert.equal((await get("/app.js", { "accept-encoding": "*;q=0" })).status, 406);
  assert.equal((await get("/app.js", {}, "POST")).status, 405);
  assert.equal((await get("/assets/stale.js")).status, 404);
});

test("content changes invalidate entry URLs without a package-version bump; old query strings cannot become immutable", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-assets-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const html = '<link rel="stylesheet" href="/theme.css?v=old"><script src="/code.js?v=old"></script><img src="/icon.svg">';
  await Promise.all([fs.writeFile(path.join(dir, "index.html"), html), fs.writeFile(path.join(dir, "landing.html"), html),
    fs.writeFile(path.join(dir, "sample-course.html"), html), fs.writeFile(path.join(dir, "login.html"), html),
    fs.writeFile(path.join(dir, "code.js"), 'var release = 1;'), fs.writeFile(path.join(dir, "theme.css"), 'body { color: red; }'),
    fs.writeFile(path.join(dir, "icon.svg"), '<svg/>')]);
  const first = await serve(t, dir), before = (await first("/index.html")).body.toString();
  const icon = before.match(/src="(\/icon[^\"]+)"/)[1];
  assert.match((await first(icon)).headers["cache-control"], /immutable/);
  await Promise.all([fs.writeFile(path.join(dir, "code.js"), 'var release = 2;'), fs.writeFile(path.join(dir, "theme.css"), 'body { color: blue; }'), fs.writeFile(path.join(dir, "icon.svg"), '<svg>new</svg>')]);
  const second = await serve(t, dir), after = (await second("/index.html")).body.toString();
  assert.notEqual(before.match(/\/assets\/[^\"]+\.js/)[0], after.match(/\/assets\/[^\"]+\.js/)[0]);
  assert.notEqual(before.match(/\/assets\/[^\"]+\.css/)[0], after.match(/\/assets\/[^\"]+\.css/)[0]);
  assert.match((await second(icon)).headers["cache-control"], /must-revalidate/);
});

test("compression negotiation respects exclusions, quality preferences and identity", () => {
  assert.equal(encodingFor("br;q=0, gzip", true), "gzip");
  assert.equal(encodingFor("gzip;q=0.5, br;q=0.8, identity;q=0.1", true), "br");
  assert.equal(encodingFor("", true), "identity");
  assert.equal(encodingFor("gzip;q=0, br;q=0", true), "identity");
  assert.equal(encodingFor("*;q=0, gzip", true), "gzip");
  assert.equal(encodingFor("identity;q=0, gzip", false), undefined);
});

test("workspace entry serves a bilingual loading screen before the bundled script runs", async () => {
  const assets = createStaticAssets(path.resolve(__dirname, "../public"), mime);
  await assets.prepare();
  const url = new URL("http://localhost/index.html");
  let body;
  await assets.send({ method: "GET", headers: {} }, {
    writeHead(status) { assert.equal(status, 200); },
    end(buffer) { body = buffer.toString(); }
  }, url.pathname, url);
  assert.match(body, /<script[^>]+src="\/assets\/app\.[^"]+\.js" defer>/);
  assert.match(body, /<div id="root">\s*<main class="app-startup">\s*<h1>StudyBridge<\/h1>/);
  assert.match(body, /<p role="status">\s*<span lang="zh-CN">正在打开学习空间…<\/span>\s*<span lang="en">Opening your workspace…<\/span>/);
});

test("older entry links still return the disabled shims and validate cached copies", async (t) => {
  const get = await serve(t, path.resolve(__dirname, "../public"));
  for (const [name, marker, versions] of [
    ["page-restore-patch", "__studybridgePageRestorePatch", ["20261005-1", "20261006-2", "20261007-3"]],
    ["student-final-router", "__studybridgeStudentFinalRouterShim", ["20261007-1"]],
    ["student-navigation-rescue", "__studybridgeStudentNavigationRescue", ["20261007-3"]],
    ["student-sidebar-force-router", "__studybridgeForceRouter", ["20261007-force-1"]]
  ]) {
    const url = "/" + name + ".js";
    const original = await get(url);
    assert.equal(original.status, 200, url);
    assert.ok(original.headers.etag, url);
    assert.match(original.body.toString(), new RegExp(marker + '\\s*=\\s*"disabled-'), url);
    for (const version of versions) {
      const link = url + "?v=" + version;
      const response = await get(link);
      assert.equal(response.status, 200, link);
      assert.deepEqual(response.body, original.body, link);
      assert.match(response.headers["cache-control"], /must-revalidate/, link);
      const head = await get(link, {}, "HEAD");
      assert.equal(head.status, 200, link);
      assert.equal(head.headers.etag, original.headers.etag, link);
      assert.equal(Number(head.headers["content-length"]), original.body.length, link);
      assert.equal(head.body.length, 0, link);
      const cached = await get(link, { "if-none-match": original.headers.etag });
      assert.equal(cached.status, 304, link);
      assert.equal(cached.body.length, 0, link);
    }
  }
});

test("the grade workspace has a single ordered chunk with a revalidating v1 fallback", async t => {
  const get = await serve(t, path.resolve(__dirname, "../public"));
  const page = (await get("/index.html")).body.toString();
  const app = (await get(page.match(/\/assets\/app\.[a-f0-9]{24}\.js/)[0])).body.toString();
  const chunk = app.match(/\/assets\/grade-planner\.v1\.js\?asset=([a-f0-9]{24})/);
  assert.ok(chunk);
  assert.doesNotMatch(app, /\/\* \/grade-(?:locations|planner-model|planner)\.js \*\//);
  assert.doesNotMatch(page, /grade-planner\.v1\.js/);
  const response = await get(chunk[0]);
  assert.equal(response.status, 200);
  assert.match(response.headers["cache-control"], /immutable/);
  assert.equal(require("node:crypto").createHash("sha256").update(response.body).digest("hex").slice(0, 24), chunk[1]);
  const old = await get(chunk[0].split("?")[0] + "?asset=old");
  assert.match(old.headers["cache-control"], /must-revalidate/);
  assert.deepEqual(old.body, response.body);
  const root = { document: { getElementById: () => null } };
  root.window = root;
  vm.runInNewContext(response.body.toString(), root);
  assert.ok(root.StudyBridgeGradeLocations && root.StudyBridgeGrades);
  assert.equal(typeof root.StudyBridgeGradePlanner.mount, "function");
});

test("all 54 legacy asset URLs retain their original bytes and validate old cache keys", async t => {
  const base = path.resolve(__dirname, "../public");
  const get = await serve(t, base);
  const inventory = await fs.readFile(path.resolve(__dirname, "../docs/legacy-assets.md"), "utf8");
  const files = new Set([...inventory.matchAll(/^\| \d+ \| `public\/([^/`]+\.(?:js|css))` \|/gm)].map(m => m[1]));
  assert.equal(files.size, 54);
  for (const name of files) {
    const bytes = await fs.readFile(path.join(base, name));
    const url = "/" + name, old = url + "?v=20261008";
    const current = await get(url);
    assert.equal(current.status, 200, url);
    assert.deepEqual(current.body, bytes, url);
    const previous = await get(old);
    assert.equal(previous.status, 200, old);
    assert.deepEqual(previous.body, bytes, old);
    assert.ok(current.headers.etag);
    assert.equal(previous.headers.etag, current.headers.etag);
    assert.match(previous.headers["cache-control"], /must-revalidate/, url);
    assert.equal((await get(old, {"if-none-match":current.headers.etag})).status, 304, old);
  }
});
