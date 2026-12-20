(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeSettings = factory();
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;

  // Categories and their persistent panels form the extension point for future settings.
  const sections = Object.freeze([
    { id: "account", name: "账号与资料", hint: "个人信息与登录", icon: "◎", group: "你的账号" },
    { id: "security", name: "账号安全", hint: "设置或修改网站密码", icon: "◇", group: "你的账号" },
    { id: "usage", name: "AI 额度", hint: "剩余额度与恢复时间", icon: "◔", group: "你的账号" },
    { id: "billing", name: "订阅与账单", hint: "会员卡、订阅与账单", icon: "▣", group: "你的账号" },
    { id: "mailbox", name: "邮箱授权", hint: "绑定 Gmail 与 Outlook", icon: "✉", group: "你的账号" },
    { id: "learning", name: "学习与 AI", hint: "回答语言与学习方式", icon: "✦", group: "偏好设置" },
    { id: "appearance", name: "个性化", hint: "Logo、界面色调与显示", icon: "◐", group: "偏好设置" },
    { id: "reminders", name: "通知与提醒", hint: "日程与同学消息", icon: "◷", group: "学习空间" },
    { id: "data", name: "隐私与数据", hint: "资料可见性与偏好副本", icon: "▤", group: "学习空间" },
    { id: "about", name: "帮助与关于", hint: "使用说明与版本", icon: "ⓘ", group: "学习空间" }
  ].map(Object.freeze));
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function preferenceBackup({ appearance, learning, version, date = new Date() }) {
    return { format: "studybridge-preferences", formatVersion: 1, appVersion: String(version), exportedAt: date.toISOString(),
      appearance: { theme: appearance.theme, ...(appearance.mode === "dark" ? { mode: "dark" } : {}),
        ...(appearance.logo === "color" ? { logo: "color" } : {}),
        ...(appearance.showReplySources === true ? { showReplySources: true } : {}) }, learningStyle: { englishTerms: Boolean(learning.englishTerms), englishAnswers: Boolean(learning.englishAnswers),
        chineseExplanations: Boolean(learning.chineseExplanations), customInstruction: String(learning.customInstruction || "") } };
  }

  function createView({ document: doc = document, themes, logos, version, getUser, getContext, getAppearance, flushAppearance,
    learning, saveProfile, loadMembership, redeemMembershipInvite, loadSecurity, wechatAccount, savePassword, requestPasswordReset, loadMailboxes, changeMailbox, openPlusPlans, billingRequest, pushRequest, courseRequest, onCoursesChanged, navigate, logout }) {
    const dialog = doc.createElement("dialog");
    dialog.className = "settings-dialog";
    dialog.setAttribute("aria-labelledby", "settings-title");
    const coAdmin = getUser()?.role === "co-admin";
    let group = "";
    const navigation = sections.map((item) => {
      const label = item.group !== group ? `<div class="settings-nav-group">${item.group}</div>` : "";
      group = item.group;
      return `${label}<button type="button" data-settings-section="${item.id}" aria-controls="settings-panel-${item.id}" ${item.id === "account" ? 'aria-current="page"' : ""}><span class="settings-nav-icon" aria-hidden="true">${item.icon}</span><span>${item.name}<small>${item.id === "usage" && coAdmin ? "不限额" : item.hint}</small></span><span class="settings-nav-arrow" aria-hidden="true">›</span></button>`;
    }).join("");
    const heading = (id, subtitle) => `<header class="settings-panel-heading"><span class="settings-eyebrow">STUDYBRIDGE / SETTINGS</span><h3 id="settings-${id}-heading">${sections.find((item) => item.id === id).name}</h3>${subtitle ? `<p>${subtitle}</p>` : ""}</header>`;
    dialog.innerHTML = ui.html`<header class="settings-heading"><div><h2 id="settings-title">设置</h2></div><button type="button" class="settings-close" aria-label="关闭设置">×</button></header>
      <div class="settings-layout"><aside class="settings-sidebar"><div class="settings-account-summary"><span class="settings-account-avatar" aria-hidden="true"></span><div><strong class="settings-account-name"></strong><small class="settings-account-email"></small></div></div><nav class="settings-nav" aria-label="设置分类">${navigation}</nav><footer class="settings-footer"><span>StudyBridge <small>v${esc(version)}</small></span><button type="button" class="settings-logout">退出登录</button></footer><p class="settings-caption settings-logout-status" role="status" aria-live="polite"></p></aside>
      <div class="settings-content"><button type="button" class="settings-back">‹ 返回设置</button>
        <section id="settings-panel-account" class="settings-panel" aria-labelledby="settings-account-heading">${heading("account", ui.text("管理你的个人信息，让学习与交流更贴近你。"))}
          <form class="settings-profile-form"><div class="settings-block"><h4>基本资料</h4><div class="settings-fields"><label>显示姓名<input name="name" required maxlength="80" autocomplete="name"></label><label>SB ID<input name="sbId" placeholder="例如 adam2026" required maxlength="8" pattern="[A-Za-z0-9]{1,8}" title="1–8 位数字或字母，区分大小写"></label><label>学校<input name="school" maxlength="160" autocomplete="organization"></label><label>专业<input name="major" maxlength="160"></label></div><p class="settings-caption">学校、专业和 SB ID 会用于个人资料与同学功能。</p><div class="settings-form-actions"><span class="settings-profile-status" role="status"></span><button type="submit" class="settings-primary">保存资料</button></div></div></form>
          <div class="settings-block settings-course-archive"></div>
          <div class="settings-block"><h4>账号类型</h4><div class="settings-row"><div><strong class="settings-membership-name"></strong><small>${ui.text(coAdmin ? "不限每周 AI 额度" : "AI 额度每 7 天恢复，Plus 享有 4 倍额度。")}</small></div></div>
            <form class="settings-invite-form"><fieldset class="settings-invite-fields" disabled><label>补填邀请码<input name="inviteCode" autocomplete="off" maxlength="128" required placeholder="输入有效邀请码，升级为 Plus"></label><p class="settings-caption">注册时没填邀请码，也可以在这里兑换。账号资料、课程和登录方式会保留。</p><div class="settings-form-actions"><span class="settings-invite-status" role="status" aria-live="polite"></span><button type="submit" class="settings-primary">兑换邀请码</button></div></fieldset></form><p class="settings-membership-status settings-caption" role="status" aria-live="polite"></p><button type="button" class="settings-membership-retry" hidden>重新读取账号类型</button>
          </div>
          <div class="settings-block"><h4>登录与资料</h4><div class="settings-row"><div><strong>登录邮箱</strong><small class="settings-login-email"></small></div><span class="settings-static-value">当前账号</span></div><div class="settings-row"><div><strong>头像与封面</strong><small>在个人资料页上传或替换图片。</small></div><button type="button" data-settings-route="profile">管理图片 ↗</button></div><div class="settings-row"><div><strong>网站密码</strong><small>在「账号安全」中设置或修改密码。</small></div><button type="button" data-settings-open="security">管理登录方式 ›</button></div></div>
        </section>
        <section id="settings-panel-usage" class="settings-panel" aria-labelledby="settings-usage-heading" hidden>${heading("usage", coAdmin ? "" : ui.text("额度每 7 天恢复，未用完的额度不结转。"))}<div data-ai-usage></div></section>
        <section id="settings-panel-billing" class="settings-panel" aria-labelledby="settings-billing-heading" hidden>${heading("billing")}
          <div class="settings-row billing-membership"><div><small>当前方案</small><strong data-billing-tier></strong></div><button type="button" class="settings-primary" data-open-plus-plans>查看会员套餐</button></div>
          <details class="billing-details"><summary>付款与订单</summary><div class="settings-billing"></div></details>
        </section>
        <section id="settings-panel-security" class="settings-panel" aria-labelledby="settings-security-heading" hidden>${heading("security", ui.text("管理账号的登录方式和密码。"))}
          <div class="settings-block"><h4>登录方式</h4><div class="settings-row"><div><strong>登录邮箱</strong><small class="settings-security-email"></small></div><span class="settings-static-value">同一个账号</span></div><div class="settings-row"><div><strong>Google 登录</strong><small class="settings-google-status">正在读取…</small></div></div><div class="settings-row"><div><strong>网站密码</strong><small class="settings-password-state">正在读取…</small></div></div></div>
          <div class="settings-block settings-wechat-block" hidden>
            <div class="settings-row"><div><strong>微信登录</strong><small class="settings-wechat-state"></small></div><button type="button" class="settings-link-wechat">绑定微信</button></div>
            <form class="settings-link-email" hidden><p class="settings-caption">建议绑定邮箱，方便在微信不可用时登录或找回账号。</p>
              <fieldset class="settings-fields"><label>登录邮箱<input type="email" name="email" autocomplete="email" maxlength="254" required></label><button type="button" class="settings-link-code">发送邮箱验证码</button>
              <label>邮箱验证码<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
              <label>设置网站密码<input type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
              <button type="submit">验证并绑定邮箱</button></fieldset></form>
            <p class="settings-wechat-feedback settings-caption" role="status" aria-live="polite"></p>
          </div>
          <div class="settings-block"><h4 class="settings-password-title">网站密码</h4><p class="settings-security-status settings-caption" role="status" aria-live="polite"></p><button type="button" class="settings-security-retry" hidden>重新读取</button><a class="settings-google-reauth" href="/api/auth/google/start" hidden>重新用 Google 验证</a>
            <form class="settings-password-form"><input name="username" type="email" autocomplete="username" readonly hidden><fieldset class="settings-password-fields" disabled><label class="settings-current-password" hidden>当前密码<input name="currentPassword" type="password" autocomplete="current-password"></label><label>新密码<input name="password" type="password" autocomplete="new-password" minlength="8" required aria-describedby="settings-password-help"></label><label>确认新密码<input name="passwordConfirm" type="password" autocomplete="new-password" minlength="8" required></label><p id="settings-password-help" class="settings-caption">使用 8–128 个字符。这是 StudyBridge 的网站密码，与 Google 密码分开管理。</p><p class="settings-caption">保存后当前设备保持登录，其他设备需重新登录。账号资料、课程和 Google 登录保持不变。</p><div class="settings-form-actions"><span class="settings-password-save-status" role="status" aria-live="polite"></span><button type="submit" class="settings-primary">设置密码</button></div></fieldset></form>
          </div><div class="settings-block"><h4>忘记网站密码？</h4><p class="settings-caption">已有密码但忘记时，可以提交重置申请，联系创作者获取临时密码。</p><button type="button" class="settings-password-reset">申请重置</button><p class="settings-password-status settings-caption" role="status"></p></div>
        </section>
        <section id="settings-panel-mailbox" class="settings-panel" aria-labelledby="settings-mailbox-heading" hidden>${heading("mailbox", ui.text("绑定邮箱后，可单独开启自动 AI 分析。"))}
          <div class="settings-block"><h4>连接邮箱</h4><p class="settings-caption">每种服务可绑定一个邮箱。使用 Google 登录不会自动获得读取邮件的权限。</p><div class="settings-mailbox-list"></div><p class="settings-mailbox-status settings-caption" role="status" aria-live="polite"></p><button type="button" class="settings-mailbox-retry">刷新邮箱状态</button></div>
          <div class="settings-block"><h4>授权与数据用途</h4><p class="settings-caption">绑定只建立连接，不会自动分析邮件。开启自动 AI 分析后，StudyBridge 才会定期读取收件箱，将邮件主题、发件人、时间和正文交给 AI 识别学习通知、作业和活动，包括最终判定为无关的邮件。首次检查最近 7 天，不读取附件；结果需你确认后才加入日程。</p><label class="settings-mailbox-consent"><input type="checkbox"><span>我同意连接邮箱并授予收件箱读取权限。自动 AI 分析由我另行开启。</span></label><p class="settings-caption"><a href="/privacy.html" target="_blank" rel="noopener">阅读隐私政策与邮件数据用途</a>。只申请读取权限。添加日程前需要你确认。解绑会停止后续访问并清除邮箱连接和提取记录，已确认的日程保留；你也可在 Google 或 Microsoft 账号中撤销应用授权。</p></div>
          <div class="settings-block"><h4>查看识别结果</h4><div class="settings-row"><div><strong>邮箱助手</strong><small>查看学习邮件、补全时间，并确认添加到日程。</small></div><button type="button" data-settings-route="email">打开邮箱助手 ↗</button></div></div>
        </section>
        <section id="settings-panel-learning" class="settings-panel" aria-labelledby="settings-learning-heading" hidden>${heading("learning", ui.text("告诉学习搭子，你希望怎样理解和回答问题。"))}
          <div class="settings-block"><h4>回答与讲解</h4><p class="settings-caption">仅用于课程学习、作业、考试和学术写作。日常问题按提问语言自然回答，必要的英文缩写照常保留。</p><label class="settings-toggle-row"><span><strong>保留 English terms</strong><small>中文讲解中保留有用的英文术语。</small></span><input type="checkbox" data-settings-pref="englishTerms" role="switch"></label><label class="settings-toggle-row"><span><strong>英文作答 / 英文草稿</strong><small>最终答案或草稿使用英文。</small></span><input type="checkbox" data-settings-pref="englishAnswers" role="switch"></label><label class="settings-toggle-row"><span><strong>中文拆解 reasoning</strong><small>用中文讲解概念、步骤与解题理由。</small></span><input type="checkbox" data-settings-pref="chineseExplanations" role="switch"></label></div>
          <div class="settings-block"><h4>自定义学习要求</h4><label class="settings-instruction-label">补充你的偏好<textarea data-settings-instruction maxlength="500" placeholder="例如：先给提示，再一步步讲；解释时多举生活中的例子。"></textarea></label><p class="settings-caption">本次提问中的明确要求优先，其次是自定义要求，再参考上面的开关。</p></div><div class="settings-save-row"><span class="settings-learning-status" role="status" aria-live="polite"></span><button type="button" class="settings-learning-retry" hidden>重试保存</button></div>
        </section>
        <section id="settings-panel-appearance" class="settings-panel" aria-labelledby="settings-appearance-heading" hidden>${heading("appearance", ui.text("选择喜欢的 Logo 与界面色调，定制自己的学习空间。"))}
          <fieldset class="settings-logos"><legend>品牌 Logo</legend><p>书页成桥，连接学习的每一步。Logo 可独立于界面色调选择。</p><div class="settings-logo-grid">${logos.map((logo) => `<label class="settings-logo-option"><input type="radio" name="sb-logo" value="${logo.id}"><span class="settings-logo-preview" aria-hidden="true"><img src="${logo.image}" width="128" height="72" alt=""><span>StudyBridge</span></span><span class="settings-logo-name">${logo.name}<small>${logo.detail}</small></span></label>`).join("")}</div></fieldset>
          <div class="settings-block settings-display-mode"><label class="settings-toggle-row"><span><strong>黑夜模式</strong><small>暮色深灰：炭灰底色与香槟色点缀。关闭后恢复你选择的白天色调。</small></span><input type="checkbox" name="sb-dark-mode" role="switch"></label></div>
          <div class="settings-block"><label class="settings-toggle-row"><span><strong>显示 AI 回复来源</strong><small>在学习区的回复中显示引用标注和来源链接。</small></span><input type="checkbox" name="sb-reply-sources" role="switch"></label></div>
          <fieldset class="settings-themes"><legend>界面色调</legend><p>保留默认蓝绿，也可选择柔和色调，或与首页一致的黑白灰简约。</p><div class="settings-theme-grid">${themes.map((theme) => `<label class="settings-theme-option"><input type="radio" name="sb-theme" value="${theme.id}"><span class="settings-theme-sample" style="--sample-accent:${theme.accent};--sample-tint:${theme.tint}"><i></i><i></i><i></i></span><span class="settings-theme-name">${theme.name}<small>${theme.detail}</small></span></label>`).join("")}</div></fieldset><div class="settings-save-row"><span class="settings-save-status" role="status" aria-live="polite"></span><button type="button" class="settings-retry" hidden>重试</button></div><p class="settings-caption">界面色调不会改变文档、幻灯片或表格中已经设置的内容颜色。</p>
        </section>
        <section id="settings-panel-reminders" class="settings-panel" aria-labelledby="settings-reminders-heading" hidden>${heading("reminders", ui.text("管理日程提醒和同学消息通知。"))}
          <div class="settings-block"><h4>提醒方式</h4><div class="settings-row"><div><strong>站内截止日期提醒</strong><small>在「学习」页面顶部与日程中查看。</small></div><span class="settings-static-value">已提供</span></div><div class="settings-push"><div class="settings-row"><div><strong>系统推送</strong><small>仅对此设备生效。锁屏通知不显示日程或聊天内容。</small></div></div><label class="push-choice"><input type="checkbox" data-push-schedule checked><span>日程提醒</span></label><label class="push-choice"><input type="checkbox" data-push-messages><span>同学新消息</span></label><p class="settings-caption">新消息通常在半分钟内提醒；已读消息不再推送。</p><label>提醒时间<select data-push-lead aria-label="提醒时间"><option value="0">到时间提醒</option><option value="5">提前 5 分钟</option><option value="15" selected>提前 15 分钟</option><option value="30">提前 30 分钟</option><option value="60">提前 1 小时</option><option value="1440">提前 1 天</option></select></label><div class="settings-actions"><button type="button" data-push-enable disabled>开启系统推送</button><button type="button" data-push-test disabled>发送测试通知</button><button type="button" data-push-disable disabled>关闭此设备推送</button><button type="button" data-push-refresh>刷新状态</button></div><p class="settings-caption" data-push-status role="status" aria-live="polite"></p></div></div><div class="settings-block"><h4>课程空间</h4><div class="settings-row"><div><strong>我的课程与资料</strong><small class="settings-course-count"></small></div><button type="button" data-settings-route="study">打开学习 ↗</button></div><div class="settings-row"><div><strong>作业、考试与课程提醒</strong><small>手动添加，或从课程资料中提取时间安排。</small></div><button type="button" data-settings-route="schedule">打开日程 ↗</button></div></div>
        </section>
        <section id="settings-panel-data" class="settings-panel" aria-labelledby="settings-data-heading" hidden>${heading("data", ui.text("了解个人信息的用途，保留一份自己的偏好副本。"))}
          <div class="settings-block"><h4>资料与账号</h4><div class="settings-row"><div><strong>公开资料</strong><small>检查展示给同学的头像、学校、专业和 SB ID。</small></div><button type="button" data-settings-route="profile">查看资料 ↗</button></div><div class="settings-row"><div><strong>学习偏好与外观</strong><small>保存在当前账号中，重新登录后继续使用。</small></div><span class="settings-static-value">按账号保存</span></div></div><div class="settings-block"><h4>偏好副本</h4><p class="settings-caption">下载当前 Logo、色调、回答语言与自定义学习要求。不包含课程资料、聊天记录或登录凭据。</p><button type="button" class="settings-export">导出当前偏好</button><p class="settings-export-status settings-caption" role="status"></p></div>
        </section>
        <section id="settings-panel-about" class="settings-panel" aria-labelledby="settings-about-heading" hidden>${heading("about", ui.text("一些常用说明，帮助你更顺手地使用 StudyBridge。"))}<div class="settings-block"><h4>制作功能范围</h4><p>StudyBridge 不支持任何形式的视频制作。</p></div>
          <div class="settings-block"><h4>使用帮助</h4><details class="settings-help"><summary>怎样开始一门课程？</summary><p>进入「学习」，在「对话与课程」中新增课程，然后上传或粘贴课程资料，再选择学习模式并提问。</p></details><details class="settings-help"><summary>怎样让 AI 按我的方式讲解？</summary><p>在「学习与 AI」中选择答案与讲解语言，补充学习要求。你也可以在每次提问时提出更具体的要求。</p></details><details class="settings-help"><summary>换色调会影响课程和文件吗？</summary><p>切换只调整界面颜色，课程、聊天记录和文件内容会保留。已经设置的文档文字色、幻灯片背景和单元格样式也会保留。</p></details><details class="settings-help"><summary>怎样管理截止日期？</summary><p>打开日程，手动添加作业、考试或课程提醒，也可以上传课程安排进行提取，确认后再保存。</p></details></div><div class="settings-block"><h4>关于 StudyBridge</h4><div class="settings-row"><div><strong>StudyBridge Cloud</strong><small>你的课程、学习与创作空间。</small></div><span class="settings-static-value">v${esc(version)}</span></div></div>
        </section>
      </div></div>`;
    dialog.querySelector("#settings-panel-appearance .settings-panel-heading").insertAdjacentHTML("afterend", `<div class="settings-block settings-interface-language">${ui.selector()}<p class="settings-caption">${ui.text("首次使用跟随浏览器语言，选择后保存在当前浏览器。")}</p></div>`);
    const unbindLanguage = ui.bindStatic(dialog);
    let profileDirty = false, disposed = false, learningTimer = 0;
    let security = null, securityGeneration = 0, passwordPending = false;
    let membership = null, membershipGeneration = 0, invitePending = false;
    const currentUserId = String(getUser().id);
    const active = () => !disposed && String(getUser()?.id || "") === currentUserId;
    const archivePanel = courseRequest && globalThis.StudyBridgeCourseArchive?.mount({
      root: dialog.querySelector(".settings-course-archive"), request: courseRequest, getUser, onRestore: onCoursesChanged
    });
    dialog.querySelector("[data-open-plus-plans]").addEventListener("click", () => openPlusPlans?.());
    const billingPanel = globalThis.StudyBridgeBilling?.mount({ container: dialog.querySelector(".settings-billing"), request: billingRequest, getUser });
    const billingDetails = dialog.querySelector(".billing-details");
    function closeBilling() {
      billingDetails.open = false;
      billingPanel?.suspend();
    }
    billingDetails.addEventListener("toggle", () => {
      if (billingDetails.open && dialog.open && !billingDetails.closest("section").hidden) void billingPanel?.activate();
      else billingPanel?.suspend();
    });
    dialog.addEventListener("close", closeBilling);
    dialog.addEventListener("cancel", closeBilling);
    dialog.querySelector(".settings-close").addEventListener("click", closeBilling);
    let mailboxData = null, mailboxGeneration = 0, mailboxPending = false;
    function renderMailboxes() {
      if (!active()) return;
      dialog.querySelector(".settings-mailbox-list").innerHTML = (mailboxData?.connections || []).map((row) => `<div class="settings-row"><div><strong>${row.provider === "gmail" ? "Gmail" : "Outlook / Microsoft 365"}</strong><small>${esc(row.connected ? row.email : row.configured ? ui.text("尚未绑定") : ui.text("授权接入尚未开放，请联系管理员完成配置。"))}</small>${row.connected ? ui.html`<small>识别时区：${esc(row.timeZone)}</small><small>${row.analysisEnabled ? ui.text("自动 AI 分析已开启") : ui.text("自动 AI 分析已关闭")}</small>` : ""}</div><button type="button" data-mailbox-connect="${row.provider}" ${!row.configured || mailboxPending ? "disabled" : ""}>${row.connected ? ui.text("重新绑定") : ui.text("绑定邮箱")}</button>${row.connected ? ui.html`<button type="button" data-mailbox-analysis="${row.provider}" aria-pressed="${row.analysisEnabled === true}" ${mailboxPending || row.reconnectRequired && !row.analysisEnabled ? "disabled" : ""}>${row.analysisEnabled ? ui.text("关闭自动 AI 分析") : ui.text("开启自动 AI 分析")}</button><button type="button" data-mailbox-unlink="${row.provider}" ${mailboxPending ? "disabled" : ""}>解除绑定</button>` : ""}${row.error && (row.analysisEnabled || row.reconnectRequired) ? `<p class="settings-caption settings-mailbox-note">${esc(row.error)}</p>` : ""}</div>`).join("");
    }
    async function readMailboxes() {
      const request = ++mailboxGeneration;
      setStatus(".settings-mailbox-status", ui.text("正在读取邮箱状态…"));
      try {
        const value = await loadMailboxes();
        if (!active() || request !== mailboxGeneration) return;
        mailboxData = value; renderMailboxes(); setStatus(".settings-mailbox-status", ui.text("绑定不会自动分析邮件，可在上方单独开启。"));
      } catch (error) { if (active() && request === mailboxGeneration) setStatus(".settings-mailbox-status", error.message || ui.text("读取失败，请重试。"), true); }
    }
    const form = dialog.querySelector(".settings-profile-form");
    const setStatus = (selector, text, error = false) => { if (!active()) return; const el = dialog.querySelector(selector); el.textContent = text; el.classList.toggle("is-error", error); };
    function refreshUser() {
      const user = getUser(), p = user.profile || {};
      dialog.querySelector(".settings-account-name").textContent = user.name;
      dialog.querySelector(".settings-account-email").textContent = user.email || ui.text("尚未绑定登录邮箱");
      dialog.querySelector(".settings-account-avatar").textContent = String(user.name || "S").slice(0, 1);
      dialog.querySelector(".settings-login-email").textContent = user.email || ui.text("尚未绑定登录邮箱");
      dialog.querySelector(".settings-membership-name").textContent = ui.membershipLabel(user.membershipTier);
      dialog.querySelector("[data-billing-tier]").textContent = ui.membershipLabel(user.membershipTier);
      if (!profileDirty) for (const key of ["name", "school", "major", "sbId"]) form.elements[key].value = key === "name" ? user.name : p[key] || "";
      dialog.querySelector(".settings-course-count").textContent = ui.message`当前账号有 ${getContext().courseCount} 门课程；在「学习」中管理资料和对话。`;
    }
    const inviteForm = dialog.querySelector(".settings-invite-form");
    function renderMembership() {
      if (!active()) return;
      const tier = membership?.tier || getUser().membershipTier;
      dialog.querySelector(".settings-membership-name").textContent = ui.membershipLabel(tier);
      dialog.querySelector("[data-billing-tier]").textContent = ui.membershipLabel(tier);
      inviteForm.hidden = tier !== "standard";
      inviteForm.querySelector("fieldset").disabled = invitePending || !membership;
      inviteForm.querySelector('button[type="submit"]').textContent = invitePending ? ui.text("正在兑换…") : ui.text("兑换邀请码");
    }
    async function readMembership() {
      const generation = ++membershipGeneration;
      membership = null; renderMembership();
      dialog.querySelector(".settings-membership-retry").hidden = true;
      setStatus(".settings-membership-status", ui.text("正在读取账号类型…"));
      try {
        const result = await loadMembership();
        if (!active() || generation !== membershipGeneration) return;
        membership = result; renderMembership();
        setStatus(".settings-membership-status", result.tier === "plus" ? ui.text("你已是 Plus 用户，无需重复兑换邀请码。") : "");
      } catch (error) {
        if (!active() || generation !== membershipGeneration) return;
        setStatus(".settings-membership-status", error.message || ui.text("读取失败，请重试。"), true);
        dialog.querySelector(".settings-membership-retry").hidden = false;
      }
    }
    dialog.querySelector(".settings-membership-retry").addEventListener("click", readMembership);
    inviteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!active() || invitePending || membership?.tier !== "standard") return;
      invitePending = true; renderMembership(); setStatus(".settings-invite-status", ui.text("正在兑换…"));
      try {
        const result = await redeemMembershipInvite(inviteForm.elements.inviteCode.value.trim(), membership.csrfToken);
        if (!active()) return;
        membership.tier = result.user.membershipTier; inviteForm.reset(); refreshUser(); renderMembership();
        setStatus(".settings-invite-status", "");
        setStatus(".settings-membership-status", result.redeemed ? ui.text("已升级为 Plus 用户。账号和学习资料保持不变。") : membership.tier === "plus" ? ui.text("你已是 Plus 用户，无需重复兑换邀请码。") : "");
      } catch (error) {
        if (!active()) return;
        setStatus(".settings-invite-status", error.message || ui.text("兑换失败，请重试。"), true);
        if ([401, 403, 409].includes(error.status)) await readMembership();
      } finally { invitePending = false; renderMembership(); }
    });
    dialog.addEventListener("close", () => inviteForm.reset());
    const passwordForm = dialog.querySelector(".settings-password-form");
    const passwordFields = dialog.querySelector(".settings-password-fields");
    const wechatBlock = dialog.querySelector(".settings-wechat-block");
    const wechatButton = dialog.querySelector(".settings-link-wechat");
    const emailForm = dialog.querySelector(".settings-link-email");
    let wechatPending = false;
    async function accountAction(path, values) {
      if (!active() || !security || wechatPending || !dialog.open) return;
      const generation = securityGeneration;
      wechatPending = true;
      renderSecurity();
      try {
        const result = await wechatAccount(path, { ...values, userId: currentUserId }, security.csrfToken);
        if (!active() || !dialog.open || generation !== securityGeneration) return;
        if (result.location) doc.defaultView.location.assign(result.location);
        else if (result.email) {
          emailForm.reset(); refreshUser(); await readSecurity();
          setStatus(".settings-wechat-feedback", ui.text("邮箱已绑定，可使用邮箱和密码登录。"));
        } else setStatus(".settings-wechat-feedback", ui.text("验证码已发送，请查看邮箱。"));
      } catch (error) {
        if (!active() || !dialog.open || generation !== securityGeneration) return;
        setStatus(".settings-wechat-feedback", ui.text(error.message), true);
        if (error.status === 403) await readSecurity();
      } finally { wechatPending = false; if (active()) renderSecurity(); }
    }
    wechatButton.addEventListener("click", () => accountAction("/api/auth/wechat/start", { mode: security?.wechatLinked ? "reauth" : "bind" }));
    dialog.querySelector(".settings-link-code").addEventListener("click", () => {
      if (emailForm.elements.email.reportValidity()) void accountAction("/api/me/wechat/email-code", { email: emailForm.elements.email.value });
    });
    emailForm.addEventListener("submit", event => {
      event.preventDefault();
      void accountAction("/api/me/wechat/email", Object.fromEntries(new FormData(emailForm)));
    });
    dialog.addEventListener("close", () => emailForm.reset());
    function clearPasswords() { for (const key of ["currentPassword", "password", "passwordConfirm"]) passwordForm.elements[key].value = ""; }
    function renderSecurity() {
      if (!active()) return;
      const needsEmail = Boolean(security?.wechatLinked && !getUser().email);
      wechatBlock.hidden = !security?.wechatEnabled && !security?.wechatLinked;
      wechatButton.hidden = !security?.wechatEnabled || (security.wechatLinked && (!needsEmail || security.recentWechat));
      wechatButton.disabled = wechatPending;
      wechatButton.textContent = ui.text(security?.wechatLinked ? "重新验证微信" : "绑定微信");
      dialog.querySelector(".settings-wechat-state").textContent = ui.text(security?.wechatLinked ? "微信已绑定。" : "绑定后可使用微信登录当前账号。");
      emailForm.hidden = !needsEmail;
      emailForm.querySelector("fieldset").disabled = wechatPending || !security?.recentWechat;
      dialog.querySelector(".settings-password-title").closest(".settings-block").hidden = needsEmail;
      dialog.querySelector(".settings-password-reset").closest(".settings-block").hidden = needsEmail;
      passwordForm.elements.username.value = getUser().email;
      dialog.querySelector(".settings-security-email").textContent = getUser().email || ui.text("尚未绑定登录邮箱");
      dialog.querySelector(".settings-google-status").textContent = security ? security.googleLinked ? ui.text("已绑定，可继续使用 Google 登录。") : !getUser().email ? ui.text("尚未绑定") : ui.text("尚未绑定；可以使用与注册邮箱相同的 Google 账号登录。") : ui.text("正在读取…");
      dialog.querySelector(".settings-password-state").textContent = security ? security.hasPassword ? ui.text("已设置，可使用邮箱和网站密码登录。") : needsEmail ? ui.text("可在绑定邮箱时设置密码。") : ui.text("尚未设置，目前使用 Google 登录。") : ui.text("正在读取…");
      dialog.querySelector(".settings-password-title").textContent = security?.hasPassword ? ui.text("修改网站密码") : ui.text("设置网站密码");
      dialog.querySelector(".settings-current-password").hidden = !security?.hasPassword;
      passwordForm.elements.currentPassword.required = Boolean(security?.hasPassword);
      passwordForm.querySelector('button[type="submit"]').textContent = passwordPending ? ui.text("正在保存…") : security?.hasPassword ? ui.text("修改密码") : ui.text("设置密码");
      passwordFields.disabled = passwordPending || !security || security.needsGoogleReauth;
      dialog.querySelector(".settings-google-reauth").hidden = needsEmail || !security?.needsGoogleReauth;
    }
    async function readSecurity() {
      const generation = ++securityGeneration;
      security = null; renderSecurity();
      dialog.querySelector(".settings-security-retry").hidden = true;
      setStatus(".settings-security-status", ui.text("正在读取账号安全…"));
      try {
        const value = await loadSecurity();
        if (!active() || generation !== securityGeneration) return;
        security = value; renderSecurity();
        setStatus(".settings-security-status", value.needsGoogleReauth ? ui.text("为确认是你本人，请先重新使用 Google 登录，再回来设置网站密码。") : "");
      } catch (error) {
        if (!active() || generation !== securityGeneration) return;
        setStatus(".settings-security-status", error.message || ui.text("读取失败，请重试。"), true);
        dialog.querySelector(".settings-security-retry").hidden = false;
      }
    }
    dialog.querySelector(".settings-security-retry").addEventListener("click", readSecurity);
    passwordForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (passwordPending || !active() || !security || security.needsGoogleReauth) return;
      // maxlength silently clips pasted passwords before the user can confirm them.
      if (passwordForm.elements.password.value.length > 128) {
        setStatus(".settings-password-save-status", ui.text("新密码需要 8–128 个字符。"), true); return;
      }
      if (passwordForm.elements.password.value !== passwordForm.elements.passwordConfirm.value) {
        setStatus(".settings-password-save-status", ui.text("两次输入的新密码不一致。"), true); return;
      }
      const changing = security.hasPassword;
      const values = { userId: currentUserId, currentPassword: passwordForm.elements.currentPassword.value,
        password: passwordForm.elements.password.value, passwordConfirm: passwordForm.elements.passwordConfirm.value };
      passwordPending = true; renderSecurity(); setStatus(".settings-password-save-status", ui.text("正在保存…"));
      try {
        const result = await savePassword(values, security.csrfToken);
        if (!active()) return;
        security = { ...security, ...result }; clearPasswords();
        setStatus(".settings-password-save-status", changing ? ui.text("密码已修改。请在下次邮箱登录时使用新密码。") : ui.text("密码已设置，现在可以使用邮箱和网站密码登录同一个账号。"));
      } catch (error) {
        if (!active()) return;
        clearPasswords(); setStatus(".settings-password-save-status", error.message || ui.text("保存失败，请重试。"), true);
        // A session/Google verification may have expired while this panel was open.
        if ([401, 403, 409].includes(error.status)) await readSecurity();
      } finally {
        values.currentPassword = values.password = values.passwordConfirm = "";
        passwordPending = false; renderSecurity();
      }
    });
    dialog.addEventListener("close", clearPasswords);
    function refreshLearning() {
      if (!active()) return;
      const value = learning.snapshot();
      dialog.querySelectorAll("[data-settings-pref]").forEach((input) => { input.checked = Boolean(value.draft[input.dataset.settingsPref]); });
      const instruction = dialog.querySelector("[data-settings-instruction]");
      if (instruction.value !== value.draft.customInstruction) instruction.value = value.draft.customInstruction;
      setStatus(".settings-learning-status", { saved: ui.text("学习偏好已保存到账号。"), saving: ui.text("正在保存学习偏好…"), unsaved: ui.text("正在等待保存…"), error: ui.text("保存失败，请重试。") }[value.status], value.status === "error");
      dialog.querySelector(".settings-learning-retry").hidden = value.status !== "error";
    }
    const saveLearning = async () => { clearTimeout(learningTimer); try { await learning.flush(); } catch { /* Shared saver exposes failure and retry state. */ } refreshLearning(); };
    dialog.querySelector(".settings-logout").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (button.disabled) return;
      button.disabled = true;
      setStatus(".settings-logout-status", ui.text("正在退出登录…"));
      try {
        // Drain queued auto-saves before ending the session, including the debounce window.
        await Promise.allSettled([saveLearning(), flushAppearance()]);
        if (!active() || await logout()) return;
      } catch { /* Restore the sign-out control below. */ }
      if (active()) {
        button.disabled = false;
        setStatus(".settings-logout-status", ui.text("退出登录未完成，请检查网络后重试。当前页面和草稿已保留。"), true);
      }
    });
    function editLearning() {
      const draft = { ...learning.snapshot().draft };
      dialog.querySelectorAll("[data-settings-pref]").forEach((input) => { draft[input.dataset.settingsPref] = input.checked; });
      draft.customInstruction = dialog.querySelector("[data-settings-instruction]").value;
      learning.setDraft(draft); refreshLearning(); clearTimeout(learningTimer); learningTimer = setTimeout(saveLearning, 500);
    }
    dialog.addEventListener("change", (event) => { if (event.target.matches("[data-settings-pref]")) editLearning(); });
    dialog.querySelector("[data-settings-instruction]").addEventListener("input", editLearning);
    dialog.querySelector(".settings-learning-retry").addEventListener("click", saveLearning);
    form.addEventListener("input", () => { profileDirty = true; setStatus(".settings-profile-status", ui.text("有未保存的修改")); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault(); const button = form.querySelector('button[type="submit"]'); button.disabled = true;
      setStatus(".settings-profile-status", ui.text("正在保存…"));
      try {
        await saveProfile(Object.fromEntries(new doc.defaultView.FormData(form)));
        if (!active()) return;
        profileDirty = false; refreshUser(); setStatus(".settings-profile-status", ui.text("资料已保存"));
      } catch (error) { setStatus(".settings-profile-status", error.message || ui.text("保存失败，请重试。"), true); }
      finally { if (active()) button.disabled = false; }
    });
    dialog.querySelector(".settings-password-reset").addEventListener("click", async (event) => {
      const button = event.currentTarget; button.disabled = true;
      setStatus(".settings-password-status", ui.text("正在提交申请…"));
      try { await requestPasswordReset(); setStatus(".settings-password-status", ui.text("申请已提交，请联系创作者获取临时密码。")); }
      catch (error) { setStatus(".settings-password-status", error.message || ui.text("申请失败，请重试。"), true); }
      finally { if (active()) button.disabled = false; }
    });
    const pushPanel = pushRequest && globalThis.StudyBridgePush?.createPanel({ root: dialog.querySelector(".settings-push"), api: pushRequest, getUser, win: doc.defaultView, ui });
    dialog.querySelector("[data-push-refresh]").addEventListener("click", () => void pushPanel?.activate());
    dialog.querySelectorAll("[data-settings-section]").forEach((button) => button.addEventListener("click", () => {
      closeBilling();
      clearPasswords(); setStatus(".settings-password-save-status", "");
      dialog.querySelectorAll("[data-settings-section]").forEach((item) => { if (item === button) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current"); });
      dialog.querySelectorAll(".settings-panel").forEach((panel) => { panel.hidden = panel.id !== button.getAttribute("aria-controls"); });
      dialog.dataset.detail = "true"; dialog.querySelector(".settings-content").scrollTop = 0;
      refreshUser(); refreshLearning();
      if (button.dataset.settingsSection === "security" && !passwordPending) void readSecurity();
      if (button.dataset.settingsSection === "account") { if (!invitePending) void readMembership(); void archivePanel?.activate(); }
      if (button.dataset.settingsSection === "mailbox" && !mailboxPending) void readMailboxes();
      if (button.dataset.settingsSection === "reminders") void pushPanel?.activate();
    }));
    dialog.querySelectorAll("[data-settings-open]").forEach((button) => button.addEventListener("click", () => dialog.querySelector(`[data-settings-section="${button.dataset.settingsOpen}"]`).click()));
    dialog.querySelector(".settings-back").addEventListener("click", () => { closeBilling(); clearPasswords(); delete dialog.dataset.detail; dialog.querySelector('[aria-current="page"]').focus(); });
    dialog.querySelector(".settings-mailbox-retry").addEventListener("click", () => { if (!mailboxPending) void readMailboxes(); });
    dialog.querySelector(".settings-mailbox-list").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-mailbox-connect], [data-mailbox-unlink], [data-mailbox-analysis]");
      if (!button || mailboxPending || !mailboxData || !active()) return;
      const unlink = Boolean(button.dataset.mailboxUnlink), analysis = Boolean(button.dataset.mailboxAnalysis), provider = button.dataset.mailboxAnalysis || button.dataset.mailboxUnlink || button.dataset.mailboxConnect;
      const enabled = !mailboxData.connections.find(row => row.provider === provider)?.analysisEnabled;
      const consent = dialog.querySelector(".settings-mailbox-consent input").checked;
      if (!unlink && !analysis && !consent) { setStatus(".settings-mailbox-status", ui.text("请先勾选下方的邮箱连接授权说明。"), true); dialog.querySelector(".settings-mailbox-consent input").focus(); return; }
      if (unlink && !doc.defaultView.confirm(ui.text("解除绑定并清除该邮箱的提取记录？已确认的日程会保留。"))) return;
      mailboxPending = true; renderMailboxes(); setStatus(".settings-mailbox-status", analysis ? ui.text("正在保存…") : unlink ? ui.text("正在解除绑定…") : ui.text("正在前往邮箱授权…"));
      try {
        const result = await changeMailbox(provider, analysis ? "analysis" : unlink ? "disconnect" : "start", { enabled, csrfToken: mailboxData.csrfToken, userId: currentUserId, consent,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" });
        if (!active()) return;
        if (analysis) { await readMailboxes(); setStatus(".settings-mailbox-status", enabled ? ui.text("自动 AI 分析已开启") : ui.text("自动 AI 分析已关闭")); }
        else if (unlink) { await readMailboxes(); setStatus(".settings-mailbox-status", ui.text("已解除绑定，提取记录已清除。已确认的日程保留。")); }
        else { doc.defaultView.location.assign(result.url); }
      } catch (error) { setStatus(".settings-mailbox-status", error.message || ui.text("邮箱授权失败，请重试。"), true); }
      finally { mailboxPending = false; renderMailboxes(); }
    });
    dialog.querySelectorAll("[data-settings-route]").forEach((button) => button.addEventListener("click", async () => {
      await saveLearning(); if (!active()) return;
      dialog.close(); await navigate(button.dataset.settingsRoute);
    }));
    dialog.querySelector(".settings-export").addEventListener("click", () => {
      const value = preferenceBackup({ appearance: getAppearance(), learning: learning.snapshot().draft, version });
      const url = doc.defaultView.URL.createObjectURL(new doc.defaultView.Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
      const anchor = doc.createElement("a"); anchor.href = url; anchor.download = "studybridge-preferences.json"; doc.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => doc.defaultView.URL.revokeObjectURL(url), 1000);
      setStatus(".settings-export-status", ui.text("已导出当前选择的偏好副本。"));
    });
    dialog.refreshSettings = () => { refreshUser(); refreshLearning(); void archivePanel?.activate(); if (dialog.querySelector('[data-settings-section="account"]').hasAttribute("aria-current") && !invitePending) void readMembership(); if (dialog.querySelector('[data-settings-section="security"]').hasAttribute("aria-current") && !passwordPending) void readSecurity(); if (dialog.open && billingDetails.open) void billingPanel?.activate(); };
    dialog.refreshMembership = (tier) => {
      if (!active()) return;
      if (membership) membership = { ...membership, tier };
      renderMembership();
      if (!invitePending) setStatus(".settings-membership-status", tier === "plus" ? ui.text("你已是 Plus 用户，无需重复兑换邀请码。") : tier === "standard" ? ui.text("可以补填有效邀请码，升级为 Plus 用户。") : "");
    };
    dialog.refreshLearning = refreshLearning;
    dialog.disposeSettings = () => { archivePanel?.dispose(); pushPanel?.dispose(); billingPanel?.dispose(); unbindLanguage(); disposed = true; ++securityGeneration; ++membershipGeneration; inviteForm.reset(); clearPasswords(); clearTimeout(learningTimer); };
    refreshUser(); refreshLearning();
    return dialog;
  }
  return { sections, preferenceBackup, createView };
});
