"use strict";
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
