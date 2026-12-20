(function (root) {
  "use strict";
  const ui = root.StudyBridgeI18n;
  const passes = {
    month: { name: "Plus 月卡", days: 30, cad: "19.99" },
    semester: { name: "Plus 学期卡", days: 120, cad: "69.99" }
  };
  const text = key => ui.text(key);
  const button = (action, label, primary = false) => '<button type="button" data-plan-action="' + action + '"' +
    (primary ? ' class="plans-primary"' : '') + '>' + text(label) + '</button>';
  function card({ name, description, price, term, action, note, features }) {
    return '<article class="plans-card"><div class="plans-top"><img class="plans-logo" src="/brand/book-bridge-monochrome.svg" alt="">' +
      '<h2>' + text(name) + '</h2>' +
      (description ? '<p>' + text(description) + '</p>' : '') +
      (price ? '<div class="plans-price"><b>$' + price + '</b><small>CAD' + (term ? ' / ' + text(term) : '') + '</small></div>' : '') +
      action + (note ? '<small>' + text(note) + '</small>' : '') + '</div>' +
      (features ? '<ul>' + features.map(feature => '<li>' + text(feature) + '</li>').join('') + '</ul>' : '') + '</article>';
  }
  function open({ getUser, appearance, request, billing }) {
    if (!getUser() || document.querySelector('.plus-plans[open]')) return;
    const dialog = document.createElement("dialog");
    dialog.className = "plus-plans";
    dialog.setAttribute("aria-labelledby", "plus-plans-title");
    let step = "plans", selected = "month", consent = false;
    let submitting = false;
    const checkout = root.StudyBridgeBilling.createController({
      channel: "alipay", request, getUser,
      onChange: () => { if (dialog.open) render(); },
      redirect: url => { if (dialog.open) root.location.assign(url); }
    });
    const headings = { plans: "选择你的学习方案", confirm: "确认会员卡", pay: "模拟收银台", pending: "正在确认付款",
      paid: "模拟付款成功", failed: "模拟付款失败", unpaid: "订单待付款", refunded: "模拟退款已完成" };
    function render() {
      const pass = passes[selected];
      const { data, busy, error } = checkout.snapshot();
      const preview = data?.previewOnly === true;
      let body;
      if (step === "plans") {
        const tier = getUser()?.membershipTier || "standard";
        body = '<div class="plans-grid">' +
          card({
            name: "普通版", description: "日常学习，从这里开始。", price: "0",
            action: '<button type="button" disabled>' + text(tier === "standard" ? "当前方案" : "基础方案") + '</button>',
            note: "免费使用", features: ["标准每周 AI 额度", "512 MiB 基础上传空间", "课程资料、笔记和学习对话"]
          }) +
          card({
            name: passes.month.name, description: "适合接下来一个月的集中学习。", price: passes.month.cad,
            term: "30 天", action: button("month", "选择月卡", true), note: "一次性购买 · 手动续费",
            features: ["每周 AI 额度为普通版的 4 倍", "5 GiB 基础上传空间", "保留已有课程和学习记录"]
          }) +
          card({
            name: passes.semester.name, description: "一次购买，覆盖 120 天的学习。", price: passes.semester.cad,
            term: "120 天", action: button("semester", "选择学期卡", true), note: "比连续买 4 张月卡省 CAD 9.97",
            features: ["与月卡相同的 Plus 权益", "5 GiB 基础上传空间", "提前续费，剩余天数接续"]
          }) +
          card({
            name: "Pro",
            action: '<button type="button" class="plans-unavailable" disabled>' + text(tier === "pro" ? "当前方案" : "暂未开放") + '</button>'
          }) + '</div><p class="plans-note">' + text('仅 Plus 和 Pro 会员可使用「深度」和「极限」思考强度。') + '</p>';
      } else {
        const summary = '<p><b>' + text(pass.name) + '</b> · CAD ' + pass.cad + ' · ' + text(pass.days === 30 ? "30 天" : "120 天") + '</p>';
        const offer = data?.passes?.plans?.find(plan => plan.id === selected);
        const available = data?.canCheckout && offer?.amount === Math.round(Number(pass.cad) * 100) &&
          offer.days === pass.days && offer.currency === "cad";
        const consentLabel = data?.realCharges ? "我确认所选价格、天数及付款页显示的税费；本次会真实付款，到期手动续费。" : "我确认所选测试价格与天数；本次不会真实扣款，到期手动续费。";
        const payForm = available ? '<p>' + text("Stripe 收银台将显示可用付款方式、适用税费及最终总额。") +
          '</p><label><input type="checkbox" data-plan-consent ' + (consent ? 'checked ' : '') + (busy ? 'disabled' : '') + '> ' + text(consentLabel) +
          '</label><button type="button" data-plan-action="checkout" class="plans-primary" ' + (!consent || busy ? 'disabled' : '') + '>' +
          text(data.realCharges ? "前往 Stripe 付款" : "前往 Stripe 测试付款") + '</button>' :
          '<p>' + text(busy ? "正在读取订阅状态…" : error ? "暂时无法读取付款状态。" : "该套餐暂未开放付款。") + '</p>';
        const details = {
          confirm: !preview ? payForm : '<p>' + text("正式购买时，Stripe 收银台将显示适用税费及最终总额。") + '</p><label><input type="checkbox" data-plan-consent> ' +
            text("我确认所选价格与有效期。本次为一次性购买，到期手动续费。") + '</label><button type="button" data-plan-action="pay" class="plans-primary" disabled>' + text("前往模拟付款") + '</button>',
          pay: button("pending", "模拟付款成功", true) + button("failed", "模拟付款失败") + button("unpaid", "暂不付款"),
          pending: button("paid", "刷新模拟付款状态", true),
          paid: '<p>' + text("模拟订单已完成。测试账号的实际会员权益以账号资料为准。") + '</p>' + button("plans", "返回套餐", true) + button("refunded", "模拟全额退款"),
          failed: button("confirm", "重新确认订单", true), unpaid: button("pay", "继续原订单", true) + button("plans", "关闭订单"),
          refunded: button("plans", "返回套餐", true)
        };
        body = '<section class="plans-review">' + summary + details[step] +
          (error ? '<p role="alert" data-plan-error></p>' + button("retry", "重试") : '') +
          (!preview && !busy ? button("orders", "付款与订单") : '') + '</section>';
      }
      dialog.innerHTML = '<header class="plans-bar">' + button("back", "‹ 返回") + '<b>StudyBridge</b>' + button("appearance", "个性化") +
        '</header><main class="plans-body"><h1 id="plus-plans-title" tabindex="-1">' + text(headings[step]) + '</h1>' +
        body + (step === "plans" ? '<div class="plans-note">' + button("orders", "付款与订单") + '</div>' : '') + (preview ? '<p class="plans-note">' + text("测试服体验 · 所有付款均为模拟") + '</p>' : '') + '</main>';
      const alert = dialog.querySelector("[data-plan-error]");
      if (alert) alert.textContent = error;
      dialog.scrollTop = 0;
      if (dialog.open) dialog.querySelector("h1").focus({ preventScroll: true });
    }
    dialog.addEventListener("change", event => {
      if (!event.target.matches("[data-plan-consent]")) return;
      consent = event.target.checked;
      const pay = dialog.querySelector('[data-plan-action="pay"], [data-plan-action="checkout"]');
      if (pay) pay.disabled = !consent || checkout.snapshot().busy;
    });
    dialog.addEventListener("click", event => {
      const control = event.target.closest("[data-plan-action]");
      if (!control || control.disabled) return;
      const action = control.dataset.planAction;
      if (action === "checkout") {
        if (step === "confirm" && consent && !submitting) {
          submitting = true;
          void checkout.act("checkout", true, selected).finally(() => { submitting = false; });
        }
        return;
      }
      if (submitting) return;
      if (action === "retry") { consent = false; void checkout.load(); return; }
      if (action === "orders") { dialog.close(); billing(); return; }
      if (action === "back" && step === "plans") return dialog.close();
      if (action === "appearance") { dialog.close(); appearance(); return; }
      if (Object.hasOwn(passes, action)) { selected = action; consent = false; step = "confirm"; }
      else if (action === "back") step = "plans";
      else if (checkout.snapshot().data?.previewOnly && Object.hasOwn(headings, action)) step = action;
      else return;
      render();
    });
    const unbind = ui.subscribe(render);
    dialog.addEventListener("close", () => { checkout.dispose(); unbind(); dialog.remove(); }, { once: true });
    document.body.append(dialog);
    render();
    dialog.showModal();
    void checkout.activate();
    dialog.querySelector("h1").focus({ preventScroll: true });
  }
  root.StudyBridgePlusPlans = { open };
})(globalThis);
