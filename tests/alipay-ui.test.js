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
  assert.deepEqual(calls[1].options.body, { userId: "alice", plan: "semester", consent: true, requestId: "request-alipay-1", termsVersion: "approved-v1", realCharges: true });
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

test("refreshing the payment mode clears test consent before live checkout", async t => {
  const { mount } = require("../public/billing");
  const events = {}, sent = [];
  const container = {ownerDocument:{}, addEventListener(name, listener){events[name]=listener;}};
  let live = false;
  const view = mount({container, getUser:()=>({id:"alice"}), request:async (route, options)=>{
    if (options) sent.push(options.body);
    return {billing:{userId:"alice",configured:false},alipay:{...state,realCharges:live}};
  }});
  t.after(()=>view.dispose());
  const click = action => events.click({target:{closest:()=>({dataset:{alipayAction:action,passPlan:"month"}})}});
  const agree = () => events.change({target:{matches:s=>s==="[data-alipay-consent]",checked:true}});
  await view.activate();
  agree();
  live = true;
  click("refresh");
  await new Promise(setImmediate);
  assert.doesNotMatch(container.innerHTML,/data-alipay-consent checked/);
  click("checkout");
  assert.deepEqual(sent,[]);
  agree();
  click("checkout");
  assert.equal(sent[0].realCharges,true);
});

test("both languages distinguish the live and simulated price, tax and renewal terms", t => {
  const ui = require("../public/i18n");
  const prior = ui.getLanguage();
  t.after(() => ui.setLanguage(prior,false));
  const policy = require("node:fs").readFileSync(require.resolve("../public/privacy.html"),"utf8");
  assert.match(policy,/测试付款不会产生真实扣款。.*正式收银台完成付款会产生实际费用。.*到期手动续费/);
  assert.match(policy,/Test payments do not charge you.*Completing a live payment results in a real charge.*manual renewal/);
  for (const language of ["zh-CN","en"]) {
    ui.setLanguage(language,false);
    const live = alipayMarkup({data:state},false);
    const testMode = alipayMarkup({data:{...state, realCharges:false}},false);
    const testNotice = language === "en" ? /no real charge/i : /不会真实扣款/;
    assert.match(live,language === "en" ? /taxes.*real payment.*manual renewal/i : /税费.*真实付款.*手动续费/);
    assert.doesNotMatch(live,testNotice);
    assert.match(testMode,testNotice);
    for (const view of [live,testMode]) {
      assert.match(view,/19\.99/);
      assert.match(view,/69\.99/);
      assert.match(view,/30.*120/);
    }
  }
});

test("missing or contradictory payment mode never advertises free test checkout and keeps order refresh", async t => {
  const ui = require("../public/i18n");
  const language = ui.getLanguage();
  t.after(() => ui.setLanguage(language,false));
  for (const locale of ["en", "zh-CN"]) {
    ui.setLanguage(locale,false);
    for (const bad of [{realCharges:undefined}, {realCharges:null}, {mode:"live",realCharges:false}, {mode:"test",realCharges:true}]) {
      const data = {...state,...bad};
      const html = alipayMarkup({data, busy:false},true);
      assert.doesNotMatch(html,/不会真实扣款|真实付款|no real charge|real payment|data-alipay-action="checkout"|data-alipay-consent/);
      assert.match(html,/data-alipay-action="refresh"/);
      const calls = [];
      const controller = createController({channel:"alipay", getUser:()=>({id:"alice"}), makeId:()=>"offline-request",
        request:async path=>{calls.push(path);return {alipay:data};}});
      await controller.activate();
      assert.equal(controller.snapshot().data.canCheckout,false);
      await controller.act("checkout",true,"month");
      assert.deepEqual(calls,["/api/billing/alipay"]);
      await controller.act("refresh");
      assert.deepEqual(calls,["/api/billing/alipay","/api/billing/alipay/refresh"]);
      assert.equal(controller.snapshot().data.canCheckout,false);
    }
  }
});
