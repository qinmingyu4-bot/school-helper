"use strict";
// A private queue of scripted upstream events. No connection to a model vendor.
// Use the browser harness's loopback socket restrictions and exclusive seed.
const { serve } = require("../browser/step03-browser.cjs");
const { SOL_MODEL } = require("../../lib/ai-models");
const { randomUUID } = require("node:crypto");
if (process.env.NODE_ENV !== "test" || process.env.PORT !== "0" || !process.env.LOCAL_DB_FILE) throw Error("Isolated test only.");
const scenario = process.argv[2];
const model = scenario === "luna" ? "gpt-6-luna" : SOL_MODEL;
Object.assign(process.env, { OPENAI_API_KEY: "PRIVATE_FAKE_KEY", OPENAI_WEB_SEARCH: String(scenario !== "offline"),
  OPENAI_COMPLEX_MODEL:model, OPENAI_SIMPLE_MODEL:model, SESSION_SECRET:randomUUID(), ADMIN_EMAILS:"",
  LOCAL_DB_BACKUP_DISABLED:"true", MAILBOX_SYNC_DISABLED:"true", WEB_PUSH_WORKER_DISABLED:"true" });
const tokens = ["large", "luna", "offline"].includes(scenario) ? 240000 : 140000;
async function fake(url, options) {
  const body = JSON.parse(options.body);
  if (url === "https://api.openai.com/v1/responses/input_tokens") {
    if (scenario === "count-limit") return Response.json({error:{code:"rate_limit_exceeded"}}, {status:429,headers:{"x-request-id":"req_count_denied"}});
    return Response.json({input_tokens:tokens},{headers:{"x-request-id":"req_count_abc"}});
  }
  if (!["https://api.openai.com/v1/responses","https://api.openai.com/v1/chat/completions"].includes(url)) throw Error("Unexpected URL");
  if (body.model !== model || (!!body.tools !== (scenario !== "offline"))) throw Error("Changed model or tools");
  const headers = { "x-request-id":"req_answer_abc" };
  if (scenario === "untyped" || scenario === "credit-type") {
    const error = scenario === "credit-type" ? {type:"insufficient_quota"} : {};
    return Response.json({error},{status:429,headers});
  }
  if (["limited","upstream-credit"].includes(scenario)) {
    return Response.json({error:{message:"PRIVATE_UPSTREAM_DETAIL",code:scenario==="limited"?"rate_limit_exceeded":"insufficient_quota"}},{status:429,headers});
  }
  if (scenario === "reset") throw new TypeError("PRIVATE_CONNECTION_DETAIL");
  const answer = {id:"resp_answer_abc",status:"completed",output_text:"Answer complete",
    usage:{input_tokens:tokens,output_tokens:100},choices:[{message:{content:"Answer complete"},finish_reason:"stop"}]};
  if (!body.stream) return Response.json(answer,{headers});
  const begin = 'data: {"type":"response.output_text.delta","delta":"Answer"}\n\n';
  const end = 'data: ' + JSON.stringify({type:"response.completed",response:answer}) + '\n\n';
  return new Response(begin+(scenario === "cut" ? "" : end), {headers});
}
serve({}, data=>{
  const anchor=Date.now();
  data.users.student.membershipTier="plus";
  data.aiUsage={student:{anchor,periods:{[anchor]:{used:1278800,estimated:0,holds:{},inputTokens:0,outputTokens:0}}}};
}).then(()=>{ global.fetch = fake; }).catch(e=>{console.error(e.message); process.exitCode=1;});
