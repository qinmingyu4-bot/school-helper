const assert = require("node:assert/strict");
const { test } = require("node:test");
const vm = require("node:vm");
const source = require("node:fs").readFileSync(require.resolve("../public/grade-loader"), "utf8");

function fixture(lang = "zh-CN") {
  const scripts = [], mounts = [], timers = new Set();
  const element = () => ({
    dataset: {}, isConnected: true, setAttribute() {}, remove() { this.removed = true; },
    replaceChildren(...nodes) { this.nodes = nodes; }
  });
  const window = {}, document = {
    documentElement: { lang }, head: { append: item => scripts.push(item) }, createElement: element
  };
  vm.runInNewContext(source, {
    window, document,
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  function success() {
    window.StudyBridgeGradePlanner = { mount(host) { mounts.push(host); host.dataset.mounted = "true"; } };
    scripts.at(-1).onload();
  }
  return { mount: window.StudyBridgeGradeLoader.mount, scripts, mounts, timers, success, element };
}

test("grade loading is demand-only, shared and checks the current page and account on completion", async () => {
  const h = fixture();
  assert.equal(h.scripts.length, 0);
  const [left, switched, current] = [h.element(), h.element(), h.element()];
  const ready = Promise.all([h.mount(left), h.mount(switched), h.mount(current), h.mount(current)]);
  left.isConnected = false;
  switched.dataset.userId = "other";
  assert.equal(h.scripts.length, 1);
  h.success();
  await ready;
  assert.deepEqual(h.mounts, [current]);
  assert.equal(h.timers.size, 0);
  await h.mount(current);
  await h.mount(h.element());
  assert.equal(h.mounts.length, 2);
  assert.equal(h.scripts.length, 1);
});

for (const failure of ["timeout", "error", "missing export"]) {
  test("the grade planner offers one retry after " + failure, async () => {
    const h = fixture("en"), host = h.element();
    const ready = h.mount(host);
    assert.match(host.nodes[0].textContent, /Loading/);
    if (failure === "timeout") [...h.timers][0]();
    else if (failure === "error") h.scripts[0].onerror();
    else h.scripts[0].onload();
    await ready;
    assert.equal(h.scripts[0].removed, true);
    assert.equal(h.timers.size, 0);
    const retry = host.nodes[1];
    assert.equal(retry.textContent, "Retry");
    await h.mount(host);
    assert.equal(h.scripts.length, 1);
    retry.onclick();
    retry.onclick();
    assert.equal(h.scripts.length, 2);
    h.success();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.mounts, [host]);
  });
}

test("grade loading and retry keep the workspace deadline button in its original slot", async () => {
  const h = fixture(), host = h.element(), daily = h.element();
  host.querySelector = selector => selector === ":scope > .daily-entry" ? daily : null;
  const ready = h.mount(host);
  assert.equal(host.nodes[0], daily);
  h.scripts[0].onerror();
  await ready;
  assert.equal(host.nodes[0], daily);
  host.nodes[2].onclick();
  assert.equal(host.nodes[0], daily);
  h.success();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.nodes[0], daily);
  assert.equal(host.nodes[1].removed, true);
  assert.deepEqual(h.mounts, [host]);
});
