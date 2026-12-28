"use strict";
const workspace = require("./helpers/workspace");
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {create} = require("../public/study-drafts");
const {key} = require("../public/course-conversations");
const a = key("student","general"), b = key("student","math","one"), c = key("student","math","two");
function fixture() {
  const rows = new Map();
  const storage = {get length(){return rows.size;}, key:i=>[...rows.keys()][i],
    getItem:k=>rows.get(k) || null, setItem:(k,v)=>rows.set(k,v), removeItem:k=>rows.delete(k)};
  return {rows,open:(id="student")=>create(()=>id,()=>storage)};
}
test("tab drafts are scoped by owner, course and conversation; removal includes unopened rows",()=>{
  const {open,rows} = fixture(), first=open();
  for (const id of [a,b,c]) first.set(id,{text:id},true);
  assert.equal(open("other").get(a),undefined);
  assert.equal(open().get(b).text,b);
  assert.equal(open().get(c).text,c);
  const reload=open();
  reload.clear("math");
  reload.set(b,{text:"stale DOM"});
  assert.equal(open().get(b).text,undefined);
  assert.equal(open().get(c).text,undefined);
  assert.equal(open().get(a).text,a);
  const old=reload.begin(a,"draft",[]);
  reload.clear();
  reload.finish(a,old,false);
  reload.set(a,{text:"late"},true);
  assert.equal(rows.size,0);
});
test("submission stores only text and flags; no file data, references or automatic resubmission",()=>{
  const {open,rows}=fixture(), tab=open();
  const files=[{name:"private",body:"secret"}];
  tab.set(a,{text:"字",files,references:[{number:1,name:"private"}]},true);
  assert.deepEqual(JSON.parse([...rows.values()][0]),{text:"字",files:true,sending:false});
  assert.equal(open().get(a).reselect,true);
  const send=tab.begin(a,"字",files);
  tab.set(a,{text:"",files:[]});
  assert.equal(open().get(a).unconfirmed,true);
  tab.finish(a,send,false);
  assert.equal(open().get(a).text,"字");
  assert.equal(tab.get(a).files[0],files[0]);
  tab.finish(a,tab.begin(a,"字",files),true);
  assert.equal(rows.size,0);
});
test("a prior success or failure cannot erase later input, even when identical or cleared",()=>{
  for (const ok of [true,false]) for(const text of ["next","same",""]) {
    const {open}=fixture(), d=open(), ticket=d.begin(a,"same",[]);
    d.set(a,{text},true);
    d.finish(a,ticket,ok);
    assert.equal(open().get(a).text || "",text);
  }
});
test("a lost course receipt survives reload but never follows edits, another owner or another chat", () => {
  const { open } = fixture();
  const tab = open(), first = tab.begin(b, "same", [], true);
  assert.ok(first.requestId);
  assert.equal(open().get(b).requestId, first.requestId);
  tab.finish(b, first, false, true);
  const retry = open();
  assert.equal(retry.get(b).unconfirmed, true);
  assert.equal(open("other").get(b), undefined);
  assert.notEqual(retry.begin(c, "same", [], true).requestId, first.requestId);
  const second = retry.begin(b, "same", [], true);
  assert.equal(second.requestId, first.requestId);
  retry.finish(b, second, true);
  const deliberate = retry.begin(b, "same", [], true);
  assert.notEqual(deliberate.requestId, first.requestId);
  retry.finish(b, deliberate, false, true);
  retry.set(b, { ...retry.get(b), text: "edited" }, true);
  assert.equal(open().get(b).requestId, undefined);
  assert.equal(open().get(b).unconfirmed, false);
  const failedRead = retry.begin(b, "edited", [], true);
  retry.finish(b, failedRead, false);
  assert.equal(open().get(b).requestId, undefined);
});

test("course retry retains only a receipt and draft flags when files must be reselected", () => {
  const { open, rows } = fixture();
  const tab = open(), file = { name: "private", body: "secret" };
  const first = tab.begin(b, "same", [file], true);
  tab.finish(b, first, false, true);
  assert.deepEqual(JSON.parse([...rows.values()][0]), {
    text: "same", files: true, sending: true, requestId: first.requestId
  });
  const retry = open();
  retry.set(b, { ...retry.get(b), files: [{ ...file }] });
  assert.equal(retry.get(b).requestId, first.requestId);
  retry.set(b, { ...retry.get(b), files: [] });
  assert.equal(open().get(b).requestId, undefined);
  const other = retry.begin(b, "second", [], true);
  retry.set(b, { text: "edited" }, true);
  retry.finish(b, other, false, true);
  assert.equal(open().get(b).requestId, undefined);
  assert.equal(open().get(b).text, "edited");
});

test("unconfirmed attachment retries survive notice dismissal and incremental reselection", () => {
  for (const dismiss of [false, true]) for (const text of ["", "question"]) {
    const { open, rows } = fixture(), first = open();
    const files = ["one", "two"].map(body => ({ name:"same.txt", body }));
    const original = first.begin(b, text, files, true);
    first.finish(b, original, false, true);
    let retry = open();
    if (dismiss) {
      retry.set(b, { ...retry.get(b), reselect:false });
      assert.equal(retry.get(b).requestId, original.requestId);
      assert.equal(retry.get(b).retryFiles, 2);
      retry = open();
    }
    const copy = files.map(file => ({ ...file }));
    retry.set(b, { ...retry.get(b), files:copy.slice(0,1) });
    assert.equal(retry.get(b).retryFiles, 2);
    assert.deepEqual(JSON.parse([...rows.values()][0]), {
      text, files:true, sending:true, requestId:original.requestId, fileCount:2
    });
    assert.equal(open("other").get(b), undefined);
    assert.equal(open().get(c).requestId, undefined);
    retry.set(b, { ...retry.get(b), files:copy });
    const second = retry.begin(b, text, copy, true);
    assert.equal(second.requestId, original.requestId);
    retry.finish(b, second, true);
    assert.equal(rows.size, 0);
    assert.notEqual(retry.begin(b, text, copy, true).requestId, original.requestId);
  }
});

test("reselection never forces a changed attachment or an explicit new draft to reuse a ticket", () => {
  for (const replace of [false,true]) {
    const {open} = fixture(), tab = open(), files = [{ name:"a.txt", body:"one" }];
    const original = tab.begin(b, "same", files, true);
    tab.finish(b, original, false, true);
    const retry = open();
    retry.set(b, { ...retry.get(b), reselect:false });
    retry.set(b, { ...retry.get(b), files });
    assert.equal(retry.get(b).requestId, original.requestId);
    const next = replace ? [{ name:"a.txt", body:"two" }] : files;
    retry.set(b, { ...retry.get(b), files:next }, !replace);
    assert.equal(retry.get(b).requestId, undefined);
    assert.equal(retry.get(b).retryFiles, undefined);
    assert.equal(retry.get(b).text, "same");
    assert.equal(retry.get(b).files, next);
    assert.equal(open().get(b).unconfirmed, false);
    assert.notEqual(retry.begin(b, "same", next, true).requestId, original.requestId);
  }
});

test("the recovered attachment notice and explicit new-question choice respect owner and language", t => {
  const ui = require("../public/i18n");
  const source = workspace.source("study/composer", "study/history", "study/send", "account/profile");
  const notice = source.slice(source.indexOf("  function draftNotice("), source.indexOf("  function composerHtml("));
  const {open} = fixture(), first = open();
  first.finish(b, first.begin(b, "same", [{name:"one.txt"}], true), false, true);
  t.after(() => ui.setLanguage("zh-CN"));
  function render(owner) {
    return require("node:vm").runInNewContext(notice + "\ndraftNotice()", {
      ui, studyDrafts:open(owner), studyReplyKey:() => b
    });
  }
  ui.setLanguage("zh-CN");
  assert.match(render("student"), /改为新提问/);
  ui.setLanguage("en");
  assert.match(render("student"), /Check your conversation before resending/);
  assert.match(render("student"), /Prepare a new question/);
  assert.doesNotMatch(render("other"), /new-draft-submission|unconfirmed/);
});

test("malformed and unavailable storage do not block editing or retain stale text",()=>{
  const {open,rows}=fixture();
  open().set(a,{text:"value"},true);
  rows.set([...rows.keys()][0],"{");
  assert.equal(open().get(a).text,undefined);
  const d=create(()=>"student",()=>{throw Error("denied");});
  d.set(a,{text:"draft"},true);
  assert.ok(d.get(a).unsaved);
  assert.equal(d.get(a).text,"draft");
  d.clear();
});

// Exercise the actual send, cache and switch paths with controlled file and HTTP failures.
async function pendingSend(network = false, course = false) {
  const vm = require("node:vm");
  const source = workspace.source("study/composer", "study/history", "study/send", "account/profile");
  const section = (from, to) => source.slice(source.indexOf("  "+from),source.indexOf("  "+to,source.indexOf("  "+from)));
  const file = {name:"draft.txt",type:"text/plain"};
  const saved = {id:"saved",role:"user",content:"same"};
  const state = {user:{id:"student"},page:"study",mode:"student",activeCourseId:"general",activeConversationId:"default",
    studyHistoryKey:a, messages:[saved],docs:[],uploadFiles:[file]};
  if (course) Object.assign(state,{activeCourseId:'math',activeConversationId:'one',studyHistoryKey:b});
  const refreshes = [];
  let flushes = 0, onFlush;
  const studyReplyKey = () => key(state.user.id,state.activeCourseId,state.activeConversationId);
  const drafts = fixture().open(), cache = new Map();
  const send = Promise.withResolvers(), posted = Promise.withResolvers();
  const noop = () => {};
  let input = {value:"same",dataset:{draftKey:studyReplyKey()}}, posts = 0, renders = 0;
  const ctx = workspace.context({
    state, studyReplyKey, studyDrafts:drafts, studyHistoryCache:cache, studyReplies:new Map(), nextStudyReplyId:0,
    chatSpaces:{general:{id:"general"}}, isGeneralChat:()=>state.activeCourseId==="general",
    $:()=>input, root:{querySelector:()=>null,insertAdjacentHTML:noop}, dictation:{cancel:noop},
    studySubmissionBlocked:()=>false, studyThinkingEffort:noop, studyComposer:{resize:noop}, setToast:noop, esc:String,
    captureLearningStyle:()=>({saver:{flush:async()=>{ flushes++; onFlush?.(); },snapshot:()=>({draft:{}})}}), learningStyleTimer:0,
    readFiles:files=>network ? files : send.promise, fetch:()=>{posts++; posted.resolve(); return send.promise;},
    window:{StudyBridgeRequestDiagnostics:require('../public/request-diagnostics')}, ui:require('../public/i18n'),
    crypto, AbortController, clearTimeout, cancelAnimationFrame:noop, studyTasks:null, usageView:{refresh:()=>refreshes.push("usage")},
    refreshCourseConversations:async()=>refreshes.push("directory"), updateStudyCourseDirectory:noop,
    storageView:{refresh:()=>refreshes.push("storage")}, updateStudyReply:noop, scheduleStudyReply:noop,
    render(){renders++; ctx.rememberComposer();}
  });
  vm.runInContext(section("function rememberComposer(", 'document.addEventListener("input"')+
    section("let olderStudy =", "function createEmptyCourseChat(")+
    section("function switchStudyChat(", "async function selectConversation(")+
    section("async function sendStudyChat(", "function profileAvatarHtml("),ctx);
  ctx.rememberComposer(true);
  const done = ctx.sendStudyChat();
  if (network) await posted.promise;
  assert.equal(state.messages.length,3);
  return {state, drafts, file, saved, cache, refreshes,
    async changeAccountDuring(phase) {
      const change = () => { state.user = { id: "other" }; };
      if (phase === "file") change();
      ctx.fetch = async () => { posts++; throw Error("unexpected POST"); };
      if (phase === "preferences") onFlush = change;
      send.resolve([]);
      await done;
      assert.equal(posts, 0, phase);
      assert.equal(flushes, phase === "file" ? 0 : 1);
      assert.equal(ctx.studyReplies.size, 0);
    },
    switchTo(course, chat, text) {
      ctx.switchStudyChat(course,chat);
      input = {value:text,dataset:{draftKey:studyReplyKey()}};
      if (text) ctx.rememberComposer(true);
    },
    async fail() {
      send.reject(new Error("interrupted"));
      await done;
      assert.equal(posts,network ? 1 : 0);
      assert.equal(ctx.studyReplies.size,0);
      return {renders,text:input.value};
    }
  };
}

test("failed attachment or POST while away removes only the original pending pair", async () => {
  for (const network of [false,true]) {
    const f = await pendingSend(network);
    f.switchTo("math","one","other");
    assert.deepEqual(await f.fail(),{renders:1,text:"other"});
    assert.equal(f.state.messages.length,0);
    assert.equal(f.state.uploadFiles.length,0);
    f.switchTo("general","default");
    assert.deepEqual(Array.from(f.state.messages),[f.saved]);
    assert.equal(f.drafts.get(b).text,"other");
    assert.equal(f.drafts.get(a).text,"same");
    assert.equal(f.state.uploadFiles[0],f.file);
  }
});

test("returning before attachment failure preserves the newer draft and saved identical question", async () => {
  const f = await pendingSend();
  f.switchTo("math","one","other");
  f.switchTo("general","default","new draft");
  assert.equal((await f.fail()).text,"new draft");
  assert.equal(f.state.uploadFiles.length,0);
  assert.equal(f.drafts.get(a).text,"new draft");
  for (const history of [f.state,f.cache.get(a)]) assert.deepEqual(Array.from(history.messages),[f.saved]);
});

test("attachment failure from the menu restores the files without repainting the menu", async () => {
  const f = await pendingSend();
  f.state.page = "menu";
  assert.equal((await f.fail()).renders,1);
  assert.equal(f.state.uploadFiles[0],f.file);
  assert.equal(f.drafts.get(a).text,"same");
  assert.deepEqual(Array.from(f.state.messages),[f.saved]);
});

test("no account or directory reads when attachment preparation fails before a POST", async () => {
  const f = await pendingSend(false, true);
  assert.equal((await f.fail()).text, "same");
  assert.deepEqual(f.refreshes, []);
  assert.equal(f.drafts.get(b).files[0], f.file);
});

test("an uncertain POST refreshes only the original account, including when away from its chat", async () => {
  for (const changed of [false, true]) {
    const f = await pendingSend(true, true);
    f.switchTo("general", "default", "other");
    if (changed) f.state.user = { id: "other" };
    await f.fail();
    assert.deepEqual(f.refreshes, changed ? [] : ["usage", "storage", "directory"]);
  }
});

test("account changes during async preparation cancel the original owner's outgoing question", async () => {
  for (const phase of ["file", "preferences"]) {
    const f = await pendingSend(false, true);
    await f.changeAccountDuring(phase);
    assert.deepEqual(f.refreshes, []);
  }
});
