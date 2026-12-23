"use strict";

window.StudyBridgeModules.mailboxView = function ({
  emailDraft, esc, features, mailboxView, ui
}) {
  function emailPage() {
    const reply = ui.html`<div class="mailbox-reply-layout">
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
    return `${features.coreShell.pageHeader("EMAIL ASSISTANT", ui.text("邮箱助手"), ui.text("读懂来信，写好回复，跟进重要安排。"))}${mailboxView.html(reply)}`;
  }

  return {
    emailPage
  };
};
