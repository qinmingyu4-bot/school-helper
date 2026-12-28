"use strict";
window.StudyBridgeTeam = function createTeam({ state, root, api, ui, esc, isAdmin, loadPage, setToast }) {
  const t = (zh, en) => ui.getLanguage() === "en" ? en : zh;
  const names = {
    overview: ["运营概览","Overview"], online: ["实时在线","Online now"], features: ["功能分析","Features"],
    members: ["会员分布","Membership"], health: ["服务状态","Service health"], feedback: ["脱敏反馈","Feedback"],
    triage: ["分类、跟进和转交","Triage and escalate"], ideas: ["产品建议","Suggestions"],
    suggest: ["提交建议","Submit ideas"], invites: ["会员赠送","Membership gifts"],
    releases: ["待发布更新","Release review"], accept: ["验收与隐藏更新","Accept and hide updates"],
    policy: ["修改权限","Permissions changed"], stage: ["更新建议进度","Idea updated"],
    study: ["学习","Study"], schedule: ["日程","Schedule"], grades: ["成绩规划","Grades"],
    mailbox: ["邮箱助手","Mailbox"], office: ["办公工具","Office"], community: ["社区","Community"],
    classmates: ["同学","Classmates"], database: ["数据读写","Data access"], push: ["日程通知","Reminders"],
    new: ["待处理","New"], planned: ["已计划","Planned"], building: ["开发中","In development"],
    testing: ["测试中","Testing"], shipped: ["已上线","Released"], deferred: ["暂缓","Deferred"],
    reproduced: ["已复现","Reproduced"], working: ["处理中","In progress"], verify: ["待验证","To verify"],
    escalated: ["转交开发者","Escalated"], other: ["未分类","Unclassified"], bug: ["功能故障","Bug"],
    usability: ["使用体验","Usability"], request: ["功能需求","Feature request"],
    normal: ["普通","Normal"], high: ["优先","High"], low: ["较低","Low"]
  };
  const name = id => names[id] ? t(...names[id]) : esc(id);
  const related = { feedback: "triage", ideas: "suggest", releases: "accept" };
  const keys = ["overview","online","features","members","health","feedback","ideas","invites","releases"];
  const date = value => new Date(value).toLocaleString(ui.locale(), { month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit" });
  const empty = text => `<p class="team-muted">${text}</p>`;
  const save = () => `<button type="submit" class="team-primary">${t("保存","Save")}</button>`;
  const select = (field, values, value, label) => `<label>${label}<select name="${field}">${values.map(k =>
    `<option value="${k}" ${value === k ? "selected" : ""}>${name(k)}</option>`).join("")}</select></label>`;
  const row = (label, value) => `<div class="team-row"><span>${label}</span><strong>${value}</strong></div>`;
  const block = (title, body) => `<section class="team-block"><h2>${title}</h2>${body}</section>`;
  let tab = "stats", days = 7, owner, pending = false;

  function stats(d) {
    const overview = d.overview;
    const cards = [];
    if (overview) cards.push([t("注册账号","Accounts"),overview.total],
      [t("今日新增","New today"),overview.daily.at(-1).count],[t("今日活跃","Active today"),overview.active]);
    if (d.online != null) cards.push([name("online"),d.online]);
    const metrics = cards.length ? `<dl class="team-metrics">${cards.map(([k,v]) =>
      `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : "";
    let trend = "";
    if (overview) {
      const max = Math.max(1, ...overview.daily.map(x => x.count));
      trend = block(t("每日新增","New registrations"), `<div class="team-bars">${overview.daily.map(x =>
        `<div title="${x.day} · ${x.count}"><span>${x.count || ""}</span><i style="height:${Math.max(1,x.count/max*76)}px"></i><small>${x.day.slice(5)}</small></div>`).join("")}</div>` +
        empty(t("注册按北京时间统计，活跃按 UTC 统计。在线指最近 2 分钟有活动。","Registrations use Beijing time, activity uses UTC. Online means active in the last two minutes.")));
    }
    const small = empty(t("少于 3 人的非空分组已隐藏。","Groups of one or two are hidden."));
    const features = d.features ? block(name("features"), empty(d.from + t(" 起 · 使用人数 / 操作次数"," onward · people / actions")) +
      (d.features.map(x => row(name(x.feature), x.users+" / "+x.actions)).join("") || empty(t("暂无可展示的功能统计","No eligible activity yet"))) + small) : "";
    const members = d.members ? block(name("members"), d.members.map(x => row(
      x.tier === "standard" ? t("普通用户","Standard") : x.tier === "plus" ? "Plus" : "Pro", x.count)).join("") +
      empty(t("不含管理账号。","Staff excluded.")) + small) : "";
    const health = d.health ? block(name("health"), Object.entries(d.health).map(([k,v]) => row(
      k === "study" ? t("学习任务","Study jobs") : name(k), v == null ? t("未启用","Disabled") : v ? t("正常","Healthy") : t("需检查","Check required"))).join("")) : "";
    return `<div class="team-toolbar"><span>${d.hosted ? t("仅测试服数据","Beta data only") : t("本站数据","This site")} · ${date(Date.now())}</span>
      ${overview || d.features ? [7,30].map(n => `<button type="button" data-team-days="${n}" aria-pressed="${days===n}">${n}${t(" 天"," days")}</button>`).join("") : ""}
      <button type="button" data-team-refresh>${t("刷新","Refresh")}</button></div>
      ${metrics}${trend}<div class="team-columns">${features}${members}${health}</div>`;
  }

  function feedback(d) {
    const ctx = window.StudyBridgeFeedbackContext;
    const writable = d.rights.includes("triage");
    return empty(t("最近 20 条反馈已隐藏原文和身份信息。内部备注对团队可见，请勿填写个人信息。","The latest 20 reports omit text and identity. Keep personal data out of team notes.")) +
      (d.issues.map(x => `<details class="team-entry"><summary><span>${esc(ui.text(ctx.pages[x.area]))} · ${esc(ui.text(ctx.operations[x.action]))}
      <small>${x.date} · ${x.code ? esc(x.code)+" · " : ""}${x.source === "user" ? t("用户反馈","User report") : t("自动报告","Automatic")} · ×${x.count} · #${x.id.slice(0,6)}</small></span>
      <b>${x.resolved ? t("已解决","Resolved") : name(x.status || "new")}</b></summary>
      ${isAdmin() && x.original ? `<a href="/app?page=admin&amp;section=feedback&amp;feedback=${encodeURIComponent(x.original)}">${t("查看原始反馈","View original report")}</a>` : ""}
      ${writable && !x.resolved ? `<form data-team-op="triage" data-id="${x.id}" data-revision="${x.revision || 0}">
        <div class="team-fields">${select("category",["other","bug","usability","request"],x.category,t("分类","Category"))}
        ${select("priority",["normal","high","low"],x.priority,t("优先级","Priority"))}
        ${select("status",["new","reproduced","working","verify","escalated"],x.status,t("进度","Status"))}</div>
        <label>${t("内部备注","Team note")}<textarea name="note" maxlength="200">${esc(x.note || "")}</textarea></label>${save()}</form>`
        : `<p>${name(x.category || "other")} · ${name(x.priority || "normal")}</p><p>${esc(x.note || "")}</p>`}
      </details>`).join("") || empty(t("暂无反馈","No reports yet")));
  }

  function ideas(d) {
    return (d.rights.includes("suggest") ? `<form data-team-op="suggest"><label>${t("新建议 · 团队可见，请勿填写个人信息","New suggestion · shared with staff, omit personal data")}
      <textarea required maxlength="360" name="text" rows="3"></textarea></label><button type="submit" class="team-primary">${name("suggest")}</button></form>` : "") +
      (d.ideas.map(x => `<article class="team-entry"><small>${date(x.at)} · ${name(x.status)}</small><p>${esc(x.text)}</p>
        ${isAdmin() ? `<form data-team-op="stage" data-id="${x.id}" data-revision="${x.revision}" class="team-fields">
          ${select("status",["new","planned","building","testing","shipped","deferred"],x.status,t("进度","Status"))}${save()}</form>` : ""}</article>`).join("") ||
        empty(t("暂时没有建议","No suggestions yet")));
  }

  function permissions(d) {
    const staff = d.staff.map(person => {
      const check = key => `<label><input type="checkbox" name="rights" value="${key}" ${person.rights.includes(key) ? "checked" : ""}>${name(key)}</label>`;
      return `<details class="team-entry"><summary><span>${esc(person.name)}<small>${esc(person.email)}</small></span>
        <b>${keys.filter(k => person.rights.includes(k)).length} / ${keys.length} ${t("模块","modules")}</b></summary>
        <form data-team-op="policy" data-id="${esc(person.id)}" data-revision="${person.revision}">
          ${keys.map(k => `<div class="team-check">${check(k)}${related[k] ? check(related[k]) : ""}</div>`).join("")}
          ${d.hosted ? empty(t("此开关控制测试服入口。赠送权限和名额请在主站设置。","This switch controls the beta link. Set gift permissions and limits on the main site.")) :
            `<label>${t("每月 Plus 名额","Monthly Plus quota")}<input name="limit" type="number" min="0" max="30" required value="${person.limit}"></label>`}
          ${save()}</form></details>`;
    }).join("");
    const who = id => esc(d.staff.find(x => x.id === id)?.name || (id === d.actorId ? t("我","Me") : id.slice(-8)));
    const log = d.audit.map(x => {
      const diff = x.change?.before ? keys.concat(Object.values(related)).filter(k =>
        x.change.before.rights.includes(k) !== x.change.after.rights.includes(k)).map(k =>
        (x.change.after.rights.includes(k) ? "+" : "−") + name(k)).join(" · ") : "";
      const quota = x.change?.before && x.change.before.limit !== x.change.after.limit ? ` Plus ${x.change.before.limit} → ${x.change.after.limit}` : "";
      return row(`${date(x.at)} · ${who(x.actor)} · ${name(x.op)}<small>${diff}${quota}${x.change?.status ? name(x.change.status) : ""}</small>`,
        x.op === "policy" ? who(x.target) : "#" + esc(x.target.slice(0,6)));
    }).join("");
    return empty(t("展开账号设置可见模块与操作。保存后，后续请求立即按新权限校验。","Expand an account to change access. New rules apply to the next request.")) +
      (staff || empty(t("本站还没有 Co-admin 账号。","No Co-admin accounts on this site."))) +
      block(t("近期操作 · 最多 200 条","Recent activity · last 200"), log || empty(t("暂无操作","No activity")));
  }

  function html(d, gifts, releases) {
    if (!d || d.actorId !== state.user?.id) return "";
    if (owner !== d.actorId) { owner = d.actorId; tab = state.adminSection === "gifts" ? "gifts" : "stats"; }
    const panels = {};
    if (d.staff) panels.permissions = [t("权限设置","Access"),permissions(d)];
    else {
      if (!isAdmin() && keys.slice(0,5).some(k => d.rights.includes(k))) panels.stats = [name("overview"),stats(d)];
      if (d.issues) panels.feedback = [name("feedback"),feedback(d)];
      if (d.ideas) panels.ideas = [name("ideas"),ideas(d)];
      if (gifts) panels.gifts = [name("invites"),gifts];
      if (releases) panels.releases = [name("releases"),releases];
    }
    if (!Object.hasOwn(panels,tab)) tab = Object.keys(panels)[0];
    return `<div class="team-space" data-team-root data-i18n-skip>
      ${Object.keys(panels).length > 1 ? `<nav>${Object.entries(panels).map(([id,[label]]) =>
        `<button type="button" data-team-go="${id}" aria-pressed="${id===tab}">${label}</button>`).join("")}</nav>` : ""}
      ${Object.entries(panels).map(([id,[,content]]) => `<div data-team-panel="${id}" ${id===tab?"":"hidden"}>${content}</div>`).join("") || empty(t("暂无已开放的模块","No modules enabled"))}
    </div>`;
  }

  const endpoint = "/api/admin/team";
  const get = () => api(endpoint + "?days=" + days + (isAdmin() && state.adminSection === "permissions" ? "&scope=permissions" : ""));
  const panel = () => root.querySelector("[data-team-root]");
  root.addEventListener("change", event => {
    const field = event.target;
    if (!field.closest('[data-team-op="policy"]') || field.name !== "rights") return;
    for (const [parent,child] of Object.entries(related)) {
      if (parent === field.value && !field.checked) field.form.querySelector(`[value="${child}"]`).checked = false;
      if (child === field.value && field.checked) field.form.querySelector(`[value="${parent}"]`).checked = true;
    }
  });
  root.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.dataset.teamOp) return;
    event.preventDefault();
    const d = state.admin?.team;
    if (!d || d.actorId !== state.user?.id || pending) return;
    const fields = new FormData(form);
    const body = { ...Object.fromEntries(fields), actorId: d.actorId, op: form.dataset.teamOp,
      id: form.dataset.id, revision: Number(form.dataset.revision || 0) };
    if (body.op === "policy") {
      body.rights = fields.getAll("rights");
      body.limit = Number(fields.get("limit") ?? d.staff.find(x => x.id === body.id).limit);
    }
    const button = form.querySelector("button");
    pending = button.disabled = true;
    try {
      await api(endpoint, { method: "POST", headers: { "x-csrf-token": d.csrfToken }, body });
      if (!form.isConnected || state.admin?.team !== d) return;
      setToast(t("已保存","Saved"));
      await loadPage("admin");
    } catch {
      if (form.isConnected) {
        const alert = form.querySelector("[role=alert]") || document.createElement("span");
        alert.className = "team-alert";
        alert.setAttribute("role","alert");
        alert.textContent = t("未保存，请刷新页面并核对权限或最新记录。","Not saved. Refresh and check access or recent edits.");
        form.append(alert);
      }
    } finally { pending = button.disabled = false; }
  });
  let sequence = 0;
  async function refresh(explicit = false) {
    const container = panel(), d = state.admin?.team;
    if (!container || !d || pending || isAdmin() || document.hidden) return;
    const request = ++sequence;
    try {
      const next = await api(endpoint + (tab === "stats" ? "?scope=stats&days="+days : "?scope=access"));
      if (request !== sequence || panel() !== container || pending) return;
      if (next.actorId !== d.actorId || next.revision !== d.revision) {
        state.admin = null;
        container.remove();
        await loadPage("admin");
      } else if (tab === "stats" && (next.overview || next.features || next.members || next.health || next.online != null)) {
        container.querySelector('[data-team-panel="stats"]').innerHTML = stats(next);
      }
    } catch (error) {
      if (container !== panel()) return;
      if ([401,403,409].includes(error.status)) { state.admin = null; container.remove(); await loadPage("admin"); }
      else if (explicit) setToast(t("刷新失败，请重试。","Refresh failed. Try again."));
    }
  }
  root.addEventListener("click", event => {
    const button = event.target.closest("[data-team-go],[data-team-days],[data-team-refresh]");
    if (!button) return;
    if (button.dataset.teamGo) {
      tab = button.dataset.teamGo;
      for (const entry of panel().querySelectorAll("[data-team-panel]")) entry.hidden = entry.dataset.teamPanel !== tab;
      for (const item of panel().querySelectorAll("[data-team-go]")) item.setAttribute("aria-pressed", String(item === button));
      void refresh();
    } else {
      if (button.dataset.teamDays) days = Number(button.dataset.teamDays);
      void refresh(true);
    }
  });
  setInterval(() => void refresh(), 30000);
  document.addEventListener("visibilitychange", () => void refresh());
  return { html, get };
};
