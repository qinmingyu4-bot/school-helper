(function (scope) {
  "use strict";
  const node = typeof module === "object" && module.exports;
  const schedule = node ? require("./schedule-import") : scope.StudyBridgeScheduleImport;
  const ui = node ? require("./i18n") : scope.StudyBridgeI18n;
  const e = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const t = (zh, en) => ui.getLanguage() === "en" ? en : zh;
  const isTask = item => Boolean(item.checklist || item.learningTopicId || schedule.kind(item.kind) === "DDL" && !/\b(exam|quiz|midterm|final|test)\b|考试|小测|测验|期中考|期末考/i.test(item.title));
  const pendingDeadline = item => !item.completedAt && schedule.kind(item.kind) === "DDL" && isTask(item) && Boolean(item.startsAt);
  function hasPendingDeadline(items) {
    return items.some(pendingDeadline);
  }
  function validate(fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (key === "plannedDate" && (typeof value !== "string" || value !== "" && !schedule.validDate(value))) throw new Error(t("请选择有效的计划日期。", "Choose a valid planned date."));
      if (["goalTarget", "goalProgress"].includes(key) && (!Number.isSafeInteger(value) || value < 0 || value > 100000)) throw new Error(t("目标和进度须为 0–100000 的整数。", "Target and progress must be integers from 0 to 100000."));
      if (["checklist", "untimed", "completed"].includes(key) && typeof value !== "boolean") throw new Error("Invalid checklist flag.");
    }
    if (fields.goalTarget !== undefined && fields.goalProgress !== undefined && fields.goalProgress > fields.goalTarget) throw new Error(t("进度不能超过目标数量。", "Progress cannot exceed the target."));
  }
  function model(items, today = schedule.todayInZone(Intl.DateTimeFormat().resolvedOptions().timeZone), now = Date.now()) {
    const rows = items.map(item => ({ ...schedule.floating(item), ...schedule.completion(item, now) })).filter(item => item.startsAt);
    const tasks = rows.filter(isTask);
    const dueDay = item => item.startsAt.slice(0, 10);
    // A deadline remains visible on its due day even when planned for a different day.
    const current = tasks.filter(item => (item.plannedDate || dueDay(item)) === today || !item.checklist && dueDay(item) === today);
    const currentSet = new Set(current);
    const overdue = tasks.filter(item => !item.completedAt && !currentSet.has(item) && (item.plannedDate || dueDay(item)) < today);
    const events = rows.filter(item => !isTask(item) && dueDay(item) <= today && (item.endsAt || item.startsAt).slice(0, 10) >= today).sort((a,b) => a.startsAt.localeCompare(b.startsAt));
    const later = tasks.filter(item => pendingDeadline(item) && (item.plannedDate || dueDay(item)) > today && !currentSet.has(item)).sort(byStart);
    return { today, tasks: current, overdue, later, events, done: current.filter(item => item.completedAt).length };
  }
  const icon = (path) => `<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  const target = item => `data-doc="${e(item.docId)}" data-course="${e(item.courseId)}"`;
  function entry(courseId = "", { study = false } = {}) {
    return `<button type="button" class="daily-entry" data-action="${study ? "daily-study-open" : "daily-open"}" data-course="${e(courseId)}"${study ? ' aria-expanded="false" aria-haspopup="dialog"' : ""}>${t("今日清单", "Today's checklist")}</button>`;
  }
  function panelHeader(timeline) {
    return `<header class="daily-panel-header"><h2 tabindex="-1" id="dailyStudyTitle">${t(timeline ? "今日时间线" : "今日清单", timeline ? "Today's timeline" : "Today's checklist")}</h2>
      <div>${timeline ? `<button type="button" data-action="daily-study-side">${t("返回侧栏", "Back to side panel")}</button>`
        : `<button type="button" data-action="daily-study-full">${t("查看完整清单", "View full checklist")}</button>`}
      <button type="button" class="daily-close" data-action="daily-study-close" aria-label="${t("关闭今日清单", "Close checklist")}">${icon("m4 4 8 8m0-8-8 8")}</button></div>
    </header>`;
  }
  const hasTimeToday = (item, today) => !item.untimed && item.startsAt.slice(0, 10) === today;
  const byStart = (a, b) => a.startsAt.localeCompare(b.startsAt);
  const isEnded = (item, now) => schedule.instant(item, item.endsAt ? "endsAt" : "startsAt") <= now;
  function row(item, today, courses, { clock = false, ended = false, next = false, backlog = false, compact = false } = {}) {
    const task = isTask(item), done = task && Boolean(item.completedAt);
    const course = courses.find(c => c.id === item.courseId && c.name !== "Schedule & Deadlines");
    const start = clock ? item.startsAt.slice(11) : "";
    const toggleLabel = done ? t("撤销完成", "Undo completion") : t("标记完成", "Mark complete");
    return `<div class="daily-row${done ? " is-done" : ""}${next ? " is-next" : ""}">
      ${start ? `<time datetime="${e(item.startsAt)}">${e(start)}${!task && item.endsAt && item.endsAt.slice(0, 10) === today ? `–${e(item.endsAt.slice(11))}` : ""}</time>` : ""}
      <div class="daily-main"><strong>${done ? icon("m3 8 3 3 7-7") : ""}${e(item.title)}</strong>
        <div class="daily-meta">${course ? `<button type="button" data-action="select-course" data-id="${e(course.id)}">${e(course.name)}</button>` : e(item.course)}
        ${task && !item.untimed ? `<span>${e(item.startsAt.replace("T", " "))} ${t(schedule.kind(item.kind) === "DDL" ? "截止" : "安排", schedule.kind(item.kind) === "DDL" ? "due" : "scheduled")}</span>` : ""}
        ${item.location ? `<span>${e(item.location)}</span>` : ""}${ended ? `<span>${t("已结束", "Ended")}</span>` : ""}${next ? `<span class="daily-next">${t("下一项", "Up next")}</span>` : ""}</div>
        ${item.goalTarget ? compact ? `<small>${t("进度", "Progress")} ${e(item.goalProgress || 0)}/${e(item.goalTarget)}</small>` : `<div class="daily-progress"><label>${t("进度", "Progress")} <input type="number" min="0" max="${e(item.goalTarget)}" value="${e(item.goalProgress || 0)}" aria-label="${e(t("进度：", "Progress: ") + item.title)}"> / ${e(item.goalTarget)}</label><button type="button" data-action="daily-progress" ${target(item)}>${t("保存", "Save")}</button></div>` : ""}
        ${!compact && item.notes ? `<details><summary>${t("备注", "Notes")}</summary><p>${e(item.notes)}</p></details>` : ""}
        ${item.learningTopicId ? `<button type="button" data-action="learning-start" data-topic="${e(item.learningTopicId)}" ${target(item)}>${t("开始复习", "Start review")}</button>` : ""}
      </div>
      <div class="daily-actions">
        ${task ? `<button type="button" class="daily-check" data-action="daily-toggle" ${target(item)} role="checkbox" aria-checked="${done}" aria-label="${e(toggleLabel + " · " + item.title)}">${done ? "" : icon("m3 8 3 3 7-7")}${done ? t("撤销", "Undo") : t("完成", "Done")}</button>` : ""}
        ${!compact ? `<details class="daily-item-actions"><summary aria-label="${e(t("管理：", "Manage: ") + item.title)}">${icon("M3 8h.1M8 8h.1M13 8h.1")}</summary>
        <div class="daily-item-menu">${task ? `<label>${t("计划完成", "Planned for")}<input type="date" value="${e(item.plannedDate || today)}" min="2000-01-01" max="2200-12-31"></label><button type="button" data-action="daily-plan" ${target(item)}>${t("保存计划日期", "Save planned date")}</button>${backlog ? `<button type="button" data-action="daily-today" ${target(item)}>${t("移到今天", "Move to today")}</button>` : ""}` : ""}
          <button type="button" data-action="edit-schedule" ${target(item)}>${t("编辑", "Edit")}</button><button type="button" data-action="delete-schedule" ${target(item)}>${t("删除", "Delete")}</button>
        </div></details>` : ""}
      </div>
    </div>`;
  }
  function addTools(items, courses, current, courseId) {
    const shown = new Set(current.map(item => item.docId));
    const available = items.filter(item => isTask(item) && !item.completedAt && !shown.has(item.docId));
    return `<div class="daily-add">
      <details><summary>${icon("M8 3v10M3 8h10")}${t("添加目标", "Add goal")}</summary>
        <div class="daily-add-fields">
          <label>${t("目标名称", "Goal name")}<input id="dailyTitle" maxlength="160" placeholder="${t("例如：复习第 3 章", "e.g. Review chapter 3")}"></label>
          <label>${t("关联课程", "Course")}<select id="dailyCourse"><option value="">${t("个人目标", "Personal goal")}</option>${courses.filter(c => c.name !== "Schedule & Deadlines").map(c => `<option value="${e(c.id)}"${c.id === courseId ? " selected" : ""}>${e(c.name)}</option>`).join("")}</select></label>
          <label>${t("目标数量（选填）", "Target quantity (optional)")}<input id="dailyTarget" type="number" min="1" max="100000"></label>
          <button type="button" class="daily-primary" data-action="daily-add">${t("添加到今天", "Add to today")}</button>
        </div>
      </details>
      <details><summary>${t("从日程选取", "Choose from Schedule")}</summary>
        <div class="daily-existing">
          ${available.length ? `<label>${t("所有课程中的待办", "Tasks across all courses")}<select id="dailyExisting"><option value="">${t("选择已有任务", "Choose an existing task")}</option>${available.map(i => `<option value="${e(i.docId)}">${e([i.course, i.title, schedule.floating(i).startsAt?.slice(0,10)].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
            <button type="button" data-action="daily-existing">${t("加入今天", "Add to today")}</button><p>${t("加入今天只调整计划日期，作业截止时间照旧。", "Adding to today preserves the original deadline.")}</p>`
            : `<p>${t("暂无可加入的待办。", "No tasks available to add.")}</p>`}
        </div>
      </details>
    </div>`;
  }
  function render(items, courses, { compact = false, filter = "all", completedOpen = false, pastOpen = false, courseId = "", today, now = Date.now(), notice = "", undo = null } = {}) {
    const m = model(items, today, now);
    const pending = m.tasks.filter(item => !item.completedAt), done = m.tasks.filter(item => item.completedAt).sort((a,b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
    const past = m.events.filter(item => isEnded(item, now));
    const upcoming = m.events.filter(item => !isEnded(item, now));
    const tasks = compact || filter !== "events", events = compact || filter !== "tasks";
    const flexible = tasks ? pending.filter(item => compact || !hasTimeToday(item, m.today)) : [];
    const timed = [...(tasks && !compact ? pending.filter(item => hasTimeToday(item, m.today)) : []), ...(events ? (compact ? upcoming.slice(0, 3) : upcoming) : [])].sort(byStart);
    const earlier = compact ? m.overdue.filter(pendingDeadline) : m.overdue;
    const clockRows = timed.map(item => row(item, m.today, courses, {
      clock: true, next: item === upcoming[0], compact
    })).join("");
    return `<section class="daily-checklist${compact ? " daily-compact" : ""}" id="dailyChecklist" data-day="${e(m.today)}">
      <header class="daily-date"><div><h2>${t("今天", "Today")} · <time datetime="${e(m.today)}">${e(m.today)}</time></h2><p>
        ${m.tasks.length ? `${m.done} / ${m.tasks.length} ${t("项待办已完成", "tasks completed")}` : t("暂无待办", "No tasks yet")} · ${m.events.length} ${t("项安排", "events")}
      </p></div><button type="button" class="daily-quiet" data-action="daily-refresh">${t("刷新", "Refresh")}</button></header>
      <div class="daily-toolbar">
        ${compact ? "" : `<div class="daily-filters" aria-label="${t("筛选时间线", "Filter timeline")}">${[["all", t("全部", "All")], ["tasks", t("待办", "Tasks")], ["events", t("日程", "Events")]].map(([id, label]) => `<button type="button" data-action="daily-filter" data-filter="${id}" aria-pressed="${filter === id}">${label}</button>`).join("")}</div>`}
        ${addTools(items, courses, m.tasks, courseId)}
      </div>
      <div class="daily-notice"${notice ? "" : " hidden"}><span role="status" tabindex="-1">${e(notice)}</span>${undo ? `<button type="button" class="daily-quiet" data-action="daily-toggle" ${target(undo)}>${t("撤销", "Undo")}</button>` : ""}</div>
      ${flexible.length || compact ? `<h3>${compact ? t("要完成的", "To do") : t("今天找时间做", "Flexible today")}</h3>${flexible.map(item => row(item, m.today, courses, { compact })).join("") || `<p class="daily-empty">${t("今天还没有待办。", "No tasks planned for today.")}</p>`}` : ""}
      ${clockRows || compact ? `<h3>${compact ? t("接下来的安排", "Upcoming events") : t("按时间", "By time")}</h3>${clockRows || `<p class="daily-empty">${t("今天没有接下来的安排。", "No more events today.")}</p>`}` : ""}
      ${!compact && !flexible.length && !clockRows ? `<p class="daily-empty">${t("这个视图下没有待处理项目。", "No pending items in this view.")}</p>` : ""}
      ${!compact && events && past.length ? `<details class="daily-section" data-daily-state="past"${pastOpen ? " open" : ""}><summary>${t("已结束", "Ended")} (${past.length})</summary>${past.map(item => row(item, m.today, courses, { clock: true, ended: true })).join("")}</details>` : ""}
      ${tasks && earlier.length ? `<details class="daily-section"><summary>${t("之前未完成，待安排", "Earlier unfinished tasks")} (${earlier.length})</summary>${earlier.map(item => row(item, m.today, courses, { backlog: true, compact })).join("")}</details>` : ""}
      ${tasks && m.later.length ? `<details class="daily-section"><summary>${t("其他未完成的 DDL", "Other pending deadlines")} (${m.later.length})</summary>${m.later.map(item => row(item, m.today, courses, { compact })).join("")}</details>` : ""}
      ${tasks && done.length ? `<details class="daily-section daily-completed" data-daily-state="completed"${completedOpen ? " open" : ""}><summary>${t("已完成", "Completed")} (${done.length})</summary>${done.map(item => row(item, m.today, courses, { compact })).join("")}</details>` : ""}
    </section>`;
  }
  async function handle(button, { state, courses = state.courses, api, reload, renderPage, isCurrent }) {
    const action = button.dataset.action;
    if (action === "daily-refresh") { await reload(isCurrent); if (isCurrent()) renderPage(); return; }
    const item = state.scheduleItems.find(i => i.docId === (action === "daily-existing" ? document.getElementById("dailyExisting").value : button.dataset.doc) && (action === "daily-existing" || i.courseId === button.dataset.course));
    const today = model([]).today;
    let body, endpoint = "/api/schedule/manage";
    if (action === "daily-add") {
      const title = document.getElementById("dailyTitle").value.trim(), courseId = document.getElementById("dailyCourse").value;
      const targetValue = document.getElementById("dailyTarget").value, goalTarget = targetValue ? Number(targetValue) : 0;
      if (!title) throw new Error(t("请填写目标。", "Enter a goal."));
      validate({ goalTarget });
      const course = courses.find(c => c.id === courseId);
      endpoint = "/api/schedule/import";
      body = { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, source: "daily-checklist", items: [{ title, kind: "EVENT", startsAt: `${today}T23:59`, courseId, course: course?.name || "", checklist: true, untimed: true, plannedDate: today, goalTarget, goalProgress: 0 }] };
    } else {
      if (!item) throw new Error(t("请选择一个任务，或刷新后重试。", "Choose a task, or refresh and try again."));
      const patch = action === "daily-toggle" ? { completed: !item.completedAt } : action === "daily-progress" ? { goalProgress: Number(button.closest(".daily-row").querySelector('input[type="number"]').value) } : { plannedDate: action === "daily-plan" ? button.closest("details").querySelector('input[type="date"]').value : today };
      if (action === "daily-plan" && !patch.plannedDate) throw new Error(t("请选择日期。", "Choose a date."));
      validate({ goalTarget: item.goalTarget || 0, ...patch });
      body = { operation: "edit", items: [{ courseId: item.courseId, docId: item.docId }], patch };
    }
    button.disabled = true;
    try {
      const result = await api(endpoint, { method: "POST", body });
      if (action === "daily-add" && !result.saved && result.duplicates) {
        throw new Error(t("这个目标已经在日程里。", "This goal is already in your schedule."));
      }
      if (isCurrent()) {
        await reload(isCurrent);
        if (isCurrent()) renderPage({ item, action });
      }
    }
    finally { button.disabled = false; }
  }
  const api = { model, isTask, hasPendingDeadline, validate, entry, panelHeader, render, handle };
  if (node) module.exports = api; else scope.StudyBridgeDailyChecklist = api;
})(typeof window !== "undefined" ? window : globalThis);
