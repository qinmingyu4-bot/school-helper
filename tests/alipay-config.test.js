const { test } = require("node:test");
const assert = require("node:assert/strict");
const { prepare, renderEnv, parseEnv, EVENTS, ORIGIN } = require("../aws/configure-alipay");
const ACCOUNT = "acct_fixture";
const { API_VERSION } = require("../lib/billing-service");
const payload = { checkoutAccess: "closed", secretKey: "sk_live_fixture", webhookSecret: "whsec_fixture", webhookId: "we_fixture", monthPriceId: "price_month", semesterPriceId: "price_semester", accountId: ACCOUNT, ownerEmail: "owner@example.test" };
const fixture = () => ({
  accounts: { retrieve: async () => ({ id: ACCOUNT, country: "CA", capabilities: { alipay_payments: "pending" } }) },
  webhookEndpoints: { retrieve: async () => ({ livemode: true, status: "enabled", url: `${ORIGIN}/api/billing/alipay/webhook`, api_version: API_VERSION, enabled_events: EVENTS }) },
  prices: { retrieve: async (id) => ({ livemode: true, active: true, type: "one_time", currency: "cad", unit_amount: id === "price_month" ? 1999 : 6999, tax_behavior: "exclusive", product: { active: true, tax_code: "txcd_10105001" } }) },
  tax: { settings: { retrieve: async () => ({ status: "active" }) } }
});
test("private Alipay installer pins the intended account and webhook, preserves drafts and never opens checkout", async () => {
  const values = await prepare(payload, fixture(), { findUserByEmail: async () => ({ id: "owner-id" }) });
  assert.equal(values.ALIPAY_CHECKOUT_ACCESS, "closed"); assert.equal(values.ALIPAY_PRICES_APPROVED, "false"); assert.equal(values.ALIPAY_TERMS_VERSION, "");
  assert.equal(values.ALIPAY_OWNER_USER_ID, "owner-id"); assert.equal(values.STRIPE_ALIPAY_ACCOUNT_ID, ACCOUNT);
  assert.equal((await prepare({ ...payload, secretKey: "rk_live_fixture" }, fixture(), { findUserByEmail: async () => ({ id: "owner-id" }) })).STRIPE_ALIPAY_SECRET_KEY, "rk_live_fixture");
  const original = "# keep\nSESSION_SECRET=existing\nALIPAY_CHECKOUT_ACCESS=public\nUNRELATED='kept'\n";
  const rendered = renderEnv(original, values), parsed = parseEnv(rendered);
  assert.equal(parsed.SESSION_SECRET, "existing"); assert.equal(parsed.UNRELATED, "kept"); assert.equal(parsed.ALIPAY_CHECKOUT_ACCESS, "closed");
  assert.equal(rendered.match(/ALIPAY_CHECKOUT_ACCESS=/g).length, 1); assert.ok(rendered.startsWith("# keep\n"));
});
test("private Alipay installer rejects mismatched account, environment, webhook or final prices before updating configuration", async () => {
  for (const mutate of [
    (s) => { s.accounts.retrieve = async () => ({ id: "acct_wrong", country: "CA" }); },
    (s) => { s.webhookEndpoints.retrieve = async () => ({ livemode: true, status: "enabled", url: "https://other.example/hook" }); },
    (s) => { s.prices.retrieve = async () => ({ livemode: true, active: true, unit_amount: 1 }); },
    (s) => { s.tax.settings.retrieve = async () => ({ status: "pending" }); }
  ]) { const provider = fixture(); mutate(provider); await assert.rejects(prepare(payload, provider, { findUserByEmail: async () => ({ id: "owner" }) })); }
  await assert.rejects(prepare({ ...payload, secretKey: "sk_test_wrong" }, fixture(), {}));
});


test("unchanged payment configuration skips deploy restarts while file/runtime changes require application", () => {
  const { configurationMatches } = require("../aws/configure-alipay");
  const values = { ALIPAY_MODE: "live", ALIPAY_CHECKOUT_ACCESS: "closed" };
  const source = "ALIPAY_CHECKOUT_ACCESS=closed\nOTHER=keep\nALIPAY_MODE='live'\n";
  assert.equal(configurationMatches(source, { ...values }, values), true);
  assert.equal(configurationMatches(source, { ...values, ALIPAY_MODE: "disabled" }, values), false);
  assert.equal(configurationMatches(source.replace("closed", "public"), values, values), false);
  assert.equal(configurationMatches(source + "ALIPAY_MODE=live\n", values, values), false);
  const conflict = " ALIPAY_MODE = test\n" + source;
  assert.equal(parseEnv(conflict).ALIPAY_MODE, "test");
  assert.equal(configurationMatches(conflict, values, values), false);
  assert.equal(configurationMatches(renderEnv(conflict, values), values, values), true);
});

test("pass installer opens only the selected audience after provider readiness checks", async () => {
  const db = { findUserByEmail: async () => ({ id: "owner" }) };
  for (const access of ["owner", "public"]) {
    const provider = fixture();
    const options = { ...payload, checkoutAccess: access };
    await assert.rejects(prepare(options, provider, db));
    provider.accounts.retrieve = async () => ({ id: ACCOUNT, country: "CA", charges_enabled: true,
      payouts_enabled: true, capabilities: { alipay_payments: "active" } });
    const config = await prepare(options, provider, db);
    assert.equal(config.ALIPAY_CHECKOUT_ACCESS, access);
    assert.equal(config.ALIPAY_PRICES_APPROVED, "true");
    assert.equal(config.ALIPAY_TERMS_VERSION, "plus-cad-pass-v1");
  }
});

test("opening card sales requires a webhook subscribed to closed card disputes", async () => {
  const provider = fixture(), options = { ...payload, checkoutAccess: "public" };
  const db = { findUserByEmail: async () => ({ id: "owner" }) };
  provider.accounts.retrieve = async () => ({ id: ACCOUNT, country: "CA", charges_enabled: true, payouts_enabled: true,
    capabilities: { alipay_payments: "active", card_payments: "active" } });
  await assert.rejects(prepare(options, provider, db));
  const previous = provider.webhookEndpoints.retrieve;
  provider.webhookEndpoints.retrieve = async () => ({ ...await previous(), enabled_events: [...EVENTS, "charge.dispute.closed"] });
  assert.equal((await prepare(options, provider, db)).STRIPE_PLUS_CARD_ENABLED, "true");
});

test("public rollout retains existing webhook subscriptions and isolates unavailable card permissions", async () => {
  const provider = fixture(), db = { findUserByEmail: async () => ({ id: "owner" }) };
  provider.accounts.retrieve = async () => ({ id: ACCOUNT, country: "CA", charges_enabled: true, payouts_enabled: true,
    capabilities: { alipay_payments: "active", card_payments: "active" } });
  provider.disputes = { list: async () => ({ data: [] }) };
  const existing = [...EVENTS, "customer.created"];
  const read = provider.webhookEndpoints.retrieve;
  provider.webhookEndpoints.retrieve = async () => ({ ...await read(), enabled_events: existing });
  provider.webhookEndpoints.update = async (id, { enabled_events }) => {
    assert.equal(id, payload.webhookId);
    assert.deepEqual(enabled_events, [...existing, "charge.dispute.closed"]);
    return { enabled_events };
  };
  const verify = () => prepare({ ...payload, checkoutAccess: "public" }, provider, db, { activateChannels: true });
  assert.equal((await verify()).STRIPE_PLUS_CARD_ENABLED, "true");
  provider.disputes.list = async () => { throw Object.assign(Error("permission"), { type: "StripePermissionError" }); };
  const limited = await verify();
  assert.equal(limited.STRIPE_PLUS_CARD_ENABLED, "false");
  assert.equal(limited.ALIPAY_CHECKOUT_ACCESS, "public");
});

test("an unavailable card webhook keeps verified Alipay available and explains a card-only failure", async () => {
  const provider = fixture(), db = { findUserByEmail: async () => ({ id: "owner" }) };
  const capabilities = { alipay_payments: "active", card_payments: "active" };
  provider.accounts.retrieve = async () => ({ id: ACCOUNT, country: "CA", charges_enabled: true, payouts_enabled: true, capabilities });
  provider.disputes = { list: async () => ({ data: [] }) };
  provider.webhookEndpoints.update = async () => { throw Object.assign(Error("private details"), { type: "StripeInvalidRequestError" }); };
  const verify = () => prepare({ ...payload, checkoutAccess: "public" }, provider, db, { activateChannels: true });
  assert.equal((await verify()).STRIPE_PLUS_CARD_ENABLED, "false");
  capabilities.alipay_payments = "inactive";
  await assert.rejects(verify(), { message: "Stripe webhook subscription to charge.dispute.closed: request rejected. The merchant has no active Alipay capability to fall back to." });
});

test("an unpaid and expired live CAD Checkout verifies direct-merchant Alipay", async () => {
  const provider = fixture(), db = { findUserByEmail: async () => ({ id: "owner" }) };
  provider.accounts.retrieve = async () => ({ id: ACCOUNT, country: "CA", charges_enabled: true, payouts_enabled: true, capabilities: {} });
  const session = { id: "cs_fixture", livemode: true, currency: "cad", payment_status: "unpaid", status: "open", payment_method_types: ["alipay"] };
  let expired = false;
  provider.checkout = { sessions: {
    create: async args => { assert.equal(args.customer, undefined); assert.equal(args.payment_method_types, undefined); assert.deepEqual(args.allowed_payment_method_types, ["alipay"]); assert.equal(args.line_items[0].price, payload.monthPriceId); return session; },
    expire: async id => { assert.equal(id, session.id); expired = true; return { id, status: "expired" }; }
  } };
  const run = () => prepare({ ...payload, checkoutAccess: "public" }, provider, db, { activateChannels: true });
  assert.equal((await run()).STRIPE_PLUS_ALIPAY_VERIFIED_CAPABILITY, "absent");
  assert.equal(expired, true);
  session.livemode = false;
  await assert.rejects(run(), /No verified Stripe payment method/);
});

test("checkout access must be explicit, exact and owned before any provider or account lookup", async () => {
  const { checkoutAccess, ...missing } = payload;
  const inherited = Object.assign(Object.create({ checkoutAccess }), missing);
  const calls = [];
  const blocked = new Proxy({}, {get(_, key) { calls.push(key); throw Error("unexpected lookup"); }});
  for (const input of [missing, inherited, null, ...[null, "", " public ", "PUBLIC", true, 1, ["public"], {}]
    .map(value => ({...payload,checkoutAccess:value}))]) {
    await assert.rejects(prepare(input, blocked, blocked, {activateChannels:true}), {safe:true, message:/checkoutAccess/});
  }
  assert.deepEqual(calls,[]);
});

test("a missing or invalid checkout audience stops the installer before commands, locks and clients", async () => {
  const source = require("node:fs").readFileSync(require.resolve("../aws/configure-alipay"),"utf8");
  const script = new (require("node:vm").Script)(source);
  const { checkoutAccess, ...missing } = payload;
  for (const input of [missing, {...payload,checkoutAccess:null}, {...payload,checkoutAccess:"invalid"}]) {
    const calls = [], logs = [];
    function trap() { calls.push("external operation"); throw Error("unexpected operation"); }
    const module = {exports:{}};
    const deps = {
      "node:fs/promises": {lstat:trap,open:trap}, "node:os": {}, "node:path": require("node:path"),
      "node:child_process": {execFileSync:trap}, stripe:trap, "../lib/billing-service":{API_VERSION}
    };
    const load = Object.assign(name => Object.hasOwn(deps,name) ? deps[name] : trap(), {main:module});
    const proc = {argv:["node","installer","a".repeat(40)],stdin:[JSON.stringify(input)],env:{ALIPAY_CHECKOUT_ACCESS:"public"}};
    script.runInNewContext({module,require:load,process:proc,console:{log:trap,error:message=>logs.push(message)}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[]);
    assert.equal(proc.exitCode,1);
    assert.equal(logs.length,1);
    assert.match(logs[0],/checkoutAccess/);
    assert.doesNotMatch(logs[0],/fixture|example\.test|invalid/);
  }
});

test("non-string payment fields rejected before merchant or user lookups", async () => {
  const calls = [];
  const blocked = new Proxy({}, {get(_, key) { calls.push(key); throw Error("unexpected lookup"); }});
  for (const [key,value] of Object.entries(payload)) {
    if (key !== "checkoutAccess") await assert.rejects(prepare({...payload,[key]:[value]},blocked,blocked), /Invalid private Alipay/);
  }
  assert.deepEqual(calls, []);
});

test("payment target checked before merchant, webhook, database or configuration changes", async () => {
  const script = new (require("node:vm").Script)(require("node:fs").readFileSync(require.resolve("../aws/configure-alipay"),"utf8"));
  const path = require("node:path"), { singleInstance } = require("../scripts/study-transition");
  const row = {name:"studybridge",pid:10,pm2_env:{pm_cwd:path.resolve("."),status:"online",exec_mode:"fork_mode"}};
  const bad = "https://other.example";
  for (const [file,app,env,other,allowed] of [
    ["BILLING_PUBLIC_BASE_URL="+bad,row], [" BILLING_PUBLIC_BASE_URL = "+bad+"\nBILLING_PUBLIC_BASE_URL="+ORIGIN,row],
    ["APP_BASE_URL="+bad,row], ["",row,{PUBLIC_BASE_URL:bad}],
    ["STUDYBRIDGE_PRIVATE_BETA=true",row], ["",row,{STUDYBRIDGE_PRIVATE_BETA:"true"}],
    ["",row,{BILLING_PUBLIC_BASE_URL:bad}], ["",{...row,pm2_env:{...row.pm2_env,env:{BILLING_PUBLIC_BASE_URL:bad}}}],
    ["",{...row,pm2_env:{...row.pm2_env,STUDYBRIDGE_PRIVATE_BETA:"true"}}],
    ["",{...row,pm2_env:{...row.pm2_env,status:"stopped"}}], ["",{...row,pid:0}],
    ["",{...row,pm2_env:{...row.pm2_env,pm_cwd:path.resolve("wrong")}}], ["",row,{}, {...row,name:"another-writer"}],
    ["BILLING_PUBLIC_BASE_URL="+ORIGIN+"/",row],
    ["APP_BASE_URL="+ORIGIN+"\nPUBLIC_BASE_URL="+bad,row],
    ["",row,{APP_BASE_URL:ORIGIN,PUBLIC_BASE_URL:bad}],
    ["",{...row,pm2_env:{...row.pm2_env,APP_BASE_URL:ORIGIN,env:{PUBLIC_BASE_URL:bad}}}],
    ["",row,{}], ["APP_BASE_URL="+ORIGIN,row,{},undefined,true],
    ["BILLING_PUBLIC_BASE_URL="+ORIGIN,row,{APP_BASE_URL:ORIGIN+"/"},undefined,true]
  ]) {
    const calls = [], logs = [], module = {exports:{}};
    const trap = label => { calls.push(label); throw Error("test ends before external operation"); };
    const rows = other ? [app, other] : [app];
    const deps = {
      "node:fs/promises": {lstat:async()=>({isFile:()=>true}),open:async()=>({close:async()=>{}}),
        readFile:async()=>Buffer.from(file),rm:async()=>{},writeFile:()=>trap("write")},
      "node:path":path,"node:os":{},
      "node:child_process":{execFileSync:(command,args)=>command==="git"?"a".repeat(40):args[0]==="jlist"?JSON.stringify(rows):trap(command)},
      "../lib/billing-service":{API_VERSION},"../lib/file-environment":require("../lib/file-environment"),
      "../scripts/study-transition":{instance:root=>singleInstance(root,rows)},
      "../lib/database":{StudyBridgeDatabase:class { constructor(){trap("database");} }},
      stripe:class { constructor(){trap("merchant");} }
    };
    const load = Object.assign(name=>Object.hasOwn(deps,name)?deps[name]:trap("unexpected module"),{main:module});
    const proc={argv:["node","installer","a".repeat(40)],stdin:[JSON.stringify({...payload,checkoutAccess:"public"})],env:{...env}};
    script.runInNewContext({module,require:load,process:proc,console:{log:()=>{},error:message=>logs.push(message)}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(proc.exitCode,1);
    assert.deepEqual(calls, allowed ? ["merchant"] : []);
    assert.doesNotMatch(logs.join(" "),/fixture|example\.test|other\.example/);
  }
});
