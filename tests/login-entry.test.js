const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const script = fs.readFileSync(require.resolve("../public/login-entry.js"), "utf8");

function harness({ sessionId = "u1", sessionStatus = 200, status = 200, hash = "", browser = {} } = {}) {
  const controls = new Map();
  const node = key => {
    if (!controls.has(key)) controls.set(key, { disabled: true, value: "", addEventListener(name, fn) { this[name] = fn; }, querySelector: node });
    return controls.get(key);
  };
  const routes = [], requests = [], saved = new Map();
  const ui = { bindStatic() {}, text: String, message: (strings, n) => strings.join(String(n)) };
  vm.runInNewContext(script, {
    window: { StudyBridgeI18n: ui, addEventListener() {} }, URL, URLSearchParams, AbortSignal, ...browser,
    document: { querySelector: node, getElementById: node },
    location: { href: "https://example.test/login" + hash, assign: url => routes.push(url), replace: url => routes.push(url) },
    sessionStorage: { setItem: (key, value) => saved.set(key, value) },
    fetch: async (path, options) => {
      requests.push({ path, options });
      if (path.includes("config")) return { ok: true, json: async () => ({ enabled: true }) };
      if (path.includes("/me?")) return { ok: sessionStatus === 200, status: sessionStatus, json: async () => ({ user: { id: sessionId } }) };
      return { ok: status === 200, status, headers: { get: () => "15" }, json: async () => ({ user: { id: "u1" }, error: "Invalid login" }) };
    }
  });
  return { node, routes, requests, saved };
}
const event = { preventDefault() {} };
test("cold sign-in accepts SB ID, blocks duplicate submissions and confirms the session", async () => {
  const h = harness();
  h.node("authEmail").value = "SB123";
  h.node("authPassword").value = "fixture";
  assert.ok(h.requests.every(r => r.path.endsWith("/config")));
  const submit = h.node(".auth-card").submit;
  await Promise.all([submit(event), submit(event)]);
  const posts = h.requests.filter(r => r.options?.method === "POST");
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].options.body), { identifier: "SB123", password: "fixture" });
  assert.deepEqual(h.routes, ["/app?page=study"]);
});
test("failed or unconfirmed login keeps the form editable and displays feedback", async () => {
  for (const options of [{ sessionId: "other" }, { sessionStatus: 401 }, { sessionStatus: 503 }, { status: 429 }]) {
    const h = harness(options);
    await h.node(".auth-card").submit(event);
    assert.deepEqual(h.routes, []);
    assert.equal(h.node('[type="submit"]').disabled, false);
    assert.equal(h.node(".auth-feedback").hidden, false);
  }
});
test("registration, reset, Google and Office sharing retain their destinations", () => {
  const h = harness();
  h.node("authEmail").value = "person@example.test";
  h.node('[data-action="forgot-password"]').click();
  h.node('[data-action="google-login"]').onclick();
  assert.deepEqual(h.routes, ["/api/auth/google/start?mode=login"]);
  assert.equal(h.saved.get("studybridge.reset-email"), "person@example.test");
  assert.deepEqual(harness({ hash: "#office=example" }).routes, ["/login?authMode=login#office=example"]);
});

test("password sign-in works when native timeout signals are unavailable", async () => {
  const timers = [];
  for (const browser of [{ AbortSignal: {}, AbortController, setTimeout: fn => timers.push(fn) }, { AbortSignal: undefined }]) {
    const h = harness({ browser });
    assert.equal(h.node('[type="submit"]').disabled, false);
    await h.node(".auth-card").submit(event);
    assert.deepEqual(h.routes, ["/app?page=study"]);
    if (browser.AbortController) {
      const signal = h.requests[0].options.signal;
      timers[0]();
      assert.equal(signal.aborted, true);
    }
  }
});
