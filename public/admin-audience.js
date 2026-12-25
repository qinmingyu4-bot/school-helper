"use strict";

window.StudyBridgeAudience = function createAudience({ root, api, ui, esc, owner }) {
  const t = label => esc(ui.text(label));
  const number = n => n.toLocaleString(ui.locale());
  const time = ms => new Date(ms).toLocaleTimeString(ui.locale(), { timeZone: "Asia/Shanghai", hour12: false });
  const date = day => new Date(day + "T00:00:00Z").toLocaleDateString(ui.locale(), {
    timeZone: "UTC", month: "short", day: "numeric"
  });
  const metric = (label, value, section) => {
    const text = `<span>${t(label)}</span><strong>${number(value)}</strong>`;
    return section
      ? `<a href="/app?page=admin&amp;section=${section}" data-admin-section="${section}">${text}</a>`
      : `<div>${text}</div>`;
  };
  let view;
  function chart(v) {
    const target = v.host.querySelector("[data-audience-chart]");
    const rows = v.data.daily.slice(-v.days);
    const max = Math.max(1, ...rows.map(row => row.count));
    const total = rows.reduce((n, row) => n + row.count, 0);
    const open = target.querySelector("details")?.open;
    const dates = rows.map(row => date(row.day));
    target.innerHTML = `
      <div class="audience-caption"><span>${dates[0]} – ${dates.at(-1)} · ${t("新增合计")} <b>${number(total)}</b></span>
        <span data-bar-value></span></div>
      <div class="audience-bars" data-length="${v.days}" aria-hidden="true">${rows.map((row, i) =>
        `<div data-bar="${i}"><i style="height:${100 * row.count / max}%">${v.days === 7 ? `<b>${number(row.count)}</b>` : ""}</i></div>`).join("")}</div>
      <div class="audience-axis" aria-hidden="true">${dates.map((d, i) =>
        `<span>${v.days === 7 || i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2) ? d : ""}</span>`).join("")}</div>
      <p class="audience-note">${t("按北京时间统计账号注册日期，今天的数据仍在更新。")}
      ${v.data.undated ? t("未计入日期不明的账号") + " · " + number(v.data.undated) : ""}</p>
      <details ${open ? "open" : ""}><summary>${t("每日明细")}</summary>
      <table><thead><tr><th>${t("注册日期")}</th><th>${t("新增用户")}</th></tr></thead>
      <tbody>${rows.reverse().map(row => `<tr><td>${row.day}</td><td>${number(row.count)}</td></tr>`).join("")}</tbody></table></details>`;
  }
  function paint(v, data) {
    const stats = v.host.querySelector("[data-audience-stats]");
    const note = `<p class="audience-note">${t("近 2 分钟内登录或上报前台活动的账号，同一账号只计一次。")}</p>`;
    if (v.online) {
      stats.innerHTML = `<div class="audience-metrics">${metric("当前在线", data.online.length)}</div>${note}
        <table><thead><tr><th>${t("用户")}</th><th>${t("最近活动（北京时间）")}</th></tr></thead>
        <tbody>${data.online.map(user => `<tr><td>${esc(user.name)}</td><td>${time(user.at)}</td></tr>`).join("") ||
          `<tr><td colspan="2">${t("当前没有在线用户")}</td></tr>`}</tbody></table>`;
    } else {
      const previous = v.data;
      if (!previous || previous.total !== data.total || previous.onlineCount !== data.onlineCount ||
          previous.daily.at(-1).count !== data.daily.at(-1).count) {
        stats.innerHTML = `<div class="audience-metrics">
          ${metric("今日新增", data.daily.at(-1).count)}
          ${metric("实时在线", data.onlineCount, "online")}
          ${metric("全部用户", data.total, "users")}</div>${note}`;
      }
      v.data = data;
      if (!previous || previous.undated !== data.undated || JSON.stringify(previous.daily) !== JSON.stringify(data.daily)) chart(v);
    }
    v.message.textContent = ui.text("更新于") + " " + time(data.now) + " UTC+8 · " + ui.text("每 15 秒刷新");
  }

  function current(v) {
    return v === view && v.owner === owner() && v.host.isConnected && !document.hidden;
  }
  async function update(v) {
    if (!current(v) || v.request) return;
    const request = v.request = new AbortController();
    const timer = setTimeout(() => request.abort(), 10000);
    v.refresh.disabled = true;
    try {
      const data = await api("/api/admin/audience" + (v.online ? "?view=online" : ""), { signal: request.signal });
      if (current(v) && v.request === request) paint(v, data);
    } catch {
      if (current(v) && v.request === request) {
        v.message.textContent = ui.text("数据暂不可用，请刷新重试。");
        v.data = null;
        v.host.querySelector("[data-audience-stats]").replaceChildren();
        v.host.querySelector("[data-audience-chart]")?.replaceChildren();
      }
    } finally {
      clearTimeout(timer);
      if (v.request === request) { v.request = null; v.refresh.disabled = false; }
    }
  }
  function stop() {
    clearInterval(view?.timer);
    view?.request?.abort();
    view = null;
  }
  function sync() {
    const host = root.querySelector("[data-audience]");
    if (host && view?.host === host && current(view)) return;
    const days = view && view.owner === owner() ? view.days :
      Number(host?.querySelector('[data-audience-days][aria-pressed="true"]')?.dataset.audienceDays || 7);
    stop();
    if (!host || !owner() || document.hidden) return;
    const v = view = { host, days, owner: owner(), online: host.dataset.audience === "online",
      message: host.querySelector("[data-audience-updated]"), refresh: host.querySelector("[data-audience-refresh]") };
    v.refresh.onclick = () => update(v);
    const controls = host.querySelectorAll("[data-audience-days]");
    for (const button of controls) {
      button.setAttribute("aria-pressed", String(+button.dataset.audienceDays === days));
      button.onclick = () => {
        v.days = Number(button.dataset.audienceDays);
        for (const item of controls) item.setAttribute("aria-pressed", String(item === button));
        if (v.data) chart(v);
      };
    }
    host.onpointerdown = host.onpointerover = event => {
      const bar = event.target.closest("[data-bar]");
      if (!bar || !v.data) return;
      const row = v.data.daily.slice(-v.days)[Number(bar.dataset.bar)];
      host.querySelector("[data-bar-value]").textContent = date(row.day) + " · " + number(row.count);
    };
    v.timer = setInterval(() => update(v), 15000);
    void update(v);
  }
  document.addEventListener("visibilitychange", sync);
  return { sync };
};
