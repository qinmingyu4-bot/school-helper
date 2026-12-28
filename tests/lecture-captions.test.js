"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {createLectureCaptions,speechFile} = require("../lib/lecture-captions");
const {mediaEstimate} = require("../lib/ai-media-estimates");

const pcm = Buffer.alloc(64000).toString("base64");
test("classroom chunks use a bounded duration that the normal usage meter can read", async()=>{
  for(const data of ["", "???", Buffer.alloc(320000).toString("base64"), null]){
    assert.equal(speechFile(data),null);
  }
  const file=speechFile(pcm);
  const form=new FormData();
  form.append("file",new Blob([file.bytes],{type:file.type}),file.name);
  assert.equal(await mediaEstimate("gpt-transcribe",form),225);
});

test("classroom captions require the active owner and use metered voice and translation with prior context", async t=>{
  const key=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY="test-only";
  t.after(()=>{if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;});
  const res=Object.assign(new EventEmitter(),{setHeader(){}});
  const calls=[];
  const handler=createLectureCaptions({
    requireUser:async req=>req.user,readJson:async req=>req.body,
    sendError:(_,status)=>status,sendJson:(_,status,data)=>({status,data}),
    aiUsage:{fetch:async (url,options)=>{
      assert.equal(options.body.get("prompt"),"Coffee is scarce.");
      calls.push("speech");
      assert(url.endsWith("/audio/transcriptions"));
      assert.equal(options.body.get("file").type,"audio/wav");
      return Response.json({text:"The price rises."});
    }},
    simpleAiModel:"fixture",
    callAiWithChatCompletions:async (messages,model,stream,options)=>{
      assert.equal(model,"fixture");
      assert.equal(options.store,false);
      assert.equal(messages[1].role,"user");
      const payload=JSON.parse(messages[1].content);
      assert.equal(payload.previous,"Coffee is scarce.");
      assert.equal(payload.translation,"咖啡供不应求。");
      assert.equal(payload.current,"The price rises.");
      calls.push("translate");
      return "价格上涨。";
    }
  });
  const user={id:"reviewer",membershipTier:"plus"};
  const body={owner:user.id,pcm,refine:false,previous:"Coffee is scarce.",translated:"咖啡供不应求。"};
  await handler({body},res);
  assert.equal(await handler({body,user:{...user,id:"other"}},res),400);
  assert.equal(await handler({body:{...body,pcm:null},user},res),400);
  assert.deepEqual(calls,[]);
  const result=await handler({body,user},res);
  assert.deepEqual(result,{status:200,data:{text:"The price rises.",translation:"价格上涨。"}});
  await handler({body:{...body,refine:true,text:result.data.text},user},res);
  assert.deepEqual(calls,["speech","translate","translate"]);
  assert.equal(res.listenerCount("close"),0);
});

test("lecture access is resolved before reading audio or dispatching either AI request",async()=>{
  let reads=0;
  const handler=createLectureCaptions({
    requireUser:async req=>req.user,
    readJson:async()=>{reads++;return {};},
    sendError:(_,status)=>status
  });
  for(const user of [{},{membershipTier:"standard"},{membershipTier:"admin"},
    {membershipTier:"standard",paidMembershipExpiresAt:"2000-01-01"}]){
    for(const refine of [true,false]){
      assert.equal(await handler({user,body:{refine,membershipTier:"plus",role:"admin"}}),403);
    }
  }
  assert.equal(reads,0);
  for(const user of [{membershipTier:"plus"},{membershipTier:"pro"},{role:"admin"},{role:"co-admin"},
    {membershipTier:"standard",paidMembershipExpiresAt:"2100-01-01"}]){
    assert.equal(await handler({user}),400);
  }
  assert.equal(reads,5);
});

const source=require("node:fs").readFileSync(require.resolve("../public/lecture-notes.js"),"utf8");
const speech=require("node:vm").runInNewContext(
  source.slice(source.indexOf("function segmentSpeech("),source.indexOf("function startSpeech("))+
  ";({segmentSpeech,captionChunk})",{
    previousLine:()=>null,withContext:row=>({previous:row?.text}),encodePCM:v=>v,
    infer:(target,path,data)=>target.infer(data)
  });

test("incremental speech preserves cadence and partitions every frame once, including stop",()=>{
  for(const length of [60,61,110,160,320,478]){
    const result=[],times=[];
    const split=speech.segmentSpeech((pcm,at)=>{
      times.push(split.length);
      assert.equal(Math.round(at*25),result.length);
      assert(pcm.length>=3200&&pcm.length<=128000);
      for(let i=0;i<pcm.length;i+=640)result.push(pcm[i]);
    });
    const input=Array.from({length},(_,i)=>i+500);
    for(const value of input)split.push(new Int16Array(640).fill(value));
    split.flush();
    split.flush();
    assert.deepEqual(result,input);
    assert.equal(times[0],60);
    if(length>=160)assert.equal(times[1],160);
  }
});

test("a nearby low energy gap is preferred and trailing silence is not sent twice",()=>{
  const ranges=[];
  const split=speech.segmentSpeech((pcm,at)=>ranges.push([Math.round(at*25),pcm.length/640,split.length]));
  for(let i=0;i<90;i++){
    const quiet=i===38||i===39||i>=70;
    split.push(new Int16Array(640).fill(quiet?0:500));
  }
  split.flush();
  assert.deepEqual(ranges,[[0,39,60],[39,42,81]]);
});

test("retry fills only the missing range in order and keeps prior captions and refinements",async()=>{
  const first={first:0},middle={first:40},last={first:90};
  const transcript={missing:[first,middle,last],rows:[]};
  const part={transcript,start:0};
  const requests=[];
  const target={infer:async({pcm,previous})=>{
    requests.push([pcm,previous]);
    if(requests.length===2)throw Error("interrupted");
    return {text:pcm,translation:pcm};
  }};
  await speech.captionChunk(target,part,first,"a");
  transcript.rows[0].refined="A";
  await assert.rejects(speech.captionChunk(target,part,middle,"b"),/interrupted/);
  await speech.captionChunk(target,part,last,"c");
  assert.deepEqual(transcript.missing,[middle]);
  await speech.captionChunk(target,part,middle,"b");
  assert.deepEqual(requests,[["a",undefined],["b","a"],["c","a"],["b","a"]]);
  assert.deepEqual(transcript.rows.map(row=>row.text),["a","b","c"]);
  assert.equal(transcript.rows[0].refined,"A");
  assert.deepEqual(transcript.missing,[]);
});
