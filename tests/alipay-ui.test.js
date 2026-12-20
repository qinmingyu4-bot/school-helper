const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createController, alipayMarkup } = require("../public/billing");
const state = { userId: "alice", configured: true, visible: true, canCheckout: true, csrfToken: "csrf", realCharges: true, pricesApproved: true, termsVersion: "approved-v1",
  passes: { status: "none", plans: [{ id: "month", amount: 1999 }, { id: "semester", amount: 6999 }] } };
test("Alipay UI sends separate endpoint, consent, terms version and plan, without card subscription actions", async () => {
  const calls = [], redirects = [];
  const controller = createController({ channel: "alipay", getUser: () => ({ id: "alice" }), makeId: () => "request-alipay-1", redirect: (url) => redirects.push(url),
    request: async (path, options) => { calls.push({ path, options }); return path === "/api/billing/alipay" ? { alipay: state } : { url: "https://checkout.stripe.com/c/pay/fixture" }; } });
  await controller.activate(); await controller.act("checkout", false, "month"); assert.equal(calls.length, 1);
  for (const action of ["portal", "resume", "pass-checkout"]) await controller.act(action, true, "month");
  await controller.act("checkout", true, "lifetime"); assert.equal(calls.length, 1);
  await controller.act("checkout", true, "semester");
  assert.equal(calls[1].path, "/api/billing/alipay/checkout"); assert.equal(calls[1].options.headers["x-csrf-token"], "csrf");
  assert.deepEqual(calls[1].options.body, { userId: "alice", plan: "semester", consent: true, requestId: "request-alipay-1", termsVersion: "approved-v1" });
  assert.equal(redirects.length, 1);
});
test("Alipay draft/closed UI disables purchases, distinguishes real charges and hides owner panel for other users", async () => {
  const markup = alipayMarkup({ data: { ...state, canCheckout: false, pricesApproved: false }, busy: false }, false);
  assert.match(markup, /data-alipay-action="checkout"[^>]*disabled/g); assert.match(markup, /data-alipay-consent[^>]*disabled/);
  assert.match(markup, /Draft prices|草案价格/); assert.match(markup, /real payment|真实付款/);
  assert.equal(alipayMarkup({ data: { ...state, visible: false } }, false), "");
  let calls = 0;
  const controller = createController({ channel: "alipay", getUser: () => ({ id: "alice" }), request: async () => { calls++; return { alipay: { ...state, canCheckout: false } }; } });
  await controller.activate(); await controller.act("checkout", true, "month"); assert.equal(calls, 1);
});
test("Alipay late redirects are ignored after settings close or account switch", async () => {
  for (const action of ["close", "switch"]) {
    let resolve, user = { id: "alice" }; const pending = new Promise((done) => { resolve = done; }), redirects = [];
    const controller = createController({ channel: "alipay", getUser: () => user, makeId: () => "alipay-request-late", redirect: (url) => redirects.push(url),
      request: async (path) => path === "/api/billing/alipay" ? { alipay: state } : pending });
    await controller.activate(); const work = controller.act("checkout", true, "month");
    if (action === "close") controller.suspend(); else user = { id: "bob" };
    resolve({ url: "https://checkout.stripe.com/c/pay/fixture" }); await work; assert.equal(redirects.length, 0);
  }
});

test("plan chooser submits the selected pass and only redirects after explicit consent", async () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const ui = require("../public/i18n");
  const listeners = {}, calls = [], redirects = [];
  const dialog = {
    open: false, innerHTML: "", setAttribute() {}, remove() {},
    addEventListener(name, handler) { listeners[name] = handler; },
    showModal() { this.open = true; },
    querySelector() { return { focus() {} }; }
  };
  const host = { document: { createElement: () => dialog, querySelector: () => null, body: { append() {} } },
    location: { assign: url => redirects.push(url) }, StudyBridgeI18n: ui, StudyBridgeBilling: require("../public/billing") };
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/plus-plans"), "utf8"), host);
  const request = async (path, options) => {
    calls.push({ path, options });
    return options ? { url: "https://checkout.stripe.com/c/pay/fixture" } : { alipay: { ...state,
      passes: { plans: [{ id: "semester", days: 120, amount: 6999, currency: "cad" }] } } };
  };
  const click = action => listeners.click({ target: { closest: () => ({ dataset: { planAction: action } }) } });
  host.StudyBridgePlusPlans.open({ getUser: () => ({ id: "alice" }), request });
  await new Promise(setImmediate);
  assert.match(dialog.innerHTML, /data-plan-action="orders"/);
  click("semester");
  assert.match(dialog.innerHTML, /真实付款|real payment/i);
  assert.doesNotMatch(dialog.innerHTML, /不会真实扣款|no real charge/i);
  assert.equal(dialog.innerHTML.match(/data-plan-action="orders"/g)?.length, 1);
  assert.match(dialog.innerHTML, /69.99/);
  assert.match(dialog.innerHTML, /data-plan-action="checkout"[^>]*disabled/);
  click("checkout");
  assert.equal(calls.length, 1);
  listeners.change({ target: { matches: () => true, checked: true } });
  click("checkout"); click("checkout");
  await new Promise(setImmediate);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, "/api/billing/alipay/checkout");
  assert.equal(calls[1].options.body.plan, "semester");
  assert.equal(calls[1].options.body.termsVersion, state.termsVersion);
  assert.deepEqual(redirects, ["https://checkout.stripe.com/c/pay/fixture"]);
  listeners.close();
});

test("viewing existing orders from the plan chooser never starts checkout", async () => {
  const actions = {};
  const dialog = {
    setAttribute() {}, remove() {}, querySelector: () => ({ focus() {} }),
    addEventListener(name, handler) { actions[name] = handler; },
    showModal() { this.open = true; },
    close() { this.open = false; actions.close(); }
  };
  const host = {
    document: { createElement: () => dialog, querySelector: () => null, body: { append() {} } },
    StudyBridgeI18n: require("../public/i18n"), StudyBridgeBilling: require("../public/billing")
  };
  require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../public/plus-plans"), "utf8"), host);
  let opened = 0;
  const calls = [];
  host.StudyBridgePlusPlans.open({
    getUser: () => ({ id: "alice" }),
    billing() { opened++; },
    async request(path) { calls.push(path); return { alipay: { ...state, previewOnly: true, realCharges: false } }; }
  });
  await new Promise(setImmediate);
  assert.match(dialog.innerHTML, /data-plan-action="orders"/);
  actions.click({ target: { closest: () => ({ dataset: { planAction: "orders" } }) } });
  assert.equal(opened, 1);
  assert.equal(dialog.open, false);
  assert.deepEqual(calls, ["/api/billing/alipay"]);
});
