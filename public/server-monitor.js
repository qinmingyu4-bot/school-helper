"use strict";

window.StudyBridgeServerMonitor = function ({ root, api, owner, ui, esc }) {
  const labels = { cpu: "CPU", memory: "内存", disk: "硬盘" };
  const keys = Object.keys(labels);
  const periods = [[15, "15 分钟"], [60, "1 小时"], [1440, "24 小时"]];
  const t = value => esc(ui.text(value));
  const pct = n => n == null ? "—" : n.toFixed(1) + "%";
  const bytes = n => n < 2 ** 30 ? Math.round(n / 2 ** 20) + " MiB" : (n / 2 ** 30).toFixed(1) + " GiB";
  function capacityText(space) {
    const [unit, factor] = space.total < 2 ** 30 ? [" MiB", 2 ** 20] : [" GiB", 2 ** 30];
    const fmt = n => (n / factor).toFixed(n / factor >= 100 ? 0 : 1);
    return fmt(space.total - space.available) + " / " + fmt(space.total) + unit;
  }
  const time = ms => new Date(ms).toLocaleTimeString(ui.locale(), { timeZone: "Asia/Shanghai", hourCycle: "h23" });
  let view;

  function html() {
    return `<section class="audience monitor" data-monitor>
      <div class="audience-meta"><span role="status">${t("读取中…")}</span><button type="button" data-monitor-refresh>${t("刷新")}</button></div>
      <div data-report hidden>
        <div class="monitor-tabs">${keys.map(key =>
          `<button type="button" data-resource="${key}" aria-pressed="${key === "cpu"}"></button>`).join("")}</div>
        <div class="audience-header"><h2 data-chart-title></h2>
          <div class="audience-period">${periods.map(([minutes, label]) =>
            `<button type="button" data-minutes="${minutes}" aria-pressed="${minutes === 15}">${t(label)}</button>`).join("")}</div></div>
        <div class="audience-caption"><span data-monitor-summary></span><span data-value></span></div>
        <div class="monitor-chart" tabindex="0" role="slider" aria-label="${t("按左右键查看采样值")}" aria-valuemin="0"></div>
        <div class="monitor-axis"></div>
        <div class="audience-header"><h2>${t("资源分析")}</h2><span class="audience-caption" data-coverage></span></div>
        <div data-analysis></div>
        <details><summary>${t("监控范围与计算方式")}</summary>
          <p class="audience-note">${t("监控整台主机，每 15 秒采样一次。仅保留本次服务启动后最近 24 小时的数据，图表按实际采样时段绘制。")}</p>
          <p class="audience-note">${t("CPU 按逻辑核心合计的忙碌时间计算。Linux 内存扣除可用内存，其他系统扣除空闲内存。硬盘按数据分区计算，包含系统保留空间。")}</p>
          <p class="audience-note">${t("CPU 或内存达到 85% 时提示，连续 5 分钟后标为持续偏高。硬盘达到 80% 时提示，达到 90% 时提示空间紧张。")}</p>
        </details>
      </div>
    </section>`;
  }

  function analysis(key, data) {
    const m = data.metrics[key], space = data[key];
    const normal = key === "cpu" ? t("当前空闲") + " " + pct(100 - m.current) :
      space ? t("可用") + " " + bytes(space.available) : "";
    const advice = {
      cpu: "检查计算密集型任务和并发请求。",
      memory: "检查进程内存和缓存占用。",
      disk: "检查备份、日志和上传文件的增长。"
    };
    const state = m.level === "missing" ? "无近期读数" : m.level === "estimate" ? "估算" : m.level === "normal" ? "正常" :
      m.level === "watch" ? "偏高" : key === "disk" ? "空间紧张" : "持续偏高";
    const info = m.level === "missing" ? "" : m.level === "estimate" ?
      t("空闲") + " " + bytes(space.available) + " · " + t("占用含缓存，不能单凭此项判断内存压力。") : normal +
      (m.level === "normal" ? (m.peak >= m.threshold ? " · " + t("时段内曾达到阈值") : "") : " · " + t(advice[key]));
    return `<div class="monitor-row" data-level="${m.level}"><b>${t(labels[key])}</b><span>${t(state)}</span>
      <span>${info}</span><span>${t("峰值")} ${pct(m.peak)}${m.peakAt ? " · " + time(m.peakAt) : ""}</span></div>`;
  }

  function chart(v) {
    const { host, data, key } = v;
    const { points, start, at, metrics, groupSize } = data;
    const m = metrics[key];
    host.querySelector("[data-chart-title]").textContent = ui.text(labels[key]) + " · " + ui.text("使用率趋势");
    const change = m.bytesChange != null ? (m.bytesChange > 0 ? "+" : m.bytesChange < 0 ? "−" : "") + bytes(Math.abs(m.bytesChange)) :
      m.change == null ? "—" : (m.change > 0 ? "+" : "") + m.change.toFixed(2) + " " + t("个百分点");
    host.querySelector("[data-monitor-summary]").innerHTML =
      `${t("平均")} <b>${pct(m.average)}</b>　${t("峰值")} <b>${pct(m.peak)}</b>　${t("变化")} <b>${change}</b>`;
    const plot = host.querySelector(".monitor-chart");
    const lastFocus = document.activeElement === plot ? Number(plot.getAttribute("aria-valuenow")) : null;
    const from = points[0].at;
    const x = p => at === from ? 100 : 100 * (p.at - from) / (at - from);
    const top = Math.max(20, Math.ceil(m.peak / 20) * 20);
    const y = p => 100 - 100 * p[key] / top;
    let path = "", previous;
    for (const p of points) {
      if (p[key] == null) { previous = null; continue; }
      const line = previous && !p.gap;
      path += (line ? "L" : "M") + x(p).toFixed(3) + " " + y(p).toFixed(3);
      previous = p;
    }
    plot.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      ${[0, 50, 100].map(n => `<span style="top:${n}%">${top * (1 - n / 100)}%</span>`).join("")}
      <i></i>`;
    const axis = host.querySelector(".monitor-axis");
    axis.innerHTML = (at - from < 2000 ? [from, at] : [from, (from + at) / 2, at]).map(n => `<span>${time(n)}</span>`).join("");
    if (at === from) axis.innerHTML = `<span></span><span>${time(at)}</span>`;
    const date = ms => new Date(ms + 8 * 3600000).toISOString().slice(5, 10);
    const crossed = date(start) !== date(at);
    const label = ms => (crossed ? date(ms) + " " : "") + time(ms);
    host.querySelector("[data-coverage]").textContent = label(start) + " – " + label(at) + " UTC+8";
    plot.setAttribute("aria-valuemax", points.length - 1);
    function inspect(index) {
      const point = points[index], marker = plot.querySelector("i");
      const text = label(point.at) + " · " + (groupSize > 1 ? ui.text("分组均值") + " " : "") + pct(point[key]);
      host.querySelector("[data-value]").textContent = text;
      marker.hidden = point[key] == null;
      marker.style.left = x(point) + "%";
      marker.style.top = y(point) + "%";
      plot.setAttribute("aria-valuenow", index);
      plot.setAttribute("aria-valuetext", text);
    }
    plot.onpointerdown = plot.onpointermove = event => {
      const rect = plot.getBoundingClientRect();
      const target = from + (at - from) * (event.clientX - rect.left) / rect.width;
      const distance = p => Math.abs(p.at - target);
      inspect(points.reduce((best, p, i) => distance(p) < distance(points[best]) ? i : best, 0));
    };
    plot.onpointerleave = () => inspect(points.length - 1);
    plot.onkeydown = event => {
      const index = Number(plot.getAttribute("aria-valuenow"));
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.length - 1 }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      inspect(Math.max(0, Math.min(points.length - 1, next)));
    };
    inspect(Math.min(lastFocus ?? points.length - 1, points.length - 1));
  }

  function paint(v) {
    const { host, data } = v;
    for (const button of host.querySelectorAll("[data-resource]")) {
      const key = button.dataset.resource, value = data.metrics[key].current, space = data[key];
      const detail = key === "cpu" ? (data.cores ? data.cores + " " + t("逻辑核心") : "—") :
        space ? capacityText(space) : "—";
      button.setAttribute("aria-pressed", String(key === v.key));
      button.innerHTML = `<span>${t(labels[key])}</span><strong>${pct(value)}</strong>
        <i><i style="width:${value ?? 0}%"></i></i><small>${detail}</small>`;
    }
    host.querySelector("[data-analysis]").innerHTML = keys.map(key => analysis(key, data)).join("");
    chart(v);
    host.querySelector("[data-report]").hidden = false;
    v.status.textContent = ui.text("更新于") + " " + time(data.at) + " UTC+8 · " + ui.text("每 15 秒刷新");
  }

  async function update(v) {
    if (view !== v || v.owner !== owner() || !v.host.isConnected || document.hidden) return;
    v.request?.abort();
    const request = v.request = new AbortController();
    const timer = setTimeout(() => request.abort(), 10000);
    const current = () => view === v && v.request === request && v.owner === owner() && v.host.isConnected;
    v.refresh.disabled = true;
    try {
      const data = await api("/api/admin/server-monitor?minutes=" + v.minutes, { signal: request.signal });
      if (!current()) return;
      v.data = data;
      paint(v);
    } catch {
      if (current()) {
        v.status.textContent = ui.text("数据暂不可用，请刷新重试。");
        v.host.querySelector("[data-report]").hidden = true;
      }
    } finally {
      clearTimeout(timer);
      if (current()) { v.request = null; v.refresh.disabled = false; }
    }
  }

  function sync() {
    const host = root.querySelector("[data-monitor]");
    if (host && view?.host === host && view.owner === owner() && !document.hidden) return;
    clearInterval(view?.timer);
    view?.request?.abort();
    view = null;
    if (!host || !owner() || document.hidden) return;
    const v = view = { host, owner: owner(), status: host.querySelector('[role="status"]'),
      refresh: host.querySelector("[data-monitor-refresh]"),
      key: host.querySelector('[data-resource][aria-pressed="true"]').dataset.resource,
      minutes: Number(host.querySelector('[data-minutes][aria-pressed="true"]').dataset.minutes) };
    v.refresh.onclick = () => update(v);
    for (const button of host.querySelectorAll("[data-resource]")) button.onclick = () => {
      v.key = button.dataset.resource;
      if (v.data) paint(v);
    };
    for (const button of host.querySelectorAll("[data-minutes]")) button.onclick = () => {
      v.minutes = Number(button.dataset.minutes);
      for (const b of host.querySelectorAll("[data-minutes]")) b.setAttribute("aria-pressed", String(b === button));
      v.status.textContent = ui.text("读取中…");
      void update(v);
    };
    v.timer = setInterval(() => update(v), 15000);
    void update(v);
  }
  document.addEventListener("visibilitychange", sync);
  return { html, sync };
};
