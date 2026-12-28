'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolve,codes}=require('../lib/course-material-routing');
const courses=[{id:'a',name:'MAT135H1 Calculus'},{id:'b',name:'ECO101 Economics'},{id:'general',chatType:'general',name:'MAT135H1'}];
test('course codes match filenames, spacing and term suffixes without matching code prefixes',()=>{
 assert.deepEqual(codes('mat_135H1F_lecture02.pdf'),['MAT135H1']);
 assert.equal(resolve(courses,'MAT-135H1_week1.pdf','Prerequisites ECO101').courseId,'a');
 assert.equal(resolve(courses,'MAT135_notes.pdf','').courseId,'a');
 assert.equal(resolve(courses,'MAT1350.pdf','').courseId,null);
 assert.equal(resolve(courses,'lecture.pdf','Course: ECO 101\nIntroduction').courseId,'b');
 assert.equal(resolve(courses,'week02.pdf','ECO101 Introduction. Year 2026 at 10:00 on March 12').courseId,'b');
});
test('ambiguous semesters, campus codes, multiple and unknown codes need explicit choice',()=>{
 assert.equal(resolve([...courses,{id:'fall',name:'MAT135H1',term:'Fall'}],'MAT135H1.pdf','').courseId,null);
 assert.equal(resolve([...courses,{id:'campus',name:'MAT135H5'}],'MAT135.pdf','').courseId,null);
 assert.equal(resolve(courses,'MAT135H1_ECO101.pdf','').courseId,null);
 assert.equal(resolve(courses,'MAT135H1_PHY999.pdf','').courseId,null);
 assert.equal(resolve(courses,'lecture.pdf','No readable text').reason,'missing-code');
});

test("file routing reads each course identity once for multiple codes and ignores the planner", () => {
  const reads = [];
  const rows = ["MAT135H1", "STA237H1", "HIS104H1"].map(code => ({
    id: code, get name() { reads.push(code); return code; }
  }));
  const result = resolve([...rows, {id:"sample",name:"MAT135H1",sampleDocumentIds:[]},
    {id:"planner",name:"Schedule & Deadlines"}], "STA237H1_MAT135H1_PHY222.pdf", "");
  assert.equal(result.courseId, null);
  assert.deepEqual(result.courseIds, ["STA237H1", "MAT135H1"]);
  assert.equal(result.reason, "unknown-code");
  // One planner check and one normalization, independent of the number of codes.
  assert.ok(reads.length <= 2 * rows.length, String(reads.length));
});

test("an explicit PDF destination bypasses automatic matching but still validates the selected course", async () => {
  const { createCourseWrites } = require("../lib/course-writes");
  const calls = [];
  const rows = [{ id:"other", get name(){ calls.push("unrelated");return "STA237"; } },
    {id:"main",chatType:"general"},{id:"planner",name:"Schedule & Deadlines"},
    {id:"sample",sampleDocumentIds:["one"],name:"MAT135"}];
  const routes = createCourseWrites({
    requireUser:async()=>({id:"u"}),readJson:async req=>req,normalizeUploadBody:body=>body,
    db:{listCourses: async owner=>{assert.equal(owner,"u");return rows;}},
    uploadedDocumentType:()=>"PDF",readStudyPdf:async()=>({text:"STA237"}),decodeBase64Data:()=>null,
    cleanAttachmentName:x=>x,sendError:(_,code)=>code,sendJson:(_,code,body)=>body
  });
  const run = courseId=>routes.routePdf({fileData:"fixture",fileName:"STA237.pdf",courseId},{});
  assert.equal((await run("sample")).courseId,"sample");
  for (const id of ["planner","main","missing"]) assert.equal(await run(id),404);
  assert.deepEqual(calls,[]);
  assert.equal((await run()).courseId,"other");
  assert.equal((await run("other")).courseId,"other");
});
