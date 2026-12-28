const workspace = require("./helpers/workspace");
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { startGoogleOAuth, verifyGoogleOAuth } = require('../lib/google-oauth');
const source = workspace.source("core/boot");
const handler = workspace.actions("account/actions", "account/session-actions");
const requestWithTimeout = source.slice(source.indexOf('  async function apiWithTimeout('), source.indexOf('  function loadLoginConfig('));
function harness(action, fail = false, logoutResult) {
  const calls = [], state = { user: { id: 'alice' }, page: 'study', toast: '' };
  const cleanup = new Proxy({}, { get: (_, key) => () => calls.push(key) });
  const location = { href: 'https://example.test/login?page=classmates&classmateChat=chat_123', replace: p => calls.push(p) };
  const original = { value: 'draft' };
  const mailboxView = require('../public/mailbox-assistant').create({
    getUser: () => state.user, field: id => id === 'emailOriginal' ? original : null
  });
  mailboxView.html();
  mailboxView.reply.capture();
  const savedReply = () => {
    original.value = '';
    mailboxView.reply.restore();
    return original.value;
  };
  let expire;
  const context = workspace.context({ action, state, URL, URLSearchParams, AbortController, location, ui: { text: x => x }, esc: String,
    window: { setTimeout: (callback) => { expire = callback; }, clearTimeout() {} },
    api: async (path, options) => {
      calls.push('request');
      if (path === '/api/auth/logout') {
        assert.equal(options.method, 'POST');
        if (fail === 'timeout') await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
      }
      if (fail) throw Error('offline');
      if (path === '/api/auth/logout') return logoutResult;
      return { user: state.user };
    },
    $: () => ({ value: '' }), isAdmin: () => false,
    officeTools: { takeSharedLink: () => null }, creativeTools: {reset() {}},
    loadPage: async (page, options = {}) => {
      calls.push(page);
      if (options.classmateChat || options.scheduleItem) calls.push(options.classmateChat || options.scheduleItem);
      location.href = 'https://example.test/app?page=' + page;
    },
    classmatePendingMessages: new Map([["chat", { content: "pending" }]]),
    studyDrafts: {clear:()=>calls.push("clearStudyDrafts")}, learningLoop: cleanup, classmateNotifications: cleanup, dmAttachments: cleanup, mailboxView,
    appearanceController: cleanup, studyHistoryCache: new Map([["kept", "history"]]), scheduleQuickRequest: null, scheduleExtractionRequest: null,
    cancelScheduleVoice() {}, uploadPreviewUrls: new Map(), clearTimeout, learningStyleTimer: null,
    learningStyleEditor: null, studyReplies: new Map(), deferredStudyReply: {}, deferredStudyTasks: true, pageLoadGeneration: 1, studyTasks: {clear:()=>calls.push("clearTasks")}, releaseStudyView:()=>calls.push("releaseStudyView"), localStorage: cleanup,
    setToast: message => { state.toast = message; }, render: () => calls.push('render'),
    root: { querySelector: () => null, insertAdjacentHTML: () => calls.push('notice') }
  });
  const entry = source.slice(source.indexOf('  function loadEntryPage('), source.indexOf('  async function boot('));
  context.canAccessAdminConsole = () => context.isAdmin();
  context.feedbackView = { hasLink: () => false };
  context.STUDENT_PAGES = ['study', 'schedule', 'classmates'];
  const push = source.slice(source.indexOf('  function openPushLink('), source.indexOf('  if ("serviceWorker" in navigator)'));
  context.window.StudyBridgeI18n = context.ui;
  vm.runInContext(fs.readFileSync(require.resolve("../public/login-session"), "utf8"), context);
  vm.runInContext(handler + requestWithTimeout + entry + push, context);
  const button = { dataset: { action }, isConnected: true };
  return { calls, state, context, button, savedReply, run: () => context.handleAction(button), expire: () => expire() };
}
for (const problem of ['network error', 'timeout']) {
  test(`sign-out ${problem} keeps workspace and drafts and lets Settings offer retry`, async () => {
    const h = harness('logout', problem);
    const result = h.run();
    if (problem === 'timeout') h.expire();
    assert.equal(await result, false);
    assert.deepEqual(h.calls, ['request']);
    assert.equal(h.context.pageLoadGeneration, 1);
    assert.equal(h.context.studyHistoryCache.get('kept'), 'history');
    assert.equal(h.savedReply(), 'draft'); assert.ok(!h.calls.includes('clearStudyDrafts'));
    assert.equal(h.context.classmatePendingMessages.size, 1);
    assert.equal(h.state.user.id, 'alice');
    assert.equal(h.button.disabled, false);
  });
}
test('only confirmed hosted beta sign-out stays on the signed-out page', async () => {
  for (const flag of [true, false, 'true']) {
    const h = harness('logout', false, { ok: true, betaSignedOut: flag });
    assert.equal(await h.run(), true);
    assert.equal(h.calls[0], 'request');
    assert.ok(h.calls.includes('clearStudyDrafts'));
    assert.equal(h.calls.at(-1), flag === true ? '/beta/signed-out' : '/login');
  }
});
test('successful sign-out confirms invalidation before clearing private client state', async () => {
  const h = harness('logout'); assert.equal(await h.run(), true);
  assert.equal(h.context.pageLoadGeneration, 2);
  assert.ok(h.calls.includes('clearTasks') && h.calls.includes('releaseStudyView'));
  assert.equal(h.context.classmatePendingMessages.size, 0);
  assert.equal(h.calls[0], 'request'); assert.equal(h.calls.at(-1), '/login'); assert.ok(h.calls.includes('clearStudyDrafts'));
  assert.equal(h.savedReply(), ''); assert.equal(h.context.studyHistoryCache.size, 0);
  assert.equal(h.context.deferredStudyReply, null); assert.equal(h.context.deferredStudyTasks, false);
});
for (const [page, key, id] of [['classmates', 'classmateChat', 'chat_123'], ['schedule', 'scheduleItem', 'event_123']]) {
  test(`password login resumes the exact ${page} notification after URL rewriting`, async () => {
    const h = harness('login'); h.context.location.href = `https://example.test/login?page=${page}&${key}=${id}`;
    await h.run(); assert.deepEqual(h.calls, ['request', 'request', page, id]);
  });
  test(`Google signed state preserves the allowlisted ${page} destination`, () => {
    const oauth = startGoogleOAuth({ mode: 'login', target: { page, [key]: id, redirect: 'https://evil.test' } });
    const verified = verifyGoogleOAuth(oauth.state, oauth.cookie);
    assert.deepEqual(verified.target, { page, [key]: id });
    assert.throws(() => verifyGoogleOAuth(oauth.state + 'tampered', oauth.cookie));
  });
}
test('Google state rejects external or malformed destinations', () => {
  for (const target of [{ page: 'https://evil.test', classmateChat: 'x' }, { page: 'schedule', scheduleItem: '//evil.test' }]) {
    const oauth = startGoogleOAuth({ mode: 'login', target });
    assert.deepEqual(verifyGoogleOAuth(oauth.state, oauth.cookie).target, {});
  }
});

test('main user management entry resumes through password and Google sign-in', async () => {
  const h = harness('login');
  h.context.isAdmin = () => true;
  h.context.location.href = 'https://example.test/login?page=admin&section=users';
  h.context.$ = id => ({ value: '', focus: () => h.calls.push(id) });
  h.context.loadPage = async page => { h.state.page = page; h.calls.push(page); };
  await h.run();
  assert.equal(h.state.mode, 'admin');
  assert.deepEqual(h.calls, ['request', 'request', 'admin', 'adminUsersTitle']);

  const oauth = startGoogleOAuth({ mode: 'login', target: { page: 'admin', section: 'users', redirect: 'ignored' } });
  assert.deepEqual(verifyGoogleOAuth(oauth.state, oauth.cookie).target, { page: 'admin', section: 'users' });
});

test('workspace sign-in requires the same account on a subsequent request', async () => {
  const h = harness('login');
  h.context.api = async () => { throw Object.assign(new Error('missing session'), { status: 401 }); };
  await assert.rejects(h.context.confirmWorkspaceSession('alice'), /Cookie/);
  h.context.api = async () => ({ user: { id: 'bob' } });
  await assert.rejects(h.context.confirmWorkspaceSession('alice'), /登录状态已变更/);
});
