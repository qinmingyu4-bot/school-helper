"use strict";
// Run on the application server with a private JSON payload on stdin. Never logs secrets.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { execFileSync } = require("node:child_process");
const Stripe = require("stripe");
const { API_VERSION } = require("../lib/billing-service");
const ORIGIN = "https://studybridge.ink";
const EVENTS = ["checkout.session.completed", "checkout.session.expired", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed",
  "payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.canceled", "refund.created", "refund.updated", "refund.failed", "charge.refunded"];
const fail = (message) => Object.assign(Error(message), { safe: true });
function parseEnv(source) {
  // Match the application, including whitespace, quotes and the first assignment.
  return require("../lib/file-environment").fileEnvironment(source);
}
function productionRuntime(fileValues) {
  let identified = false;
  const check = env => {
    if (!env) return;
    // A fallback URL can become active on the next restart. Check both names.
    for (const key of ["APP_BASE_URL", "PUBLIC_BASE_URL", "BILLING_PUBLIC_BASE_URL"]) {
      const base = env[key];
      if (!base) continue;
      if (base !== ORIGIN && (key === "BILLING_PUBLIC_BASE_URL" || base !== ORIGIN + "/")) {
        throw fail("Payment target differs from production. Owner review is required.");
      }
      identified = true;
    }
    if (env.STUDYBRIDGE_PRIVATE_BETA === "true") throw fail("Private beta cannot configure live payment.");
  };
  check(fileValues);
  check(process.env);
  const app = require("../scripts/study-transition").instance(path.resolve("."));
  if (!Number.isSafeInteger(app.pid) || app.pid <= 0 || app.pm2_env.status !== "online") {
    throw fail("The production application process is not online.");
  }
  check(app.pm2_env);
  check(app.pm2_env.env);
  if (!identified) throw fail("A verified production origin is required before configuring payment.");
  return app.pm2_env;
}
function renderEnv(source, values) {
  return source.split(/\r?\n/).filter((line) => !Object.hasOwn(values, line.split("=", 1)[0].trim())).join("\n").trimEnd() + "\n" + Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
}
function configurationMatches(source, runtime, values) {
  const fileValues = parseEnv(source);
  const keys = source.split(/\r?\n/).filter(line => line.includes("=")).map(line => line.split("=", 1)[0].trim());
  return Object.entries(values).every(([key, value]) => keys.filter((name) => name === key).length === 1 && fileValues[key] === value &&
    String(runtime[key] ?? runtime.env?.[key] ?? fileValues[key] ?? "") === value);
}
// Keep provider responses and identifiers out of CI output.
function failureCategory(error) {
  if (error?.type === "StripePermissionError" || error?.statusCode === 403) return "permission denied";
  if (error?.type === "StripeAuthenticationError") return "authentication rejected";
  if (error?.type === "StripeInvalidRequestError") return "request rejected";
  if (error?.type === "StripeConnectionError") return "connection failed";
  return "verification failed";
}
async function checked(label, work) {
  try { return await work(); }
  catch (error) { throw fail(label + ": " + failureCategory(error) + "."); }
}
// Direct Stripe merchants can enable Alipay in Checkout without a Connect capability.
// Verify the same CAD Price without a customer or a payment, then close the private session.
async function checkoutSupportsAlipay(stripe, priceId) {
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment", allowed_payment_method_types: ["alipay"], line_items: [{ price: priceId, quantity: 1 }],
      automatic_tax: { enabled: true }, billing_address_collection: "required",
      adaptive_pricing: { enabled: false }, success_url: ORIGIN + "/app", cancel_url: ORIGIN + "/app",
      expires_at: Math.floor(Date.now() / 1000) + 3600
    });
  } catch (error) {
    console.log("Stripe Alipay Checkout check: " + failureCategory(error) + ".");
    return false;
  }
  const closed = await checked("Expiring the unpaid Alipay verification session", () => stripe.checkout.sessions.expire(session.id));
  return session.livemode === true && session.status === "open" && session.payment_status === "unpaid" &&
    session.currency === "cad" && session.payment_method_types?.includes("alipay") &&
    closed.id === session.id && closed.status === "expired";
}
function validatePayload(payload) {
  if (!payload || !Object.hasOwn(payload, "checkoutAccess") || !["closed", "owner", "public"].includes(payload.checkoutAccess)) {
    throw fail("Set checkoutAccess explicitly to closed, owner or public. Configuration was not changed.");
  }
  const fields = ["secretKey", "webhookSecret", "webhookId", "accountId", "ownerEmail", "monthPriceId", "semesterPriceId"];
  if (!fields.every(key => Object.hasOwn(payload, key) && typeof payload[key] === "string") ||
      !/^(?:sk|rk)_live_[A-Za-z0-9_]+$/.test(payload.secretKey || "") || !/^whsec_[A-Za-z0-9_]+$/.test(payload.webhookSecret || "") || !/^we_[A-Za-z0-9_]+$/.test(payload.webhookId || "") ||
      !/^acct_[A-Za-z0-9]+$/.test(payload.accountId || "") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.ownerEmail || "") ||
      ![payload.monthPriceId, payload.semesterPriceId].every((id) => /^price_[A-Za-z0-9_]+$/.test(id || "")) || payload.monthPriceId === payload.semesterPriceId) throw fail("Invalid private Alipay configuration.");
}
async function prepare(payload, stripe, db, { activateChannels = false } = {}) {
  validatePayload(payload);
  const access = payload.checkoutAccess;
  const account = await checked("Stripe merchant account", () => stripe.accounts.retrieve());
  if (account.id !== payload.accountId || account.country !== "CA") throw fail("The key belongs to a different Stripe account. Configuration was not changed.");
  if (access !== "closed" && (!account.charges_enabled || !account.payouts_enabled)) {
    throw fail("The merchant is not ready for live checkout.");
  }
  const hook = await checked("Stripe webhook lookup", () => stripe.webhookEndpoints.retrieve(payload.webhookId));
  let cards = access !== "closed" && account.capabilities?.card_payments === "active";
  if (!hook.livemode || hook.status !== "enabled" || hook.url !== `${ORIGIN}/api/billing/alipay/webhook` || hook.api_version !== API_VERSION ||
      !EVENTS.every((event) => hook.enabled_events?.includes(event) || hook.enabled_events?.includes("*"))) throw fail("The live webhook destination/version/events do not match.");
  for (const [priceId, amount] of [[payload.monthPriceId, 1999], [payload.semesterPriceId, 6999]]) {
    const price = await checked("Stripe pass price", () => stripe.prices.retrieve(priceId, { expand: ["product"] }));
    if (!price.livemode || !price.active || price.type !== "one_time" || price.currency !== "cad" || price.unit_amount !== amount || price.tax_behavior !== "exclusive" ||
        !price.product?.active || price.product.tax_code !== "txcd_10105001") throw fail("Draft Alipay Prices must match the expected CAD amounts and AI service tax category.");
  }
  const tax = await checked("Stripe Tax settings", () => stripe.tax.settings.retrieve());
  if (tax.status !== "active") throw fail("Stripe Tax origin/settings are incomplete.");
  const owner = await checked("Billing owner lookup", () => db.findUserByEmail(payload.ownerEmail.trim().toLowerCase(), { consistent: true }));
  if (!owner?.id || !/^[\w-]{1,100}$/.test(owner.id)) throw fail("The existing StudyBridge owner account was not found.");
  const alipayCapability = account.capabilities?.alipay_payments;
  const alipayVerified = access !== "closed" && activateChannels && alipayCapability !== "active" &&
    await checkoutSupportsAlipay(stripe, payload.monthPriceId);
  const alipayAvailable = alipayCapability === "active" || alipayVerified;
  if (access !== "closed" && !cards && !alipayAvailable) throw fail("No verified Stripe payment method is available.");
  if (cards) {
    const disputeEvent = "charge.dispute.closed";
    const subscribed = endpoint => endpoint.enabled_events?.includes("*") || endpoint.enabled_events?.includes(disputeEvent);
    if (!activateChannels && !subscribed(hook)) throw fail("The live webhook is missing the closed card dispute event.");
    if (activateChannels) {
      let step = "Stripe Disputes Read";
      try {
        await stripe.disputes.list({ limit: 1 });
        if (!subscribed(hook)) {
          step = "Stripe webhook subscription to charge.dispute.closed";
          const updated = await stripe.webhookEndpoints.update(payload.webhookId, { enabled_events: [...hook.enabled_events, disputeEvent] });
          if (!subscribed(updated)) throw fail("Card dispute event subscription could not be confirmed.");
        }
      } catch (error) {
        const reason = step + ": " + failureCategory(error) + ".";
        if (!alipayAvailable) {
          throw fail(reason + " The merchant has no active Alipay capability to fall back to.");
        }
        cards = false;
        console.log(reason + " Alipay is available independently.");
      }
    }
  }
  return { ALIPAY_MODE: "live", STRIPE_PLUS_ALIPAY_VERIFIED_CAPABILITY: alipayVerified ? (alipayCapability || "absent") : "", STRIPE_PLUS_CARD_ENABLED: String(cards), ALIPAY_CHECKOUT_ACCESS: access, ALIPAY_PRICES_APPROVED: String(access !== "closed"), ALIPAY_TERMS_VERSION: access === "closed" ? "" : "plus-cad-pass-v1", ALIPAY_OWNER_USER_ID: owner.id,
    ALIPAY_MONTH_AMOUNT_CENTS: "1999", ALIPAY_SEMESTER_AMOUNT_CENTS: "6999", BILLING_PUBLIC_BASE_URL: ORIGIN, STRIPE_ALIPAY_ACCOUNT_ID: payload.accountId,
    STRIPE_ALIPAY_SECRET_KEY: payload.secretKey, STRIPE_ALIPAY_WEBHOOK_SECRET: payload.webhookSecret,
    STRIPE_ALIPAY_MONTH_PRICE_ID: payload.monthPriceId, STRIPE_ALIPAY_SEMESTER_PRICE_ID: payload.semesterPriceId };
}
async function replacePrivate(file, bytes) {
  const temporary = `${file}.alipay-${require("node:crypto").randomUUID()}`;
  try { await fs.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 }); await fs.rename(temporary, file); }
  finally { await fs.rm(temporary, { force: true }); }
}
function restart(values) { execFileSync("pm2", ["restart", "studybridge", "--update-env"], { env: { ...process.env, ...values }, stdio: "pipe" }); }
async function main() {
  // Require a deliberate audience before running commands or touching the environment.
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 16384) throw fail("Private configuration payload is too large.");
  }
  const payload = JSON.parse(input);
  validatePayload(payload);
  const expected = process.argv[2], revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/.test(expected || "") || expected !== revision) throw fail("Expected deployment revision does not match. Configuration was not changed.");
  const envFile = path.resolve(".env");
  if (!(await fs.lstat(envFile)).isFile()) throw fail("Expected a regular production .env file.");
  const lock = await fs.open(`${envFile}.alipay-lock`, "wx", 0o600).catch(error => {
    if (error.code === "EEXIST") throw fail("Another payment configuration lock already exists.");
    throw fail("Could not lock the production environment file.");
  });
  try {
    const original = await fs.readFile(envFile), fileValues = parseEnv(original.toString());
    // Channel checks may create an unpaid session or update a webhook.
    const runtime = productionRuntime(fileValues);
    for (const [key, value] of Object.entries(fileValues)) if (process.env[key] === undefined) process.env[key] = value;
    const stripe = new Stripe(payload.secretKey, { apiVersion: API_VERSION, timeout: 15000, maxNetworkRetries: 1 });
    const { StudyBridgeDatabase } = require("../lib/database");
    console.log("Checking production payment settings.");
    const values = await prepare(payload, stripe, new StudyBridgeDatabase(), { activateChannels: true });
    console.log("Stripe merchant, prices, webhook, and tax checks passed.");
    const channelStatus = "Checkout access=" + values.ALIPAY_CHECKOUT_ACCESS + ", cards=" + values.STRIPE_PLUS_CARD_ENABLED + ", Alipay Checkout probe=" + (values.STRIPE_PLUS_ALIPAY_VERIFIED_CAPABILITY ? "verified" : "not used");

    const previous = Object.fromEntries(Object.keys(values).map((key) => [key, runtime[key] ?? runtime.env?.[key] ?? fileValues[key] ?? ""]));
    if (configurationMatches(original.toString(), runtime, values)) {
      console.log("Provider and runtime verified. " + channelStatus);
      return;
    }
    const backupRoot = path.join(os.homedir(), ".studybridge-private-backups"); await fs.mkdir(backupRoot, { recursive: true, mode: 0o700 });
    const backup = await fs.mkdtemp(path.join(backupRoot, "alipay-"));
    await fs.writeFile(path.join(backup, ".env"), original, { mode: 0o600 });
    await fs.writeFile(path.join(backup, "previous-alipay-environment.json"), JSON.stringify(previous), { mode: 0o600 });
    if (!(await fs.readFile(envFile)).equals(original)) throw fail("Private configuration changed concurrently. No change made.");
    try {
      await replacePrivate(envFile, renderEnv(original.toString(), values)); restart(values);
      let ready = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        try { const response = await fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(2000) }); ready = response.ok && (await response.json()).ok === true; } catch { /* Wait for restart. */ }
        if (ready) break; await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      if (!ready) throw fail("Application health verification failed.");
      const currentRuntime = productionRuntime(values);
      if (!Object.entries(values).every(([key, value]) => String(currentRuntime[key] ?? currentRuntime.env?.[key] ?? "") === value)) throw fail("Private runtime configuration verification failed.");
      const result = await fetch("http://127.0.0.1:3000/api/billing/alipay/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (result.status !== 401) throw fail("Payment endpoint authentication check failed.");
      execFileSync("pm2", ["save"], { stdio: "pipe" });
    } catch {
      await replacePrivate(envFile, original); restart(previous);
      throw fail("Alipay setup validation failed. Previous private configuration was restored.");
    }
    console.log("Plus pass configuration verified. " + channelStatus);
  } finally { await lock.close(); await fs.rm(`${envFile}.alipay-lock`, { force: true }); }
}
if (require.main === module) main().catch((error) => { console.error(error.safe ? error.message : "Private Alipay setup failed (" + (["TypeError", "SyntaxError", "RangeError"].includes(error.name) ? error.name : ["EACCES", "EEXIST", "ENOENT", "ENOBUFS", "ENOSPC"].includes(error.code) ? error.code : "runtime error") + ")."); process.exitCode = 1; });
module.exports = { prepare, parseEnv, renderEnv, configurationMatches, EVENTS, ORIGIN };
