const test = require("node:test");
const assert = require("node:assert/strict");
const ui = require("../public/i18n");
const createAdminPage = require("../public/admin-page");

function renderControl(user, accountManagementUrl) {
  return createAdminPage({ state: { admin: { accountManagementUrl } }, ui, esc: String }).userLevelControl(user);
}

test("main user rows expose all account levels and protect the creator", () => {
  for (const [role, membershipTier, selected] of [
    ["student", "standard", "standard"], ["student", "plus", "plus"], ["co-admin", "plus", "co-admin"]
  ]) {
    const html = renderControl({ id: "target", email: "target@example.test", role, membershipTier });
    assert.match(html, /<label[^>]*>用户身份<select/);
    assert.match(html, /<option value="co-admin"/);
    assert.match(html, new RegExp('value="' + selected + '" selected'));
    assert.match(html, /data-action="set-user-membership" data-id="target"/);
  }
  assert.equal(renderControl({ role: "admin" }), "");
});

test("beta user rows link to the authoritative main-site user list", () => {
  const url = "https://main.example.test/app?page=admin&section=users";
  const html = renderControl({ role: "student" }, url);
  assert.ok(html.includes('href="' + url + '"'));
  assert.doesNotMatch(html, /data-user-level|set-user-membership/);
});

function actionHarness(action) {
  const fs = require("node:fs"), vm = require("node:vm");
  const source = fs.readFileSync(require.resolve("../public/app"),"utf8");
  const handler = source.slice(source.indexOf("  async function handleAction("),source.indexOf("  function keepLatestAfterFontLoad("));
  const state = {user:{id:"owner",role:"admin"},mode:"admin",page:"admin",admin:{},status:"original"};
  const requests=[], events=[], pending=Promise.withResolvers();
  const deps = {ui,state,pageLoadGeneration:1,adminMembershipPending:new Set(),
    crypto:require("node:crypto"), $:()=>({value:"example",validity:{valid:true}}),
    esc:String, root:{querySelector:()=>null,insertAdjacentHTML:()=>events.push("notice")},
    updateAdminMembershipLabels(){}, mergeAdminMembership:()=>events.push("merge"),isAdmin:()=>state.user?.role==="admin",getVisit:()=>deps.pageLoadGeneration,
    api:(path,options)=>{ requests.push({path,options});return pending.promise; },
    alert:()=>events.push("alert"),setToast:()=>events.push("toast"),render:()=>events.push("render"),
    loadPage:page=>events.push(page),confirmGift:async()=>true};
  // Load the same action maps the shared entry point checks before admin actions.
  deps.studyCourseActions = require("../public/study-course-actions")(deps);
  deps.classmateActions = require("../public/classmates-page")(deps).classmateActions;
  Object.assign(deps,createAdminPage(deps));
  const act = vm.runInNewContext(handler+"\nhandleAction",deps);
  const button = {dataset:{action,id:"test",userId:"target",requestId:"r"}};
  return {deps,pending,requests,events,button,act:()=>act(button)};
}

for (const action of ["admin-refresh","reset-password","grant-storage"]) {
  test("leaving admin during "+action+" cannot expose a receipt, continue a write or reload",async()=>{
    const h=actionHarness(action);
    const response=h.act();
    const started=h.requests.length;
    h.deps.pageLoadGeneration++;
    h.pending.resolve({temporaryPassword:"synthetic"});
    await response;
    assert.deepEqual(h.events,[]);
    assert.equal(h.deps.state.status,"original");
    assert.equal(h.requests.length,started);
    assert.equal(started,1);
    assert.equal(Boolean(h.button.disabled),false);
  });
}

test("admin reset accepts a single click from the same visit and rejects a reduced role",async()=>{
  const h=actionHarness("reset-password");
  h.deps.state.user.role="co-admin";
  const previous=h.act();
  h.deps.state.user.role="admin";
  const first=h.act(),second=h.act();
  h.pending.resolve({temporaryPassword:"synthetic"});
  await Promise.all([previous,first,second]);
  assert.equal(h.requests.length,1);
  assert.deepEqual(h.events,["alert","admin"]);
});

function membershipHarness() {
  const h = actionHarness("set-user-membership");
  const select = {value:"plus", dataset:{current:"standard"}};
  const status = {classList:{remove(){},add(){}}};
  const target = {id:"test", membershipTier:"standard",role:"student"};
  h.deps.state.admin = {users:[target],membershipCsrfToken:"token"};
  h.button.closest = selector => selector === "[data-membership-user-row]" ?
    {querySelector:key => key === "[data-user-level]" ? select : status} : null;
  return {...h, target, status};
}

for (const change of ["revisit","demote"]) {
  test("creator membership response is bound to the original visit and role after " + change,async()=>{
    const h = membershipHarness();
    const request = h.act();
    assert.equal(h.requests.length,1);
    const {state} = h.deps;
    if (change === "revisit") {
      h.deps.pageLoadGeneration++;
      state.admin = {users:[{...h.target}]};
    } else state.user.role = "co-admin";
    h.pending.resolve({user:{...h.target,membershipTier:"plus"}});
    await request;
    assert.equal(state.admin.users[0].membershipTier,"standard");
    assert.deepEqual(h.events,[]);
  });
}

test("creator membership cannot submit from a stale or reduced-role control",async()=>{
  const h = membershipHarness();
  h.deps.state.user.role="co-admin";
  h.pending.resolve({user:{...h.target,membershipTier:"plus"}});
  await h.act();
  assert.equal(h.requests.length,0);
});

test("creator membership keeps the original expected level, CSRF and actor on a single submission",async()=>{
  const h = membershipHarness();
  const first = h.act(), second = h.act();
  h.pending.resolve({user:{...h.target,membershipTier:"plus"}});
  await Promise.all([first,second]);
  assert.equal(h.requests.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0])),{
    path:"/api/admin/users/test/membership", options:{
      method:"PATCH",headers:{"x-csrf-token":"token"},body:{actorId:"owner",accessLevel:"plus",expectedLevel:"standard"}
    }
  });
  assert.equal(h.target.membershipTier,"plus");
});

function grantHarness() {
  const h = actionHarness("gift-plus");
  h.deps.state.user.role="co-admin";
  h.deps.state.admin={actorId:"owner",csrfToken:"token",history:[],quota:{month:"2026-11",remaining:3}};
  return h;
}

test("canceling a gift or leaving during confirmation never starts a write",async()=>{
  for (const confirm of [false,true]) {
    const h = grantHarness();
    h.deps.confirmGift = () => h.pending.promise;
    const action = h.act();
    if (confirm) h.deps.pageLoadGeneration++;
    h.pending.resolve(confirm);
    await action;
    assert.equal(h.requests.length,0);
    assert.equal(h.button.disabled,false);
  }
});

test("co-admin must still have permission on a late grant response",async()=>{
  const h = grantHarness();
  const first = h.act();
  await Promise.resolve();
  assert.equal(h.requests.length,1);
  h.deps.state.user.role="student";
  h.pending.resolve({quota:{month:"2026-11",remaining:2},history:[{recipient:"sensitive"}]});
  await first;
  assert.deepEqual(h.deps.state.admin.history,[]);
  assert.deepEqual(h.events,[]);
});

test("co-admin cannot grant from a main-site redirect or exhausted quota",async()=>{
  for (const extra of [{mainGrantUrl:"https://main.example.test"},{quota:{month:"2026-11",remaining:0}}]) {
    const h = grantHarness();
    Object.assign(h.deps.state.admin,extra);
    h.pending.resolve({quota:{remaining:0}});
    await h.act();
    assert.equal(h.requests.length,0);
  }
});

test("co-admin gift keeps its idempotency key after an uncertain response",async()=>{
  const h = grantHarness();
  const first = h.act(), duplicate = h.act();
  h.pending.reject(new Error("synthetic offline"));
  await Promise.all([first,duplicate]);
  assert.equal(h.requests.length,1);
  await h.act();
  assert.equal(h.requests.length,2);
  assert.ok(h.requests[0].options.body.requestId);
  assert.equal(h.requests[1].options.body.requestId,h.requests[0].options.body.requestId);
  assert.equal(h.requests[1].options.headers["x-csrf-token"],"token");
});

test("an older membership poll cannot restore the level from before a successful PATCH",async()=>{
  const h=membershipHarness();
  const overview=Promise.withResolvers();
  h.deps.api=path=>path.endsWith("/overview") ? overview.promise : Promise.resolve({user:{...h.target,membershipTier:"plus"}});
  const read=h.deps.refreshAdminMembership();
  await h.act();
  overview.resolve({users:[{id:"test",membershipTier:"standard"}]});
  await read;
  assert.equal(h.target.membershipTier,"plus");
  assert.deepEqual(h.events,[]);
});

test("a membership conflict does one fresh overview read and discards it after leaving",async()=>{
  const h=membershipHarness(), reload=Promise.withResolvers(), read=Promise.withResolvers();
  h.deps.api=async path=>{
    h.requests.push(path);
    if (path.endsWith("/overview")) {read.resolve();return reload.promise;}
    throw Object.assign(new Error("stale level"),{status:409});
  };
  const update=h.act();
  await read.promise;
  h.deps.pageLoadGeneration++;
  reload.resolve({users:[]});
  await update;
  assert.deepEqual(h.requests,["/api/admin/users/test/membership","/api/admin/overview"]);
  assert.deepEqual(h.events,[]);
});
