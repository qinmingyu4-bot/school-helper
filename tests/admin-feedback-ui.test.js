"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const flush = () => new Promise(resolve => setImmediate(resolve));
const issue = { id: "one", area: "study", action: "ask", code: "HTTP-500", firstAt: "2026-12-08T00:00:00Z",
  user: { id: "reader", name: "Reported issue" }, diagnostics: {}, mail: { state: "failed" }, status: "new", revision: 1 };
const resolved = { ...issue, status: "resolved", revision: 2 };

async function view() {
  let actor = "admin", inbox, list;
  const context = vm.createContext({
    URL, location: { href: "http://localhost/app" }, document: { addEventListener() {}, getElementById() { return null; } },
    StudyBridgeFeedbackContext: require("../public/feedback-context"),
    StudyBridgeI18n: { text: text => text, locale: () => "en" }
  });
  vm.runInContext(readFileSync(require.resolve("../public/feedback"), "utf8"), context);
  const calls = [];
  const ui = context.StudyBridgeFeedback.create({
    getUser: () => ({ id: actor }), isAdmin: () => true, mount: { querySelector: () => inbox },
    api: (url, request) => new Promise((resolve, reject) => calls.push({ url, request, resolve, reject }))
  });
  function mount(id = actor) {
    actor = id;
    if (inbox) inbox.isConnected = false;
    list = { setAttribute() {} };
    inbox = { addEventListener() {}, isConnected: true, querySelector: () => list };
    ui.sync();
    return inbox;
  }
  function refresh(element = inbox) {
    element.onclick({ target: { closest: selector => selector === "[data-feedback-refresh]" } });
  }
  function action(name, element = inbox) {
    const button = { dataset: { feedbackAction: name }, closest: () => ({ dataset: { feedbackIssue: "one" } }) };
    element.onclick({ target: { closest: selector => selector === "[data-feedback-action]" ? button : null } });
  }
  mount();
  refresh();
  calls[0].resolve({ issues: [issue] }); await flush();
  return { calls, refresh, action, mount, html: () => list.innerHTML };
}

test("feedback refresh and a late action cannot roll a newer issue revision back", async () => {
  const ui = await view();
  ui.refresh();
  ui.action("resolve");
  ui.calls[2].resolve({ issue: resolved }); await flush();
  ui.calls[1].resolve({ issues: [issue] }); await flush();
  assert.match(ui.html(), /data-feedback-action="reopen"/);
  ui.action("reopen");
  ui.refresh();
  ui.calls[4].resolve({ issues: [{ ...resolved, note: "Latest update", revision: 4 }] }); await flush();
  ui.calls[3].resolve({ issue: { ...issue, revision: 3 } }); await flush();
  assert.match(ui.html(), /Latest update/);
  assert.match(ui.html(), /data-feedback-action="reopen"/);
});

test("feedback action remains locked across a redraw and a failed request can be retried", async () => {
  const ui = await view();
  ui.action("resolve");
  ui.mount();
  ui.action("retry-mail");
  assert.equal(ui.calls.length, 2);
  assert.match(ui.html(), /data-feedback-action="retry-mail"[^>]*disabled/);
  ui.calls[1].reject(new Error("offline")); await flush();
  assert.match(ui.html(), /未能更新问题反馈/);
  ui.action("resolve");
  ui.calls[2].resolve({ issue: resolved }); await flush();
  assert.match(ui.html(), /data-feedback-action="reopen"/);
  assert.doesNotMatch(ui.html(), /未能更新问题反馈/);
});

test("feedback controls and pending responses from another admin cannot address the new inbox", async () => {
  const ui = await view();
  const first = ui.mount();
  ui.action("resolve");
  ui.mount("second");
  ui.refresh();
  ui.calls[2].resolve({ issues: [{ ...issue, note: "Second inbox" }] }); await flush();
  ui.action("resolve", first);
  ui.refresh(first);
  assert.equal(ui.calls.length, 3);
  ui.calls[1].resolve({ issue: resolved }); await flush();
  assert.match(ui.html(), /Second inbox/);
  assert.doesNotMatch(ui.html(), /data-feedback-action="reopen"/);
});
