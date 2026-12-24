"use strict";
const $ = (id) => document.getElementById(id);
const icons = {
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>',
  message:
    '<path d="M20.5 14a4 4 0 0 1-4 4H10l-5.5 3v-4a4 4 0 0 1-2-3.5V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"/><path d="M7.5 8.5h8m-8 4h5"/>',
  moon: '<path d="M20.8 13.4A9 9 0 0 1 10.6 3.2a9 9 0 1 0 10.2 10.2Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  refresh: '<path d="M20 10a8.2 8.2 0 1 0-.8 6M20 4v6h-6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  activity: '<path d="M2 12h5l3-9 4 18 3-9h5"/>',
  history: '<path d="M3 5v5h5m-5 0a9 9 0 1 1 1 7m8-10v5l3 2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  x: '<path d="M6 6l12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  warn: '<path d="M12 5v9m0 4v.1"/>',
  more: '<path d="m6 9 6 6 6-6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.2"/>',
  login: '<path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5M3 12h12M10 7l5 5-5 5"/>',
  api: '<path d="m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16"/>',
  study: '<path d="m2 9 10-5 10 5-10 5L2 9Zm4 2v6q6 5 12 0v-6m4-2v7"/>',
  storage:
    '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13a8 3 0 0 0 16 0v-13M4 12a8 3 0 0 0 16 0"/>',
  mailbox: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M3 7l9 6 9-6"/>',
  push: '<path d="M5.5 10a6.5 6.5 0 1 1 13 0c0 5 2.5 5 2.5 7.5H3C3 15 5.5 15 5.5 10ZM10 21h4M12 2v1"/>',
};
const svg = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + "</svg>";
const icon = (name) => "<i>" + svg(name) + "</i>";
document.querySelectorAll("[data-icon]").forEach((el) => (el.innerHTML = svg(el.dataset.icon)));
const services = {
  home: [
    "网站首页",
    "Website",
    "globe",
    "检查主站首页能否完整加载。",
    "Checks the public homepage response.",
  ],
  login: [
    "账号登录",
    "Sign-in page",
    "login",
    "检查登录页面是否可访问，不执行账号登录。",
    "Tests the sign-in page without submitting credentials.",
  ],
  api: [
    "服务接口",
    "Service API",
    "api",
    "检查健康接口的响应和格式，不代表所有接口的速度。",
    "Checks the health endpoint and response format.",
  ],
  storage: [
    "数据存储",
    "Storage",
    "storage",
    "读取主站最近一次存储健康检查结果。",
    "Uses the storage readiness check from the main service.",
  ],
  study: [
    "学习任务",
    "Study tasks",
    "study",
    "检查学习任务队列的处理进程，不测试 AI 生成速度。",
    "Checks the study worker, not AI generation speed.",
  ],
  mailbox: [
    "邮件同步",
    "Mail sync",
    "mailbox",
    "检查邮件同步进程的最近运行状态。",
    "Checks recent mail synchronization cycles.",
  ],
  push: [
    "日程提醒",
    "Reminders",
    "push",
    "检查提醒推送进程，不代表设备已收到通知。",
    "Checks the reminder worker. Delivery to devices is not tested.",
  ],
  other: ["其他", "Other"],
};
const states = {
  ok: ["正常", "Normal"],
  slow: ["响应缓慢", "Slow"],
  down: ["服务中断", "Outage"],
  unknown: ["暂无数据", "No data"],
};
const titles = {
  ok: ["所有服务运行正常", "All services operational"],
  slow: ["部分服务响应缓慢", "Some services are slow"],
  down: ["部分服务不可用", "Service disruption"],
  unknown: ["部分状态待确认", "Some checks unavailable"],
};
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const get = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {}
};
const save = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
const langKey = "studybridge.interface-language";
let en = get(langKey) === "en",
  dark =
    (get("status.mode") || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")) === "dark";
const tr = (zh, english) => (en ? english : zh);
const nameOf = (key) => services[key][+en];
const label = (state) => states[state][+en];
const stamp = (t) => new Date(t + 28800000).toISOString();
const date = (t) => stamp(t).slice(5, 10).replace("-", "/");
const clock = (t) => stamp(t).slice(11, 19);
const full = (t) => date(t) + " " + clock(t);
const pct = (n, d) =>
  !n ? "—" : d && d / n < 0.00005 ? "&gt;99.99%" : (((n - d) * 100) / n).toFixed(2) + "%";
const ms = (v) => (v == null ? "—" : v.toLocaleString(en ? "en-US" : "zh-CN") + " ms");
const dot = (state) => '<b class="dot" data-state="' + state + '"></b>';
let data,
  tab = "overview",
  selected = "live",
  request = 0,
  expanded = "",
  failed = false;
const muted = new Set();
function preferences() {
  document.documentElement.lang = en ? "en" : "zh-CN";
  document.documentElement.dataset.sbMode = dark ? "dark" : "light";
  document.title = tr("服务状态", "Status") + " · StudyBridge";
  document.querySelectorAll("[data-en]").forEach((el) => {
    el.dataset.zh ||= el.textContent;
    el.textContent = tr(el.dataset.zh, el.dataset.en);
  });
  $("mode").innerHTML = icon(dark ? "sun" : "moon");
  for (const [id, name] of Object.entries({
    mode: tr("切换明暗模式", "Toggle dark mode"),
    language: tr("切换至英文", "Switch to Chinese"),
    refresh: tr("刷新状态", "Refresh status"),
    close: tr("关闭", "Close"),
    range: tr("时间范围", "Time range"),
    panel: tr("监测数据", "Monitoring results"),
  }))
    $(id).setAttribute("aria-label", name);
}
function overview() {
  const header = [
    tr("服务", "Service"),
    tr("运行历史", "Availability history"),
    tr("可用率", "Uptime"),
    tr("当前状态", "Current"),
  ];
  $("panel").innerHTML =
    '<div class="block"><div class="line captions">' +
    header.map((h) => "<span>" + h + "</span>").join("") +
    "</div>" +
    data.rows
      .map((r) => {
        const details = services[r.key][en ? 4 : 3];
        const count = tr(
          "有效检测 " + r.checked + " 次，其中不可用 " + r.down + " 次。",
          r.checked + " checks, " + r.down + " unavailable results.",
        );
        return (
          '<div class="service"><button class="line svc" data-key="' +
          r.key +
          '" aria-expanded="' +
          (expanded === r.key) +
          '" aria-controls="d-' +
          r.key +
          '">' +
          '<span class="label">' +
          icon(services[r.key][2]) +
          nameOf(r.key) +
          "</span>" +
          '<span class="bars" aria-hidden="true">' +
          r.bars.map((b) => '<span class="bar" data-state="' + b[0] + '"></span>').join("") +
          "</span>" +
          '<span class="stat">' +
          pct(r.checked, r.down) +
          '</span><span class="state" data-state="' +
          r.state +
          '">' +
          label(r.state) +
          "</span>" +
          icon("more") +
          "</button>" +
          '<div class="detail" id="d-' +
          r.key +
          '" ' +
          (expanded === r.key ? "" : "hidden") +
          "><p>" +
          details +
          "</p><p>" +
          count +
          (r.average == null
            ? ""
            : tr(" 当前 ", " Latest ") + ms(r.ms) + tr("，平均 ", ", average ") + ms(r.average)) +
          "</p></div></div>"
        );
      })
      .join("") +
    '</div><div class="legend">' +
    Object.keys(states)
      .map((k) => "<span>" + dot(k) + label(k) + "</span>")
      .join("") +
    '<button class="hint">' +
    icon("info") +
    tr("如何计算？", "How is this calculated?") +
    "</button></div>";
  if (data.first && data.first > data.bins[0]) {
    const coverage = document.createElement("p");
    coverage.className = "note";
    coverage.textContent = tr("监测始于 ", "Monitoring since ") + full(data.first) +
      tr("（北京时间），可用率仅统计有效检测。", " (UTC+8). Uptime uses only recorded checks.");
    $("panel").append(coverage);
  }
  $("panel").querySelector(".hint").onclick = about;
  document.querySelectorAll(".svc").forEach((el) => {
    el.onclick = (event) => {
      const onBar = event.target.closest(".bar");
      const detail = $("d-" + el.dataset.key);
      const current = detail.querySelector(".bucket");
      const i = onBar ? Array.prototype.indexOf.call(bars.children, onBar) : -1;
      if (i >= 0 && current?.dataset.index !== String(i)) {
        const entry = current || document.createElement("p");
        entry.className = "bucket";
        entry.dataset.index = String(i);
        const [s, v, n, d] = row.bars[i],
          start = data.bins[i];
        entry.textContent =
          full(start) +
          " – " +
          full(Math.min(data.now, start + data.width)) +
          " (UTC+8) · " +
          label(s) +
          (v ? " · " + ms(v) : "") +
          (n > 1 ? " · " + tr("中断检测次数 ", "Unavailable ") + d + "/" + n : "");
        detail.append(entry);
        expanded = el.dataset.key;
      } else {
        current?.remove();
        expanded = expanded === el.dataset.key ? "" : el.dataset.key;
      }
      document.querySelectorAll(".svc").forEach((node) => {
        node.setAttribute("aria-expanded", node.dataset.key === expanded);
        $("d-" + node.dataset.key).hidden = node.dataset.key !== expanded;
      });
    };
    const bars = el.querySelector(".bars"),
      row = data.rows.find((r) => r.key === el.dataset.key);
    inspect(bars, (i) => {
      bars.querySelector(".active")?.classList.remove("active");
      bars.children[i].classList.add("active");
      const [s, v, n, d] = row.bars[i];
      return nameOf(row.key) + " · " + label(s) + (v ? " · " + ms(v) : "") + (n > 1 ? " · " + pct(n, d) : "");
    });
  });
}
function hideTip() {
  $("tip").hidden = true;
  document.querySelector(".bar.active")?.classList.remove("active");
}
function inspect(el, content, plot = false, offset = 0) {
  el.onpointermove = (event) => {
    const rect = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const i = Math.min(
      data.bins.length - 1,
      plot ? offset + Math.round(x * (data.bins.length - offset - 1)) : Math.floor(x * data.bins.length),
    );
    const t = data.bins[i];
    const tip = $("tip");
    tip.textContent = full(t) + " – " + full(Math.min(data.now, t + data.width)) + " (UTC+8)\n" + content(i);
    tip.hidden = false;
    tip.style.left =
      Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, event.clientX - tip.offsetWidth / 2)) + "px";
    tip.style.top = Math.max(8, event.clientY - tip.offsetHeight - 15) + "px";
  };
  el.onpointerleave = hideTip;
  el.onpointercancel = hideTip;
  el.onclick = hideTip;
}
function response() {
  const rows = data.rows.filter((r) => ["home", "login", "api"].includes(r.key));
  const firstReading = data.bins.findIndex((_, i) => rows.some((r) => r.bars[i][1]));
  const offset = Math.max(0, Math.min(firstReading, data.bins.length - 5));
  const length = data.bins.length - offset;
  const strokes = [
    'stroke="var(--ink)"',
    'stroke="var(--series-secondary)" stroke-dasharray="7 4"',
    'stroke="var(--series-tertiary)" stroke-dasharray="1 4" stroke-linecap="round"',
  ];
  const max = Math.max(500, ...rows.flatMap((r) => r.bars.map((b) => b[1] || 0)));
  const unit = Math.ceil(max / 400) * 100,
    x = (i) => (800 * (i - offset)) / (length - 1);
  let lines = "";
  for (let j = 0; j < 5; j++)
    lines += '<path d="M0 ' + j * 50 + 'h800" stroke="var(--line)" stroke-dasharray="3 4"/>';
  rows.forEach((r, j) => {
    if (muted.has(r.key)) return;
    let coords = "",
      points = "";
    r.bars.forEach((b, i) => {
      if (!b[1]) return;
      const y = 200 - (50 * b[1]) / unit;
      coords += (r.bars[i - 1]?.[1] ? "L" : "M") + x(i) + "," + y;
      // Show individual measurements even when a series has a gap on both sides.
      if (!r.bars[i - 1]?.[1] && !r.bars[i + 1]?.[1]) {
        points += `<circle cx="${x(i)}" cy="${y}" r="3" fill="var(--bg)" stroke-width="2" ${strokes[j]} stroke-dashoffset="0" vector-effect="non-scaling-stroke"/>`;
      }
    });
    lines += `<path d="${coords}" fill="none" ${strokes[j]} stroke-width="2" vector-effect="non-scaling-stroke"/>${points}`;
  });
  const keys = rows
    .map(
      (r, j) => `<button class="key" data-series="${r.key}" aria-pressed="${!muted.has(r.key)}">
        <svg viewBox="0 0 24 10" aria-hidden="true"><path d="M1 5H23" ${strokes[j]} stroke-width="2"/></svg>
        ${nameOf(r.key)}<strong>${ms(r.average)}</strong>
      </button>`,
    )
    .join("");
  const graph =
    '<div class="plot"><div class="ticks">' +
    [4, 3, 2, 1, 0].map((k) => "<span>" + unit * k + "</span>").join("") +
    '</div><svg viewBox="0 0 800 200" preserveAspectRatio="none" role="img" aria-label="' +
    tr("平均响应时间（毫秒）", "Mean response time in milliseconds") +
    '">' +
    lines +
    '</svg><div class="axis">' +
    [0, 0.25, 0.5, 0.75, 1]
      .map(
        (f) =>
          "<span>" +
          (selected === "live" || selected === "day" ? clock : date)(
            data.bins[offset + Math.round(f * (length - 1))],
          ).slice(0, 5) +
          "</span>",
      )
      .join("") +
    "</div></div>";
  $("panel").innerHTML =
    '<div class="block chart"><div class="chart-head">' +
    keys +
    "</div>" +
    graph +
    '</div><p class="note">' +
    tr(
      "从首个有效采样起显示平均响应时间（毫秒）。空白处无测量数据。",
      "Mean response time in ms from the first measurement. Gaps indicate missing data.",
    ) +
    "</p>";
  inspect(
    document.querySelector(".plot svg"),
    (i) =>
      rows
        .filter((r) => !muted.has(r.key))
        .map((r) => nameOf(r.key) + " · " + ms(r.bars[i][1]))
        .join("\n"),
    true,
    offset,
  );
  document.querySelectorAll(".key").forEach(
    (b) =>
      (b.onclick = () => {
        const k = b.dataset.series;
        if (muted.has(k)) muted.delete(k);
        else if (muted.size < 2) muted.add(k);
        response();
        document.querySelector('[data-series="' + k + '"]').focus({ preventScroll: true });
      }),
  );
}
function switchTab(next) {
  tab = next;
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === tab));
  $("period").hidden = tab === "history";
  $("panel").hidden = tab === "history";
  render();
}
function duration(event) {
  if (event.lost) return "";
  const seconds = Math.round(((event.end || data.now) - event.start) / 1000);
  if (seconds < 60) return tr("不足 1 分钟", "Under a minute");
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return (hours ? hours + tr(" 小时 ", "h ") : "") + (minutes % 60 ? (minutes % 60) + tr(" 分钟", "m") : "");
}
function events() {
  const all = tab === "history";
  const list = [...data.incidents, ...data.maintenance.filter((w) => w.end <= data.now)].sort(
    (a, b) => b.start - a.start,
  );
  const history = (all ? list : list.slice(0, 3))
    .map((e) => {
      const planned = !e.key;
      const title = planned ? tr("计划维护", "Maintenance window") : nameOf(e.key) + " · " + label(e.state);
      const status = planned
        ? tr("窗口结束", "Window ended")
        : e.lost
          ? tr("后续状态未知", "Monitoring gap")
          : e.end
            ? tr("已恢复", "Resolved")
            : tr("持续中", "Ongoing");
      return (
        '<article class="event"><div class="event-head"><strong>' +
        dot(planned ? "unknown" : e.state) +
        title +
        "</strong><small>" +
        status +
        "</small></div>" +
        '<p class="secondary">' +
        full(e.start) +
        (e.end ? " – " + full(e.end) : "") +
        " (UTC+8)" +
        (e.lost ? "" : " · " + duration(e)) +
        "</p>" +
        (planned ? "<p>" + esc(tr(e.zh, e.en)) + "</p>" : "") +
        "</article>"
      );
    })
    .join("");
  const observed = data.first
    ? tr("监测始于 ", "Monitoring since ") +
      stamp(data.first).slice(0, 10) +
      " " +
      clock(data.first) +
      " (UTC+8)"
    : tr("等待首次检测", "Waiting for the first check");
  $("events").innerHTML =
    '<div class="title"><h2>' +
    (all ? tr("近 90 天事件", "Past 90 days") : tr("近期事件", "Recent incidents")) +
    "</h2>" +
    (all ? "" : '<button class="link">' + tr("查看全部", "View all") + icon("next") + "</button>") +
    "</div>" +
    (history ||
      '<div class="empty">' +
        icon("history") +
        "<div><strong>" +
        (data.first
          ? tr("监测期间暂无事件", "No incidents recorded")
          : tr("暂无历史数据", "No historical data")) +
        "</strong><p>" +
        (all || !data.first ? observed : tr("尚未发现服务中断或响应缓慢。","No outages or slow responses have been observed.")) +
        "</p></div></div>") +
    (all && history
      ? '<p class="note">' +
        observed +
        (data.truncated ? tr(" · 仅显示最近 200 条异常", " · Latest 200 disruptions") : "") +
        "</p>"
      : "");
  $("events")
    .querySelector(".link")
    ?.addEventListener("click", () => {
      switchTab("history");
      document.querySelector('[data-tab="history"]').focus();
    });
  $("notices").innerHTML = data.maintenance
    .filter((w) => w.end > data.now)
    .reverse()
    .map(
      (w) =>
        "<div><strong>" +
        (w.start > data.now
          ? tr("维护预告", "Scheduled maintenance")
          : tr("维护时段", "Maintenance window")) +
        "</strong> · " +
        full(w.start) +
        " – " +
        full(w.end) +
        " (UTC+8)<br>" +
        esc(tr(w.zh, w.en)) +
        "</div>",
    )
    .join("");
}
function render() {
  hideTip();
  const state = failed || !data ? "unknown" : data.state;
  document.querySelector(".hero").dataset.state = state;
  $("headline").textContent = failed
    ? tr("暂时无法更新状态", "Unable to refresh")
    : !data
      ? tr("正在检查服务状态", "Checking services")
      : data.stale
        ? tr("等待最新监测数据", "Waiting for new checks")
        : data.rows.slice(0, 3).every((row) => row.state === "down")
          ? tr("暂时无法访问主站", "Main site unreachable")
          : titles[state][+en];
  $("signal").innerHTML = svg(state === "ok" ? "check" : state === "unknown" ? "clock" : "warn");
  $("updated").textContent = data?.last
    ? tr("更新于 ", "Updated ") + (data.stale || failed ? full(data.last) : clock(data.last)) + " (UTC+8)"
    : "";
  $("error").hidden = !failed;
  $("error").textContent = tr(
    "无法连接监测服务，请稍后刷新。",
    "Unable to reach the monitor. Please retry shortly.",
  );
  if (failed || !data) {
    $("panel").replaceChildren();
    $("events").replaceChildren();
    $("notices").replaceChildren();
    return;
  }
  if (tab === "overview") overview();
  if (tab === "response") response();
  events();
}
async function load() {
  const id = ++request;
  $("refresh").disabled = true;
  try {
    const res = await fetch("/api/status?range=" + selected, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw Error();
    const next = await res.json();
    if (id !== request) return;
    data = next;
    failed = false;
  } catch {
    if (id !== request) return;
    failed = true;
  }
  $("refresh").disabled = false;
  const focus = document.activeElement?.dataset;
  render();
  if (focus?.key) document.querySelector('[data-key="' + focus.key + '"]')?.focus({ preventScroll: true });
  if (focus?.series)
    document.querySelector('[data-series="' + focus.series + '"]')?.focus({ preventScroll: true });
}
function modal(name, html) {
  $("dialogTitle").textContent = name;
  $("content").innerHTML = html;
  $("modal").showModal();
}
function about() {
  modal(
    tr("监测说明", "How we monitor"),
    "<p>" +
      tr(
        "每 30 秒从一个外部监测点检查一次 StudyBridge 正式服。页面自动更新，时间为北京时间。",
        "A single external monitor checks StudyBridge production every 30 seconds. Times use UTC+8.",
      ) +
      "</p><p>" +
      tr(
        "可用率按成功响应次数除以有效检测次数计算，响应缓慢仍计入可用。每格显示该时段最严重的状态。灰色表示没有数据，缺测不计入可用率。",
        "Uptime is the share of known checks that succeeded, including slow responses. Each bar shows the worst observed state. Missing checks are gray and excluded.",
      ) +
      "</p><p>" +
      tr(
        "页面或接口响应达到 2 秒标记为缓慢，超时 8 秒标记为中断。检测结果受监测点网络影响。后台服务采用主站健康检查结果，不包含 AI 生成耗时。",
        "Page and API checks taking at least 2 seconds are slow. An 8-second timeout counts as an outage. Network conditions affect results. Background checks do not measure AI response speed.",
      ) +
      "</p><p>" +
      tr(
        "事件时间取首次发现异常和恢复的检测时间。仅发布维护计划不会改变实测结果。",
        "Events use the first observed failure and recovery. Maintenance notices do not alter measured status.",
      ) +
      "</p>",
  );
}
function feedback() {
  const kinds = {
    slow: tr("响应缓慢", "Slow response"),
    down: tr("无法使用", "Unavailable"),
    error: tr("功能报错", "Error"),
    other: tr("其他问题", "Other"),
  };
  modal(
    tr("反馈问题", "Report an issue"),
    "<p>" +
      tr(
        "遇到卡顿或打不开的页面？请告诉我们当时发生了什么。",
        "Tell us what happened and when you noticed the problem.",
      ) +
      "</p>" +
      '<form><div class="pair"><label>' +
      tr("受影响的服务", "Service") +
      '<select name="service">' +
      Object.keys(services)
        .map(
          (k) =>
            '<option value="' + k + '" ' + (k === expanded ? "selected" : "") + ">" + nameOf(k) + "</option>",
        )
        .join("") +
      "</select></label><label>" +
      tr("问题类型", "Problem") +
      '<select name="kind">' +
      Object.entries(kinds)
        .map(([k, v]) => '<option value="' + k + '">' + v + "</option>")
        .join("") +
      "</select></label></div>" +
      "<label>" +
      tr("问题描述", "Description") +
      '<textarea minlength="5" maxlength="1000" required name="description" placeholder="' +
      tr(
        "大约几点、使用的设备和出现的问题（至少 5 个字）",
        "Approximate time, device and symptoms (at least 5 characters)",
      ) +
      '"></textarea></label>' +
      "<label>" +
      tr("联系邮箱（选填）", "Email (optional)") +
      '<input type="email" name="email" maxlength="254" autocomplete="email" placeholder="you@example.com"></label>' +
      '<input hidden name="website" tabindex="-1" autocomplete="off"><small>' +
      tr(
        "反馈仅供团队排查，保留 90 天。请勿填写密码、验证码或私人资料。",
        "Private to the team for 90 days. Omit passwords, access codes and private details.",
      ) +
      "</small>" +
      '<div id="formError" hidden role="alert"></div><button type="submit" class="primary">' +
      tr("提交反馈", "Send report") +
      "</button></form>",
  );
  const form = $("content").querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector("button"),
      error = $("formError");
    if (submit.disabled) return;
    const body = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    error.hidden = true;
    submit.textContent = tr("提交中…", "Sending…");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw Object.assign(new Error(), { status: res.status });
      const result = await res.json();
      if (!form.isConnected || !$("modal").open) return;
      $("dialogTitle").textContent = tr("已收到反馈", "Report received");
      $("content").innerHTML =
        "<p>" +
        tr("谢谢你的反馈。记录编号为 ", "Thank you. Your reference is ") +
        esc(result.id) +
        '</p><button class="primary">' +
        tr("完成", "Done") +
        "</button>";
      $("content").querySelector("button").onclick = () => $("modal").close();
      $("content").querySelector("button").focus();
    } catch (err) {
      error.textContent =
        err.status === 429
          ? tr("提交次数较多，请一小时后再试。", "Too many reports. Try again in an hour.")
          : err.status === 400
            ? tr("请检查描述和联系邮箱。", "Check the description and email.")
            : tr("未能确认提交，请检查网络后重试。", "Unable to confirm. Check your connection and retry.");
      error.hidden = false;
      submit.disabled = false;
      submit.textContent = tr("提交反馈", "Send report");
    }
  };
}
$("language").onclick = () => {
  en = !en;
  save(langKey, en ? "en" : "zh-CN");
  preferences();
  render();
};
$("mode").onclick = () => {
  dark = !dark;
  save("status.mode", dark ? "dark" : "light");
  preferences();
};
$("range").onchange = (e) => {
  selected = e.target.value;
  load();
};
$("refresh").onclick = load;
$("close").onclick = () => $("modal").close();
$("about").onclick = about;
$("feedback").onclick = $("contact").onclick = feedback;
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
window.addEventListener("scroll", hideTip, { passive: true });
preferences();
render();
load();
setInterval(() => {
  if (!document.hidden) load();
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
