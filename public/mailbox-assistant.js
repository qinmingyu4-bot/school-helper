(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeMailbox = factory();
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const providerName = (provider) => provider === "gmail" ? "Gmail" : "Outlook";
  function createReply({ api, getUser, onChange, field, formatText, generalCourseId }) {
    const fields = ["emailOriginal", "emailGoal", "emailTone", "emailOutput"];
    let owner, emailDraft = {};
    function reset() {
      owner = undefined;
      emailDraft = {};
    }

    function capture() {
      // Existing form controls can still belong to the previous signed-in user.
      if (!owner || owner !== getUser()?.id) return;
      for (const name of fields) {
        const input = field(name);
        if (input) emailDraft[name] = input.value;
      }
    }

    function restore() {
      if (!owner || owner !== getUser()?.id) return;
      for (const name of fields) {
        const input = field(name);
        if (input && emailDraft[name] !== undefined) input.value = emailDraft[name];
      }
    }

    function html() {
      if (owner !== getUser()?.id) {
        reset();
        owner = getUser()?.id;
      }
      return ui.html`<div class="mailbox-reply-layout">
        <article class="card mailbox-compose-card">
          <header class="mailbox-panel-heading"><h2>收到的邮件</h2><p>粘贴来信，告诉我你想怎样回复。</p></header>
          <label for="emailOriginal">邮件原文</label><textarea id="emailOriginal" rows="7" placeholder="把老师、TA、学校办公室或同学发来的邮件粘贴在这里"></textarea>
          <label>你想怎么回复<textarea id="emailGoal" placeholder="例如：我想礼貌申请延期 / 确认 meeting time / 解释我会晚交"></textarea></label>
          <div class="mailbox-reply-options"><label>回复语气<select id="emailTone"><option value="专业、自然">专业、自然</option><option value="更礼貌正式">更礼貌正式</option><option value="简短直接">简短直接</option></select></label><label>输出内容<select id="emailOutput"><option value="中文解读 + 英文回复">中文解读 + 英文回复</option><option value="只要英文回复">只要英文回复</option></select></label></div>
          ${emailDraft.error ? `<p class="mailbox-card-error" role="alert">${esc(emailDraft.error)}</p>` : ""}
          <div class="mailbox-compose-actions"><button type="button" class="primary" data-action="draft-email" ${emailDraft.generating ? "disabled" : ""}>${emailDraft.generating ? ui.text("正在生成…") : ui.text("解读并生成回复")}</button><span>生成草稿后，可复制并修改。</span></div>
        </article>
        <article class="card mailbox-result-card"><header class="mailbox-result-heading"><div><h2>建议回复</h2><p>看懂邮件重点，整理合适的英文回复。</p></div><button type="button" data-action="copy-output" ${!emailDraft.output || emailDraft.generating ? "disabled" : ""}>复制回复</button></header><div id="toolOutput" class="output-box mailbox-reply-output" aria-live="polite" aria-busy="${Boolean(emailDraft.generating)}">${emailDraft.generating ? ui.markup('<div class="mailbox-reply-empty"><span class="mailbox-writing-indicator" aria-hidden="true"></span><h3>正在整理邮件和回复…</h3><p>请稍候，你的来信与回复要求会保留。</p></div>') : emailDraft.output || ui.markup('<div class="mailbox-reply-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="m16 3 5 5-9 9H7v-5z"/></svg><h3>你的回复草稿会显示在这里</h3><p>填写来信与回复意图，即可开始。</p></div>')}</div></article>
      </div>`;
    }

    async function generate() {
      if (!owner || owner !== getUser()?.id || emailDraft.generating) return;
      capture();
      const draft = emailDraft;
      if (!draft.emailOriginal?.trim()) {
        draft.error = ui.text("请先粘贴收到的邮件内容。");
        onChange();
        field("emailOriginal")?.focus();
        return;
      }
      const prompt = `请帮我处理这封邮件。\n邮件原文：${draft.emailOriginal}\n我想怎么回复：${draft.emailGoal || ""}\n语气：${draft.emailTone || ""}\n输出：${draft.emailOutput || ""}`;
      draft.generating = true;
      draft.error = "";
      onChange();
      const current = () => owner === getUser()?.id && draft === emailDraft;
      try {
        const data = await api(`/api/courses/${generalCourseId}/chat`, {
          method: "POST", body: { conversationId: "default", message: prompt, mode: "email" }
        });
        if (current()) draft.output = formatText((data.messages || []).at(-1)?.content || "");
      } catch (error) {
        if (current()) draft.error = error.message;
      } finally {
        if (current()) {
          draft.generating = false;
          onChange();
        }
      }
    }
    return { html, generate, capture, restore, reset, get generating() { return Boolean(emailDraft.generating); } };
  }

  function create(deps) {
    const { api, getUser, onChange, notice } = deps;
    const reply = createReply(deps);
    let userId = "", data = null, error = "", generation = 0, busy = false, banner = "", view = "learning";
    let reading = null, session = 0;
    const edits = new Map();
    function reset() {
      userId = "";
      data = null;
      error = banner = "";
      view = "learning";
      edits.clear();
      reply.reset();
      reading = null;
      busy = false;
      ++generation;
      ++session;
    }
    function account() {
      const id = getUser()?.id || "";
      if (id !== userId) { reset(); userId = id; }
      return id;
    }
    async function load({ before = "", isCurrent = () => true } = {}) {
      const id = account(), request = ++generation;
      reading = request;
      try {
        const next = await api(`/api/mailbox${before ? `?before=${encodeURIComponent(before)}` : ""}`);
        if (id !== getUser()?.id || request !== generation || !isCurrent()) return;
        for (const draft of next.drafts || []) {
          const retained = edits.get(draft.id);
          if (retained) draft.items.forEach((item,index) => {
            const edit=retained[index]; if (!edit || !item.candidates) return;
            const previous=edit.candidates?.find(c=>c.docId===edit.targetId), fresh=item.candidates.find(c=>c.docId===edit.targetId);
            if (previous?.version !== fresh?.version) { edit.targetId="";edit.selected=false; }
            edit.candidates=item.candidates;
          });
        }
        data = before ? { ...next, drafts: [...(data?.drafts || []), ...next.drafts.filter((draft) => !data?.drafts.some((row) => row.id === draft.id))] } : next;
        error = "";
        return true;
      } catch (failure) {
        if (id === getUser()?.id && request === generation && isCurrent()) error = failure.message;
      } finally {
        if (reading === request) reading = null;
      }
    }
    function draftEdit(draft) {
      if (!edits.has(draft.id)) edits.set(draft.id, draft.items.map((item) => ({ ...item, selected: !["update","cancel"].includes(item.changeAction) })));
      return edits.get(draft.id);
    }
    function field(item, key, label, type = "text", required = false) {
      return `<label>${label}<input data-mailbox-field="${key}" type="${type}" value="${esc(item[key])}" ${required ? "required" : ""} ${key === "title" ? 'maxlength="160"' : ""}></label>`;
    }
    function card(draft) {
      const status = { pending: ui.text("待确认"), confirmed: ui.text(draft.changes?.length ? "已确认日程变更" : "已添加到日程"), dismissed: draft.items.length ? ui.text("已忽略") : ui.text("已阅") }[draft.status] || ui.text("待确认");
      const items = draftEdit(draft);
      return `<article class="card mailbox-message" data-mailbox-draft="${esc(draft.id)}"><div class="section-title"><span class="mailbox-provider">${providerName(draft.provider)}</span><span class="mailbox-badge">${status}</span></div>
        <h3>${esc(draft.subject || ui.text("无主题"))}</h3><p class="mailbox-source">${esc(draft.sender)} · ${esc(new Date(draft.receivedAt).toLocaleString())}</p><p class="mailbox-summary">${esc(draft.summary)}</p>
        ${draft.link ? ui.html`<a class="mailbox-source-link" href="${esc(draft.link)}" target="_blank" rel="noopener noreferrer">查看原邮件 ↗</a>` : ""}
        ${draft.status === "confirmed" ? (draft.changes || []).map(change => `<p class="mailbox-summary">${esc(change.before.title)} · ${esc(change.before.startsAt)} → ${change.action === "cancel" ? ui.text("已取消") : esc(change.after.startsAt)}</p>`).join("") : ""}${draft.status === "pending" ? `<form class="mailbox-review" data-mailbox-form="${esc(draft.id)}"><p class="mailbox-review-help">${items.length ? ui.text("核对勾选事项的日期、时间和时区；确认后才会添加到日程。") : ui.text("这封邮件有学习相关通知，没有可直接添加的日程。阅读后可在此标记已阅。")}</p>
        ${items.map((item, index) => ui.html`<fieldset data-mailbox-index="${index}"><legend><label class="mailbox-check"><input type="checkbox" data-mailbox-field="selected" ${item.selected ? "checked" : ""}>事项 ${index + 1}</label></legend>
          ${["update","cancel"].includes(item.changeAction) ? `<p><strong>${ui.text(item.changeAction === "cancel" ? "取消已有日程" : "更新已有日程")}</strong></p><label>${ui.text("选择原日程并核对原时间")}<select data-mailbox-field="targetId" required><option value="">${ui.text("请选择")}</option>${(item.candidates || []).map(c => `<option value="${esc(c.docId)}" ${c.docId === item.targetId ? "selected" : ""}>${esc(c.course)} · ${esc(c.title)} · ${esc(c.startsAt)} (${esc(c.timeZone)})</option>`).join("")}</select></label>` : ""}${item.warning ? `<p class="mailbox-warning">${esc(item.warning)}</p>` : ""}<div class="mailbox-fields">
          ${field(item, "title", ui.text("标题"), "text", true)}<label>类型<select data-mailbox-field="kind">${[["DDL", ui.text("作业 / 考试")], ["EVENT", ui.text("活动 / 会议")], ["LEC", "Lecture"], ["TUT", "Tutorial"]].map(([value, label]) => `<option value="${value}" ${item.kind === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
          ${field(item, "date", ui.text("日期"), "date", item.changeAction !== "cancel")}${field(item, "time", ui.text("时间"), "time", item.changeAction !== "cancel")}${field(item, "endsAt", ui.text("结束时间（可选）"), "datetime-local")}${field(item, "timeZone", ui.text("时区"), "text", true)}${field(item, "course", ui.text("课程（可选）"))}${field(item, "location", ui.text("地点（可选）"))}</div>
          ${item.evidence ? `<blockquote class="mailbox-evidence">${esc(item.evidence)}</blockquote>` : ""}</fieldset>`).join("")}
          <p class="mailbox-card-error" role="alert"></p><div class="mailbox-actions">${items.length ? ui.html`<button class="primary" type="button" data-action="mailbox-confirm" data-id="${esc(draft.id)}" ${busy ? "disabled" : ""}>确认所选日程变更</button>` : ""}<button type="button" data-action="mailbox-dismiss" data-id="${esc(draft.id)}" ${busy ? "disabled" : ""}>${items.length ? ui.text("忽略这封邮件") : ui.text("标记已阅")}</button></div></form>` : ""}</article>`;
    }
    function html(replyHtml) {
      account();
      replyHtml ??= reply.html();
      const connections = data?.connections || [], connected = connections.filter((row) => row.connected), pending = (data?.drafts || []).filter((row) => row.status === "pending");
      const accounts = connections.length ? connections : ["gmail", "outlook"].map((provider) => ({ provider }));
      return ui.html`<section class="mailbox-assistant" aria-label="邮箱助手工作区">
        <button type="button" class="mailbox-account-strip" data-action="mailbox-settings" aria-label="邮箱绑定状态，前往邮箱授权设置" aria-describedby="mailbox-account-summary" title="在设置中管理邮箱授权"><span class="mailbox-account-label">邮箱状态</span><span class="mailbox-accounts" id="mailbox-account-summary" role="list">${accounts.map((row) => `<span class="mailbox-account" role="listitem" data-mailbox-provider="${row.provider}"><span class="mailbox-account-icon" aria-hidden="true">${row.provider === "gmail" ? "G" : "O"}</span><strong>${providerName(row.provider)}</strong><span class="mailbox-account-value" title="${esc(row.connected ? row.email : "")}">${esc(row.connected ? row.email : !data ? ui.text("读取中…") : ui.text("未绑定"))}</span>${row.connected ? `<span class="mailbox-account-state${row.reconnectRequired ? " needs-attention" : ""}">${row.reconnectRequired ? ui.text("需重新授权") : ui.text(row.analysisEnabled ? "自动分析已开启" : "自动分析已关闭")}</span>` : ""}</span>`).join("")}</span><span class="mailbox-account-open" aria-hidden="true">›</span></button>
        ${banner ? `<p class="mailbox-feedback" role="status">${esc(banner)}</p>` : ""}${error ? `<p class="mailbox-warning" role="alert">${esc(error)}</p>` : ""}
        <nav class="mailbox-sections" aria-label="邮箱助手功能"><button type="button" id="mailbox-learning-button" data-action="mailbox-view" data-view="learning" aria-pressed="${view === "learning"}" aria-controls="mailbox-learning-panel">学习通知${pending.length ? `<span class="mailbox-count">${pending.length}</span>` : ""}</button><button type="button" id="mailbox-reply-button" data-action="mailbox-view" data-view="reply" aria-pressed="${view === "reply"}" aria-controls="mailbox-reply-panel">邮件解读与回复</button></nav>
        <section id="mailbox-learning-panel" aria-labelledby="mailbox-learning-button" ${view !== "learning" ? "hidden" : ""}>
          <header class="mailbox-learning-heading"><div><h2>学习通知</h2><p>${pending.length ? ui.message`${pending.length} 封邮件待确认，核对后可加入日程。` : ui.text("从学习邮件中整理需要关注的安排。")}</p></div><div class="mailbox-actions">${connected.length ? `<button type="button" data-action="mailbox-sync" ${busy || connected.every((row) => !row.analysisEnabled || row.syncing || row.reconnectRequired) ? "disabled" : ""}>${connected.some((row) => row.syncing) ? ui.text("正在同步…") : ui.text("同步邮件")}</button>` : ""}<button type="button" data-action="mailbox-refresh" ${busy ? "disabled" : ""}>刷新通知</button></div></header>
          ${connections.filter((row) => row.connected && row.error && (row.analysisEnabled || row.reconnectRequired)).map((row) => `<p class="mailbox-warning" role="status">${providerName(row.provider)}：${esc(row.error)}</p>`).join("")}
          <div class="mailbox-messages">${(data?.drafts || []).map(card).join("")}${data && !data.drafts.length ? `<article class="card mailbox-empty"><span class="mailbox-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></span><h3>${connected.length ? ui.text("暂无学习通知") : ui.text("还没有学习通知")}</h3><p>${connected.some(row => row.analysisEnabled) ? ui.text("识别到教授通知或重要安排后，会显示在这里供你确认。") : ui.text("在设置中绑定邮箱并开启自动 AI 分析后，学习通知会显示在这里。")}</p></article>` : ""}</div>
          ${!data && !error ? ui.markup('<p class="muted" role="status">正在读取学习通知…</p>') : ""}${data?.nextBefore ? ui.markup('<button type="button" data-action="mailbox-more">读取更早邮件</button>') : ""}</section>
        <section id="mailbox-reply-panel" class="mailbox-reply" aria-labelledby="mailbox-reply-button" ${view !== "reply" ? "hidden" : ""}>${replyHtml}</section></section>`;
    }
    function input(event) {
      const el = event.target, key = el.dataset?.mailboxField;
      const id = el.closest?.("[data-mailbox-draft]")?.dataset.mailboxDraft;
      const index = Number(el.closest?.("[data-mailbox-index]")?.dataset.mailboxIndex);
      if (!key || !id || !edits.has(id) || !edits.get(id)[index]) return;
      edits.get(id)[index][key] = key === "selected" ? el.checked : el.value;
      el.closest(".mailbox-review")?.querySelector(".mailbox-card-error")?.replaceChildren();
    }
    async function action(button) {
      account();
      const action = button.dataset.action, id = userId, draft = data?.drafts.find((row) => row.id === button.dataset.id);
      if (action === "mailbox-view") {
        if (!["reply", "learning"].includes(button.dataset.view)) return;
        view = button.dataset.view; onChange(); return;
      }
      if (busy || !id) return;
      const started = session;
      busy = true;
      button.disabled = true;
      const current = () => id === getUser()?.id && started === session;
      try {
        if (action === "mailbox-refresh" || action === "mailbox-more") await load({ before: action === "mailbox-more" ? data?.nextBefore : "" });
        else if (action === "mailbox-sync") {
          const targets = data.connections.filter((row) => row.connected && row.analysisEnabled === true && !row.reconnectRequired && !row.syncing);
          const results = await Promise.allSettled(targets.map((row) => api(`/api/mailbox/${row.provider}/sync`, { method: "POST", headers: { "x-csrf-token": data.csrfToken }, body: { userId: id } })));
          if (!current()) return;
          if (!targets.length) throw new Error(ui.text("邮箱正在同步，或需要在设置中重新授权。"));
          const failures = results.filter((row) => row.status === "rejected");
          if (failures.length === results.length) throw failures[0].reason;
          banner = failures.length ? ui.text("部分邮箱已开始同步，其余邮箱请稍后重试。") : ui.text("已开始同步邮箱，学习通知会自动更新。");
          await load();
        } else if (draft && draft.status === "pending" && ["mailbox-confirm", "mailbox-dismiss"].includes(action)) {
          const items = draftEdit(draft).flatMap((item, index) => item.selected ? [{ index, title: item.title, kind: item.kind, course: item.course, startsAt: item.date && item.time ? `${item.date}T${item.time}` : "", endsAt: item.endsAt,
            timeZone: item.timeZone, location: item.location, notes: item.notes, ...(["update","cancel"].includes(item.changeAction) ? {targetId:item.targetId,targetVersion:item.candidates?.find(c => c.docId === item.targetId)?.version} : {}) }] : []);
          if (action === "mailbox-confirm") {
            if (!items.length) throw new Error(ui.text("请至少选择一个事项。"));
            const form = button.closest("form");
            for (const fieldset of form.querySelectorAll("fieldset")) if (fieldset.querySelector('[data-mailbox-field="selected"]').checked) {
              for (const input of fieldset.querySelectorAll("input, select")) if (!input.reportValidity()) return;
            }
          }
          const result = await api(`/api/mailbox/drafts/${encodeURIComponent(draft.id)}/resolve`, { method: "POST", headers: { "x-csrf-token": data.csrfToken },
            body: { userId: id, generation: draft.generation, action: action === "mailbox-confirm" ? "confirm" : "dismiss", ...(action === "mailbox-confirm" ? { items } : {}) } });
          if (!current()) return;
          // A poll or an earlier page load may still contain the unresolved row.
          ++generation;
          reading = null;
          data.drafts = data.drafts.map((row) => row.id === draft.id ? result.draft : row);
          edits.delete(draft.id);
          banner = action === "mailbox-confirm" && result.changed ? ui.text("所选日程变更已保存。") : action === "mailbox-confirm" ? ui.message`已添加 ${result.saved} 项到日程${result.duplicates ? ui.message`，跳过 ${result.duplicates} 项重复安排` : ""}。` : ui.text("已处理这封邮件。");
          notice(banner);
        }
      } catch (failure) {
        if (!current()) return;
        const local = button.closest("form")?.querySelector(".mailbox-card-error");
        if (local) { local.textContent = failure.message; return; }
        error = failure.message;
      } finally { if (current()) { busy = false; button.disabled = false; } }
      if (current()) onChange();
    }
    return { html, load, input, action, reply, reset, setBanner(value, { showInbox = false } = {}) { account(); banner = value; if (showInbox) view = "learning"; },
      disconnected(provider) {
        account(); ++generation; ++session; busy = false; reading = null;
        for (const draft of data?.drafts || []) if (draft.provider === provider) edits.delete(draft.id);
        if (data) data = { ...data, drafts: data.drafts.filter((draft) => draft.provider !== provider), connections: data.connections.map((row) => row.provider === provider ? { ...row, connected: false, email: "", error: "", reconnectRequired: false, syncing: false } : row) };
        banner = ui.text("邮箱已解除绑定，提取记录已清除。已确认的日程保留。");
        onChange();
      },
      async poll() {
        account(); if (busy || reading !== null || (data?.drafts.length || 0) > 20 || !data?.connections.some((row) => row.connected)) return;
        const previous = JSON.stringify(data);
        if (await load() && JSON.stringify(data) !== previous) onChange();
      } };
  }
  return { create, providerName };
});
