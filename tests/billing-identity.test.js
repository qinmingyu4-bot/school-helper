"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { StudyBridgeDatabase } = require("../lib/database");
const { createAlipayService } = require("../lib/alipay-service");
const { createBillingService } = require("../lib/billing-service");
const { grant } = require("../lib/coadmin-plus");
const { memoryDynamo } = require("./helpers/community-dynamo");

const live = "alipay-live";
const conflict = { statusCode: 409 };
async function fixture(t, cloud) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "billing-owner-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.local.file = path.join(dir, "db.json");
  db.dynamo = cloud ? memoryDynamo().store : null;
  if (cloud) db.dynamo.scanType = async type => { assert.equal(type, "invite"); return []; };
  const seed = async (table, key, pk, sk, type, row) => {
    if (cloud) return db.dynamo.put(pk, sk, type, row);
    return db.local.write(s => { (s[table] ||= {})[key] = row; });
  };
  const profile = (id, userId = id) => seed("users", id, "USER#" + id, "PROFILE", "user",
    { id: userId, email: userId + "@example.test", role: id === "admin" ? "co-admin" : "student" });
  await profile("a");
  await profile("admin");
  const account = (row, mode = live) => seed(mode === live ? "alipayLive" : "billing", "a",
    "USER#a", "BILLING#" + mode, "billing", row);
  const owner = (row, mode = live, customer = "cus_a") => seed(mode === live ? "alipayLiveCustomers" : "billingCustomers", customer,
    "BILLINGCUSTOMER#" + mode + "#" + customer, "OWNER", "billingCustomer", row);
  const raw = mode => cloud ? db.dynamo.get("USER#a", "BILLING#" + mode, { consistent: true })
    : db.local.read(s => s[mode === live ? "alipayLive" : "billing"]?.a);
  const grantPlus = () => grant(db, { actorId: "admin", creators: [], targetId: "a", requestId: "grant-a" });
  return { db, profile, account, owner, raw, grantPlus };
}
for (const cloud of [false, true]) {
  const label = cloud ? "memory Dynamo" : "local";
  test(label + " misplaced ledgers cannot confer access, be rewritten or consume a grant", async t => {
    const f = await fixture(t, cloud);
    const service = createAlipayService({ db: f.db, env: {} });
    const end = Date.now() + 86400000;
    for (const bad of [{ userId: "b", mode: live }, { userId: "a", mode: "alipay-test" }]) {
      const before = { ...bad, entitlementExpiresAt: end };
      await f.account(before);
      await assert.rejects(service.entitlement("a"), conflict);
      let invoked = false;
      await assert.rejects(f.db.changeBilling("a", () => {
        invoked = true;
        return { userId: "a", mode: live };
      }, live), conflict);
      assert.equal(invoked, false);
      await assert.rejects(f.grantPlus(), conflict);
      assert.deepEqual(await f.raw(live), before);
    }
    await f.account({ userId: "a", mode: live, entitlementExpiresAt: end });
    assert.equal(await service.entitlement("a"), new Date(end).toISOString());
    assert.equal((await f.grantPlus()).quota.remaining, 3);
  });
  test(label + " displaced profiles cannot mutate billing or use a co-admin allowance", async t => {
    const f = await fixture(t, cloud);
    await f.profile("a", "b");
    let invoked = false;
    await assert.rejects(f.db.changeBilling("a", () => {
      invoked = true;
      return { userId: "a", mode: "test" };
    }), e => [404,409].includes(e.statusCode));
    assert.equal(invoked, false);
    await assert.rejects(f.grantPlus(), conflict);
    await f.profile("a");
    await f.profile("admin", "other");
    await assert.rejects(f.grantPlus(), { statusCode: 403 });
    assert.equal((await f.db.getUser("a")).membershipTier, undefined);
  });
  test(label + " a contradictory customer index cannot be silently replaced by a ledger update", async t => {
    const f = await fixture(t, cloud);
    const before = { userId: "a", mode: live, customerId: "cus_a" };
    await f.account(before);
    for (const bad of [{ userId: "a", mode: "test" }, { userId: "b", mode: live }]) {
      await f.owner(bad);
      let invoked = false;
      await assert.rejects(f.db.changeBilling("a", row => {
        invoked = true;
        return { ...row, status: "active" };
      }, live), conflict);
      assert.equal(invoked, false);
      assert.deepEqual(await f.raw(live), before);
    }
    await f.owner({ userId: "a", mode: live });
    assert.equal((await f.db.changeBilling("a", row => ({ ...row, status: "active" }), live)).status, "active");
  });
  for (const mode of [live, "test"]) test(label + " " + mode + " webhook checks both directions before marking a receipt", async t => {
    const f = await fixture(t, cloud);
    const real = mode === live;
    const event = { id: "evt_synthetic", livemode: real, type: "checkout.session.completed",
      data: { object: { id: "cs_new", customer: "cus_a", mode: "payment" } } };
    let accountReads = 0;
    const stripe = {
      webhooks: { constructEvent: () => event },
      accounts: { retrieve: async () => { accountReads++; return { id: "acct_fixture", country: "CA" }; } }
    };
    const env = { BILLING_PUBLIC_BASE_URL: "https://example.test", BILLING_MODE: "test", STRIPE_SECRET_KEY: "sk_test_demo",
      STRIPE_PLUS_MONTHLY_PRICE_ID: "price_1", STRIPE_WEBHOOK_SECRET: "whsec_fixture", ALIPAY_MODE: "live",
      STRIPE_ALIPAY_SECRET_KEY: "sk_live_demo", STRIPE_ALIPAY_WEBHOOK_SECRET: "whsec_demo", STRIPE_ALIPAY_ACCOUNT_ID: "acct_fixture",
      STRIPE_ALIPAY_MONTH_PRICE_ID: "price_month", STRIPE_ALIPAY_SEMESTER_PRICE_ID: "price_semester" };
    const service = (real ? createAlipayService : createBillingService)({ db: f.db, env, stripe });
    const notify = () => service.webhook(Buffer.from("{}"), "synthetic");
    assert.deepEqual(await notify(), { received: true });
    const before = { userId: "a", mode, accountId: "acct_fixture", customerId: "cus_other", events: [], passOrders: [] };
    await f.account(before, mode);
    await f.owner({ userId: "a", mode }, mode);
    await assert.rejects(notify(), conflict);
    assert.deepEqual(await f.raw(mode), before);
    await f.account({ ...before, customerId: "cus_a" }, mode);
    await f.owner({ userId: "a", mode: real ? "test" : live }, mode);
    await assert.rejects(notify(), conflict);
    assert.deepEqual((await f.raw(mode)).events, []);
    assert.equal(accountReads, 0);
    await f.owner({ userId: "a", mode }, mode);
    const change = f.db.changeBilling.bind(f.db);
    f.db.changeBilling = async (...args) => {
      // Recheck the current row under the write queue, not only at preflight.
      await f.account({ ...before, customerId: "cus_reassigned" }, mode);
      await f.owner({ userId: "a", mode }, mode, "cus_reassigned");
      return change(...args);
    };
    await assert.rejects(notify(), conflict);
    const current = await f.raw(mode);
    assert.equal(current.customerId, "cus_reassigned");
    assert.deepEqual(current.events, []);
    assert.equal(current.lease, undefined);
  });
}
