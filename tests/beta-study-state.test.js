"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {signature} = require("../scripts/beta-study-state");
test("repair preflight rejects in-flight work without changing it", () => {
  for (const [field,status] of [["studyJobs","planning"],["studyJobs","running"],["creativeJobs","generating"]]) {
    const state = {[field]:{j:{status}}};
    assert.throws(() => signature(state,true));
    assert.equal(state[field].j.status,status);
  }
});
test("old learning data and membership changes are visible separately from session updates", () => {
  const state={users:{u:{id:"u",role:"student",membershipTier:"plus"}}, messages:{m:{id:"m",content:"old"}}};
  const prior=signature(state,true);
  assert.equal(prior,signature({...state,sessions:{one:{}}},false));
  for (const key of ["messages","users"]) assert.notEqual(prior,signature({...state,[key]:{}},false));
  assert.notEqual(prior,signature({...state,courseNotes:{page:{}}},false));
});

test("both seed markers, billing, grants and pending release state affect the private signature",()=>{
  const state = {users:{u:{id:"u"}}};
  const initial = signature(state,true);
  for (const field of ["sampleCourseSeeds","alipayLive","alipayTest","wechatIndex","releaseChecks","billing"]) {
    assert.notEqual(signature({...state,[field]:{u:true}},false),initial);
  }
  assert.notEqual(signature({users:{u:{id:"u",betaSampleCoursesAdded:true}}},false),initial);
  for(const status of ["accepting","running","unknown"]) assert.throws(()=>signature({studyJobs:{j:{status}}},true));
});
