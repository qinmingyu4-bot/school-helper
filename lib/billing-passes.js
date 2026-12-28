"use strict";
const { randomUUID } = require("node:crypto");
const { validCheckoutId } = require("./billing-identity");
const DAY = 86400000;
const open = (order) => ["creating", "open", "processing"].includes(order.status);
function passConfig(env, enabled) {
  const plans = [
    { id: "month", days: 30, amount: Number(env.BILLING_MONTH_PASS_AMOUNT_CENTS || 1999), priceId: env.STRIPE_MONTH_PASS_PRICE_ID },
    { id: "semester", days: 120, amount: Number(env.BILLING_SEMESTER_PASS_AMOUNT_CENTS || 6999), priceId: env.STRIPE_SEMESTER_PASS_PRICE_ID }
  ];
  const configured = enabled && env.BILLING_WALLET_PASSES_ENABLED === "true" && plans.every((p) => /^price_[A-Za-z0-9_]+$/.test(p.priceId || "") && Number.isSafeInteger(p.amount) && p.amount >= 100 && p.amount <= 100000) &&
    new Set([...plans.map((p) => p.priceId), env.STRIPE_PLUS_MONTHLY_PRICE_ID]).size === 3;
  return { configured: Boolean(configured), plans };
}
// Rebuild from durable, verified purchases, never from notification counts or the current time.
function passEnd(orders) {
  let end = 0;
  for (const order of [...orders].filter((o) => o.paidAt && o.refundedAmount + (o.lostDisputeAmount || 0) < (o.chargedAmount || o.amount)).sort((a, b) => a.paidAt - b.paidAt || a.id.localeCompare(b.id))) {
    const paidAmount = order.chargedAmount || order.amount;
    end = Math.max(end, order.paidAt) + Math.floor(order.days * DAY * (paidAmount - order.refundedAmount - (order.lostDisputeAmount || 0)) / paidAmount);
  }
  return end;
}
function publicPasses(state, config, now) {
  const orders = state.passOrders || [], end = passEnd(orders), pending = orders.find(open);
  return { configured: config.configured, plans: config.plans.map(({ id, days, amount }) => ({ id, days, amount: Number.isSafeInteger(amount) && amount >= 100 && amount <= 100000 ? amount : id === "month" ? 1999 : 6999, currency: "cad" })),
    status: end > now ? "active" : end ? "expired" : "none", expiresAt: end ? new Date(end).toISOString() : null,
    pending: pending ? { plan: pending.plan, status: pending.status, canCancel: Boolean(pending.sessionId) && pending.status === "open" || pending.status === "creating" && !pending.sessionId && pending.until <= now } : null,
    latest: orders.length ? { plan: orders.at(-1).plan, status: orders.at(-1).status } : null };
}
function createPassService({ stripe, config, base, now, fail, stripeRedirect, objectId, integration }) {
  const live = config.live === true, methods = config.methods || ["alipay", "wechat_pay"];
  const invalid = () => fail(503, "测试会员卡付款信息无法确认，请联系管理员。");
  const enabled = () => { if (!config.configured) throw fail(503, "微信和支付宝测试付款尚未配置，请联系管理员。"); };
  const metadata = (userId, id) => ({ studybridge_user_id: userId, studybridge_integration: integration, studybridge_pass_order: id });
  const orderMethods = order => order.paymentMethods || config.legacyMethods || methods;
  function owned(value, state, order) {
    return value?.livemode === live && objectId(value.customer) === state.customerId && Object.entries(metadata(state.userId, order.id)).every(([key, val]) => value.metadata?.[key] === val);
  }
  async function readOrder(state, order, suppliedSession) {
    if (!order.sessionId && !suppliedSession) return order;
    const session = suppliedSession || await stripe.checkout.sessions.retrieve(order.sessionId);
    if (!owned(session, state, order) || session.mode !== "payment" || session.client_reference_id !== state.userId || order.sessionId && order.sessionId !== session.id) throw invalid();
    const lines = await stripe.checkout.sessions.listLineItems(session.id, { limit: 2 });
    const line = lines.data?.[0];
    const chargedAmount = session.amount_total;
    if (lines.has_more || lines.data?.length !== 1 || line.quantity !== 1 || line.price?.id !== order.priceId || line.price?.type !== "one_time" || line.price?.currency !== "cad" || line.price?.unit_amount !== order.amount ||
        (!config.automaticTax && chargedAmount !== order.amount) || session.currency !== "cad") throw invalid();
    if (config.automaticTax && (session.amount_subtotal !== order.amount || session.total_details?.amount_discount !== 0 || session.total_details?.amount_shipping !== 0 ||
        !Number.isSafeInteger(session.total_details?.amount_tax) || session.total_details.amount_tax < 0 || chargedAmount !== order.amount + session.total_details.amount_tax ||
        session.automatic_tax?.enabled !== true || line.price.tax_behavior !== "exclusive" || line.price.livemode !== live)) throw invalid();
    const result = { ...order, sessionId: session.id, status: session.status === "expired" ? "expired" : session.status === "complete" ? "processing" : "open" };
    if (order.paidAt && session.payment_status !== "paid") throw invalid();
    if (session.payment_status !== "paid") {
      if (session.status === "complete" && objectId(session.payment_intent)) {
        const pending = await stripe.paymentIntents.retrieve(objectId(session.payment_intent));
        if (!owned(pending, state, order) || pending.amount !== chargedAmount || pending.currency !== "cad") throw invalid();
        if (["canceled", "requires_payment_method"].includes(pending.status)) return { ...result, status: "failed", intentId: pending.id };
      }
      return result;
    }
    if (session.status !== "complete" || !objectId(session.payment_intent) || config.automaticTax && session.automatic_tax.status !== "complete") throw invalid();
    const intent = await stripe.paymentIntents.retrieve(objectId(session.payment_intent), { expand: ["latest_charge"] });
    const charge = intent.latest_charge;
    if (!owned(intent, state, order) || intent.status !== "succeeded" || intent.amount !== chargedAmount || intent.amount_received !== chargedAmount || intent.currency !== "cad" ||
        !charge || typeof charge === "string" || charge.livemode !== live || !charge.paid || !charge.captured || objectId(charge.customer) !== state.customerId || objectId(charge.payment_intent) !== intent.id ||
        charge.amount !== chargedAmount || charge.currency !== "cad" || !orderMethods(order).includes(charge.payment_method_details?.type) || !Number.isSafeInteger(charge.created) || charge.created <= 0 || charge.created * 1000 > now() + 300000 ||
        order.chargedAmount && order.chargedAmount !== chargedAmount ||
        order.intentId && order.intentId !== intent.id || order.paidAt && order.paidAt !== charge.created * 1000) throw invalid();
    let refunded = 0, cursor, complete = false;
    for (let page = 0; page < 20; page++) {
      const refunds = await stripe.refunds.list({ payment_intent: intent.id, limit: 100, ...(cursor ? { starting_after: cursor } : {}) });
      if (!Array.isArray(refunds.data)) throw invalid();
      for (const refund of refunds.data) {
        if (objectId(refund.payment_intent) !== intent.id || refund.currency !== "cad" || !Number.isSafeInteger(refund.amount) || refund.amount < 0) throw invalid();
        if (refund.status === "succeeded") refunded += refund.amount;
      }
      if (!refunds.has_more) { complete = true; break; }
      cursor = refunds.data.at(-1)?.id; if (!cursor) break;
    }
    if (!complete || refunded > chargedAmount) throw invalid();
    let lostDisputeAmount = 0;
    if (charge.payment_method_details.type === "card" && charge.disputed) {
      const disputes = await stripe.disputes.list({ charge: charge.id, limit: 100 });
      if (disputes.has_more || !Array.isArray(disputes.data) || !disputes.data.length) throw invalid();
      for (const dispute of disputes.data) {
        if (objectId(dispute.charge) !== charge.id || dispute.currency !== "cad" || dispute.livemode !== live ||
            !Number.isSafeInteger(dispute.amount) || dispute.amount <= 0 || dispute.amount > chargedAmount) throw invalid();
        if (dispute.status === "lost") lostDisputeAmount += dispute.amount;
      }
    }
    return { ...result, ...(charge.payment_method_details.type === "card" ? { lostDisputeAmount } : {}), ...(config.automaticTax ? { chargedAmount, taxAmount: session.total_details.amount_tax } : {}), intentId: intent.id, paidAt: charge.created * 1000, refundedAmount: refunded, status: lostDisputeAmount ? "dispute_lost" : refunded === chargedAmount ? "refunded" : refunded ? "partially_refunded" : "paid" };
  }
  // A failed create response is ambiguous. Once its fixed expiry has passed,
  // reconcile this customer's Checkout history before allowing a replacement.
  async function recoverExpiredCreation(state, order) {
    if (!state.customerId) throw invalid();
    let cursor;
    let match;
    do {
      const page = await stripe.checkout.sessions.list({ customer: state.customerId, limit: 100,
        ...(cursor ? { starting_after: cursor } : {}) });
      if (!Array.isArray(page.data) || typeof page.has_more !== "boolean") throw invalid();
      for (const session of page.data) {
        if (session.metadata?.studybridge_pass_order !== order.id) continue;
        if (match || !owned(session, state, order)) throw invalid();
        match = session;
      }
      if (!page.has_more) break;
      const next = page.data.at(-1)?.id;
      if (!next || next === cursor) throw invalid();
      cursor = next;
    } while (true);
    return match ? readOrder(state, order, match) : { ...order, status: "expired" };
  }

  async function reconcile(get, save, target = {}) {
    let session;
    if (target.sessionId) session = await stripe.checkout.sessions.retrieve(target.sessionId);
    let orders = get().passOrders || [], changed = false;
    for (let index = 0; index < orders.length; index++) {
      const order = orders[index];
      const selected = target.sessionId ? order.sessionId === target.sessionId || session?.metadata?.studybridge_pass_order === order.id : target.intentId ? order.intentId === target.intentId || target.orderId === order.id :
        open(order) || order.paidAt >= now() - 181 * DAY;
      if (!selected) continue;
      if (target.intentId && !order.sessionId) {
        const sessions = await stripe.checkout.sessions.list({ payment_intent: target.intentId, limit: 2 });
        if (sessions.has_more || sessions.data?.length !== 1) throw invalid();
        session = sessions.data[0];
      }
      const missingSession = !target.sessionId && !target.intentId && !order.sessionId && order.status === "creating";
      const next = missingSession && order.until <= now()
        ? await recoverExpiredCreation(get(), order)
        : await readOrder(get(), order, session);
      if (JSON.stringify(next) !== JSON.stringify(order)) { orders = orders.map((o, i) => i === index ? next : o); changed = true; }
    }
    if (changed) await save({ passOrders: orders });
    return get();
  }
  async function checkout(user, values, get, save, ensureCustomer, paymentMethods) {
    enabled();
    if (values.consent !== true) throw fail(400, "请先确认会员卡测试价格和手动续费说明。");
    if (Object.keys(values).some((key) => !["userId", "plan", "consent", "requestId"].includes(key)) || !validCheckoutId(values.requestId) || !config.plans.some((p) => p.id === values.plan)) throw fail(400, "测试会员卡请求无效，请刷新后重试。");
    const pendingBefore = (get().passOrders || []).find(open);
    await reconcile(get, save);
    if (pendingBefore && get().passOrders.find(order => order.id === pendingBefore.id)?.paidAt) {
      throw fail(409, "上一笔付款已确认，请刷新会员状态。");
    }
    // Older validators coerced numbers and singleton arrays to text. Compare
    // their original text without accepting non-strings or rewriting history.
    if ((get().passOrders || []).some(o => !open(o) && String(o.requestId ?? "") === values.requestId)) {
      throw fail(409, "此会员卡订单已处理，请刷新状态后重试。");
    }
    const plan = config.plans.find((p) => p.id === values.plan), price = await stripe.prices.retrieve(plan.priceId, ...(config.automaticTax ? [{ expand: ["product"] }] : []));
    if (price.livemode !== live || !price.active || price.type !== "one_time" || price.currency !== "cad" || price.unit_amount !== plan.amount ||
        config.automaticTax && (price.tax_behavior !== "exclusive" || !price.product?.active || objectId(price.product.tax_code) !== config.taxCode)) throw fail(503, "测试套餐配置不一致，请联系管理员。");
    await ensureCustomer();
    const fingerprint = JSON.stringify([plan.priceId, plan.amount, plan.days, base, ...(config.automaticTax ? [integration, config.taxCode, true, config.termsVersion] : [])]);
    let order = (get().passOrders || []).find(open);
    if (order && (order.plan !== plan.id || order.fingerprint !== fingerprint)) throw fail(409, "请先完成或关闭待付款会员卡订单，再选择其他套餐。");
    if (order?.status === "processing") throw fail(409, "正在确认测试付款，请刷新订阅状态。");
    if (!order) {
      if ((get().passOrders || []).length >= 100) throw fail(409, "测试会员卡订单已达上限，请联系管理员。");
      order = { id: randomUUID(), requestId: values.requestId, plan: plan.id, days: plan.days, amount: plan.amount, priceId: plan.priceId, fingerprint, ...(paymentMethods ? { paymentMethods } : {}),
        ...(config.termsVersion ? { termsVersion: config.termsVersion, realCharges: live } : {}),
        status: "creating", until: now() + 3600000, refundedAmount: 0 };
      await save({ passOrders: [...(get().passOrders || []), order] });
    }
    if (order.sessionId) {
      const session = await stripe.checkout.sessions.retrieve(order.sessionId);
      if (session.status === "open" && session.expires_at * 1000 > now()) return { url: stripeRedirect(session.url, "checkout.stripe.com") };
      throw fail(409, "正在确认测试付款，请刷新订阅状态。");
    }
    // A lost creation response remains recoverable by its original idempotency key or webhook.
    if (order.until <= now()) throw fail(409, "待付款订单需要核对，请联系管理员后重试。");
    const value = await stripe.checkout.sessions.create({ mode: "payment", customer: get().customerId, client_reference_id: user.id,
      line_items: [{ price: order.priceId, quantity: 1 }], allowed_payment_method_types: orderMethods(order), ...(orderMethods(order).includes("wechat_pay") ? { payment_method_options: { wechat_pay: { client: "web" } } } : {}),
      ...(config.automaticTax ? { automatic_tax: { enabled: true }, customer_update: { address: "auto" }, billing_address_collection: "required", adaptive_pricing: { enabled: false } } : {}),
      metadata: metadata(user.id, order.id), payment_intent_data: { metadata: metadata(user.id, order.id) }, expires_at: Math.floor(order.until / 1000),
      success_url: `${base}/app?billing=return`, cancel_url: `${base}/app?billing=cancelled` }, { idempotencyKey: `${config.idempotencyPrefix || "sb-test"}-pass-${order.id}` });
    if (!owned(value, get(), order) || value.mode !== "payment") throw invalid();
    const url = stripeRedirect(value.url, "checkout.stripe.com");
    await save({ passOrders: get().passOrders.map((o) => o.id === order.id ? { ...o, sessionId: value.id, status: "open" } : o) });
    return { url };
  }
  async function cancel(get, save) {
    const pending = (get().passOrders || []).find(open);
    await reconcile(get, save);
    const order = (get().passOrders || []).find(open);
    if (pending && !order) return get();
    if (!order?.sessionId || order.status !== "open") throw fail(409, "当前会员卡订单无法关闭，请先刷新付款状态。");
    await stripe.checkout.sessions.expire(order.sessionId);
    return reconcile(get, save, { sessionId: order.sessionId });
  }
  return { checkout, reconcile, cancel };
}
module.exports = { passConfig, publicPasses, createPassService, passEnd };
