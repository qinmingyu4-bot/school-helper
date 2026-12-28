"use strict";

window.StudyBridgeModules.scheduleUpcoming = function ({
  $, esc, features, scheduleImport, state, ui
}) {
  const upcomingTypes = { ALL: "全部类型", DDL: "DDL", LEC: "Lecture", TUT: "Tutorial", EVENT: "活动 / 会议" };
  const upcomingKey = () => "studybridge.upcomingType." + state.user.id;
  function upcomingBanner(selected) {
    if (!selected) {
      try { selected = localStorage.getItem(upcomingKey()); } catch { /* Storage unavailable. */ }
    }
    if (!Object.hasOwn(upcomingTypes, selected)) selected = "ALL";
    const [due, ...later] = features.scheduleItems.upcomingScheduleItems().filter(item =>
      selected === "ALL" || scheduleImport.kind(item.kind) === selected);
    if (!due && selected === "ALL") return ui.html`<section class="deadline-banner deadline-empty"><div><span>暂无 upcoming deadline</span><b>添加作业、考试或课程提醒后，这里会显示最近时间。</b></div></section>`;

    const details = (item) => esc([item.course, features.coreText.formatDate(item.startsAt), item.location].filter(Boolean).join(" · "));
    const countdown = item => `<span data-countdown="${esc(item.startsAt)}">${esc(features.coreText.dueText(item.startsAt))}</span> <small>${scheduleImport.kind(item.kind) === "DDL" ? ui.text("后截止") : ui.text("后开始")}</small>`;
    const rows = items => items.map(item => `
      <li><div><b>${esc(item.title)}</b><span>${details(item)}</span></div><strong>${countdown(item)}</strong></li>
    `).join("");
    const options = Object.entries(upcomingTypes).map(([value, label]) =>
      `<option value="${value}" ${selected === value ? "selected" : ""}>${ui.text(label)}</option>`).join("");
    const chevron = '<svg class="study-upcoming-chevron" aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>';
    const previous = $("studyUpcoming");
    const sameUser = previous?.dataset.owner === state.user.id;
    const open = sameUser && previous.open;
    const moreOpen = open && previous.querySelector(".study-upcoming-more")?.open;
    const typeLabel = selected === "ALL" ? "" : " · " + ui.text(upcomingTypes[selected]);
    const headline = ui.html`
      <div><span>${ui.text("最近要做")}${typeLabel}</span><b>${due ? esc(due.title) : ui.text("当前筛选下没有安排")}</b>${due ? `<p>${details(due)}</p>` : ""}</div>
      ${due ? `<strong>${countdown(due)}</strong>` : ""}
    `;

    const preview = later.slice(0, 3);
    const remaining = later.slice(3);
    return ui.html`
      <details id="studyUpcoming" class="study-upcoming" data-owner="${esc(state.user.id)}" ${open ? "open" : ""}>
        <summary class="deadline-banner study-upcoming-summary">${headline}${chevron}</summary>
        <div class="study-upcoming-panel">
          ${preview.length ? `<ul>${rows(preview)}</ul>` : ""}
          ${remaining.length ? ui.html`
            <details class="study-upcoming-more" ${moreOpen ? "open" : ""}>
              <summary><span>展开全部任务</span><span>收起其余任务</span>${chevron}</summary>
              <ul>${rows(remaining)}</ul>
            </details>
          ` : ""}
          <div class="study-upcoming-footer">
            <a href="/app?page=schedule" data-page="schedule">前往日程</a>
            <select id="studyUpcomingType" aria-label="${ui.text("日程范围")}">${options}</select>
          </div>
        </div>
      </details>
    `;
  }

  return {
    upcomingBanner, upcomingKey
  };
};
