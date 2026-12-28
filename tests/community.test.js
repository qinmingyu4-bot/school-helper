const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(require.resolve("../public/app.js"), "utf8");
const helpers = source.slice(source.indexOf("  function communityValue()"), source.indexOf("  function communityPage()"));
const loader = source.slice(source.indexOf("  async function loadPage("), source.indexOf("  function stopClassmatesLive()"));

function harness() {
  const state = {
    communityChannel: "school", communitySelections: { school: null, major: null },
    communityChoices: { schools: [], majors: [] }, community: null, communityError: ""
  };
  const requests = [];
  const notices = [];
  const context = vm.createContext({ ui: require("../public/i18n"),
    state, URLSearchParams, notices,
    profile: () => ({ school: "University of Toronto", major: "Computer Science" }),
    setPage: (page) => { state.page = page; },
    setToast: (message) => notices.push(message),
    api: (path) => path === "/api/community/notifications" ? Promise.resolve({ notifications: [] }) : new Promise((resolve, reject) => requests.push({ path, resolve, reject }))
  });
  // Rendering stops classmates polling on non-classmate pages, changing its generation.
  // Community loading must complete independently of that lifecycle.
  vm.runInContext(`let classmatesGeneration = 0; let pageLoadGeneration = 0;
    function render() { classmatesGeneration += 1; }
    ${helpers}\n${loader}`, context);
  state.user={id:"student"};
  const initial = {...state};
  context.communityActions = require("../public/community-actions")({
    state, ui:context.ui, profile:context.profile, communityQuery:context.communityQuery, communityValue:context.communityValue,
    getVisit:()=>vm.runInContext("pageLoadGeneration",context), api:(...args)=>context.api(...args),
    setToast:context.setToast, render:context.render, loadPage:(...args)=>context.loadPage(...args),
    field:id=>context.$(id), replies:{thread:id=>context.communityReplies.thread(id),load:id=>context.communityReplies.load(id)},
    confirm:()=>true
  });
  Object.assign(state,initial);
  return { state, requests, notices, context };
}

test("community queries use profile defaults and independent school/major choices", () => {
  const { state, context } = harness();
  assert.equal(vm.runInContext("communityValue()", context), "University of Toronto");
  state.communitySelections.school = "Arts & Science 学院";
  const query = new URLSearchParams(vm.runInContext("communityQuery()", context));
  assert.equal(query.get("value"), "Arts & Science 学院");
  state.communityChannel = "major";
  assert.equal(vm.runInContext("communityValue()", context), "Computer Science");
  state.communitySelections.major = "Psychology";
  state.communityChannel = "school";
  assert.equal(vm.runInContext("communityValue()", context), "Arts & Science 学院");
  state.communityChannel = "all";
  assert.equal(vm.runInContext("communityQuery()", context), "channel=all");
});

test("community loading survives polling cleanup and ignores a slower old selection", async () => {
  const { state, requests, context } = harness();
  const old = context.loadPage("community");
  state.communitySelections.school = "University of Waterloo";
  const current = context.loadPage("community");
  assert.equal(state.community, null);
  assert.equal(state.busy, true);
  requests[1].resolve({ channel: { label: "University of Waterloo" }, posts: [{ id: "current" }] });
  await current;
  assert.equal(state.busy, false);
  assert.equal(state.community.posts[0].id, "current");
  requests[0].resolve({ posts: [{ id: "stale" }] });
  await old;
  assert.equal(state.community.posts[0].id, "current");
});

test("channel failures show an error, while stale failures cannot overwrite a newer page", async () => {
  const { state, requests, notices, context } = harness();
  const failed = context.loadPage("community");
  requests[0].reject(new Error("Channel unavailable"));
  await failed;
  assert.equal(state.busy, false);
  assert.equal(state.community, null);
  assert.equal(state.communityError, "Channel unavailable");
  const stale = context.loadPage("community");
  await context.loadPage("profile");
  requests[1].reject(new Error("Stale error"));
  await stale;
  assert.equal(state.page, "profile");
  assert.deepEqual(notices, ["Channel unavailable"]);
});

test("a post save refreshes an in-flight feed and a delayed pre-edit response cannot restore old content", async () => {
  const { state, requests, context } = harness();
  const original = context.loadPage;
  const old = original("community");
  let refresh;
  context.loadPage = (page) => { refresh = original(page); return refresh; };
  const post = { id: "edited", content: "New content", topic: "New topic", channels: [{ key: "school:university-of-toronto" }] };
  context.updateEditedCommunityPost(post);
  assert.equal(requests.length, 3);
  requests[2].resolve({ schools: [], majors: [] });
  requests[1].resolve({ channel: { key: "school:university-of-toronto" }, posts: [post] });
  await refresh;
  requests[0].resolve({ posts: [{ id: "edited", content: "Old content" }] });
  await old;
  assert.equal(state.community.posts[0].content, "New content");
});

function actions() {
  const { state, context: c, notices } = harness();
  const requests = [], replies = [], scrolls = [];
  const post = id => ({ id, topic: id, content: "original", channels: [{type:"all",key:"all"}], likeCount:0, likedByMe:false, editRevision:0 });
  const items = ["p1","p2"].map(post);
  Object.assign(state, { page:"community", mode:"student", user:{id:"student"}, communityChannel:"all",
    community:{channel:{key:"all"}, posts:items}, communityNotices:{notifications:items.map(p=>({id:"n-"+p.id, postId:p.id, read:false}))},
    communityDraft:{topic:"one",content:"original",channels:["all"],anonymous:false} });
  const api = async (path,options = {}) => {
    requests.push({path, options});
    return c.route(path,options);
  };
  Object.assign(c, {api, studyCourseActions:{actions:{}},
    communityReplies:{thread:()=>({}),load:async id=>replies.push(id)},
    document:{getElementById:id=>({scrollIntoView:()=>scrolls.push(id)})},
    $:id=>c.document.getElementById(id), confirm:()=>true,
    route:async path=> {
      if (path.startsWith("/api/community/posts/")) return {post:post(path.split("/")[4])};
      if (path.endsWith("/read")) return {read:true};
      if (path.includes("notifications")) return {notifications:[]};
      if (path.includes("/channels")) return {schools:[],majors:[]};
      return {posts:[]};
    }
  });
  const body=source.slice(source.indexOf("  async function handleAction("),source.indexOf("  function keepLatestAfterFontLoad("));
  vm.runInContext(body,c);
  const invoke=(name,data={})=>c.handleAction({dataset:{action:"community-"+name,...data},isConnected:true});
  const open=id=>invoke("notification-open",{id:"n-"+id,postId:id});
  return { state,c,requests,notices,replies,scrolls,invoke,open,post };
}

test("leaving the community before a post arrives never sends a read receipt", async () => {
  for (const change of ["leave","revisit","switch"]) {
    const { state,c,requests,open,post,replies,notices }=actions();
    const pending=Promise.withResolvers();
    c.route=path=>path.endsWith("/read") ? {read:true} : pending.promise;
    const visiting=open("p1");
    if (change==="leave") await c.loadPage("profile");
    if (change==="switch") state.user={id:"second"};
    if (change==="revisit") vm.runInContext("pageLoadGeneration++",c);
    pending.resolve({post:post("p1")});
    await visiting;
    assert.deepEqual(requests.map(r=>r.path),["/api/community/posts/p1"],change);
    assert.equal(replies.length,0);
    assert.equal(notices.length,0);
  }
});

test("the latest notification wins even when the older post arrives last", async () => {
  const {state,c,requests,open,post,replies}=actions();
  const old=Promise.withResolvers(), normal=c.route;
  c.route=path=>path.endsWith("/posts/p1") ? old.promise : normal(path);
  const first=open("p1");
  await open("p2");
  old.resolve({post:post("p1")});
  await first;
  assert.equal(state.communityFocusedPost.id,"p2");
  assert.deepEqual(replies,["p2"]);
  assert.deepEqual(requests.filter(r=>r.options.method==="PATCH").map(r=>r.path),["/api/community/notifications/n-p2/read"]);
});

test("an opened community notice is acknowledged once and a stale refresh cannot mark it unread", async () => {
  const {state,c,requests,invoke,open}=actions();
  const normal=c.route, refresh=Promise.withResolvers();
  const snapshot=structuredClone(state.communityNotices);
  c.route=path=>path==="/api/community/notifications" ? refresh.promise : normal(path);
  const old=invoke("notifications-refresh");
  await open("p1");
  refresh.resolve(snapshot);
  await old;
  assert.ok(state.communityNotices.notifications[0].read);
  await open("p1");
  assert.equal(requests.filter(r=>r.options.method==="PATCH").length,1);
});

test("late community likes keep newer edited text without dropping the accepted like", async () => {
  const {state,c,invoke,post}=actions();
  const pending=Promise.withResolvers();
  c.route=()=>pending.promise;
  const liking=invoke("like",{id:"p1"});
  c.updateEditedCommunityPost({...post("p1"),content:"edited twice",editRevision:2});
  pending.resolve({post:{...post("p1"),likeCount:1,likedByMe:true}});
  await liking;
  assert.equal(state.community.posts[0].content,"edited twice");
  assert.equal(state.community.posts[0].editRevision,2);
  assert.equal(state.community.posts[0].likedByMe,true);
});

test("community searches reuse notices, explicit refresh still reloads them", async () => {
  const {state,invoke,requests}=actions();
  state.communitySearchDraft="next";
  await invoke("search");
  assert.deepEqual(requests.map(r=>r.path),["/api/community?channel=all&search=next"]);
  await invoke("retry");
  assert.equal(requests.filter(r=>r.path==="/api/community/notifications").length,1);
});

test("a previous community visit cannot report errors to another page", async () => {
  const {c,open,notices}=actions();
  const pending=Promise.withResolvers();
  c.route=()=>pending.promise;
  const visiting=open("p1");
  await c.loadPage("profile");
  pending.reject(Error("old request failed"));
  await visiting;
  assert.deepEqual(notices,[]);
});

test("after a community account change caches, search and draft are private to the new author", async () => {
  const {state,c,requests}=actions();
  state.communitySearch="private";
  state.communityChoices={schools:["private"],majors:[]};
  state.user={id:"second"};
  const loading=c.loadPage("community");
  assert.equal(state.communityDraft.content,"");
  assert.equal(state.communitySearch,"");
  assert.equal(state.communityNotices,null);
  await loading;
  assert.deepEqual(requests.map(r=>r.path),["/api/community?channel=all","/api/community/channels","/api/community/notifications"]);
});

test("a slow community publish preserves the new draft and cannot force a channel reload", async () => {
  const {state,c,invoke,requests,notices}=actions();
  const pending=Promise.withResolvers(), normal=c.route;
  c.route=path=>path==="/api/community/posts" ? pending.promise : normal(path);
  const posting=invoke("post");
  await invoke("post");
  state.communityDraft.content="new text";
  await invoke("channel",{channel:"major"});
  const before=requests.length;
  pending.resolve({});
  await posting;
  assert.equal(requests.filter(r=>r.options.method==="POST").length,1);
  assert.equal(requests.length,before);
  assert.equal(state.communityDraft.content,"new text");
  assert.equal(state.communityPosting,false);
  assert.deepEqual(notices,[]);
});

test("a fast channel switch shares pending community lookups and keeps the selected feed", async () => {
  const {state,c,invoke,requests}=actions();
  const catalog=Promise.withResolvers(), messages=Promise.withResolvers();
  state.communityChoices=null;
  const normal=c.route;
  c.route=path=>path.endsWith("/channels") ? catalog.promise : path.endsWith("/notifications") ? messages.promise : normal(path);
  const first=invoke("retry");
  const second=invoke("channel",{channel:"school"});
  const third=invoke("channel",{channel:"major"});
  catalog.resolve({schools:["School"],majors:["Engineering"]});
  messages.resolve({notifications:[{id:"incoming"}]});
  await Promise.all([first,second,third]);
  assert.equal(requests.filter(r=>r.path==="/api/community/channels").length,1);
  assert.equal(requests.filter(r=>r.path==="/api/community/notifications").length,1);
  assert.equal(state.communityChannel,"major");
  assert.equal(state.communityNotices.notifications[0].id,"incoming");
  assert.match(requests.at(-1).path,/channel=major/);
});

test("a failed notification read leaves the list retryable without opening the wrong post", async () => {
  const {state,c,open,notices,replies,requests}=actions();
  const normal=c.route;
  c.route=path=>path.endsWith("/read") ? Promise.reject(Error("offline")) : normal(path);
  await open("p1");
  assert.equal(state.communityNotices.notifications[0].read,false);
  assert.equal(replies.length,0);
  assert.deepEqual(notices,["offline"]);
  c.route=normal;
  await open("p1");
  assert.equal(requests.filter(r=>r.options.method==="PATCH").length,2);
  assert.equal(state.communityNotices.notifications[0].read,true);
  assert.deepEqual(replies,["p1"]);
});

test("a late community receipt cannot clear a second author's draft or unlock their publish", async () => {
  const {state,c,invoke}=actions();
  const first=Promise.withResolvers(), second=Promise.withResolvers(), normal=c.route;
  let count=0;
  c.route=path=>path==="/api/community/posts" ? (++count===1 ? first.promise : second.promise) : normal(path);
  const old=invoke("post");
  state.user={id:"new"};
  await c.loadPage("community");
  state.communityDraft.content="second author's text";
  const current=invoke("post");
  first.resolve({});
  await old;
  assert.equal(count,2);
  assert.ok(state.communityPosting);
  assert.equal(state.communityDraft.content,"second author's text");
  second.reject(Error("offline"));
  await current;
  assert.equal(state.communityPosting,false);
  assert.equal(state.communityDraft.content,"second author's text");
});
