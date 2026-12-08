const { test } = require("node:test");
const assert = require("node:assert/strict");
const { prepare, renderEnv, parseEnv, EVENTS, ORIGIN } = require("../aws/configure-alipay");
const ACCOUNT = "acct_fixture";
const { API_VERSION } = require("../lib/billing-service");
const payload = { secretKey: "sk_live_fixture", webhookSecret: "whsec_fixture", webhookId: "we_fixture", monthPriceId: "price_month", semesterPriceId: "price_semester", accountId: ACCOUNT, ownerEmail: "owner@example.test" };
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
