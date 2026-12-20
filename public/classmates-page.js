(function (root, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else root.StudyBridgeClassmatesPage = create;
})(globalThis, function createClassmatesPage(deps) {
  "use strict";
  const {
    ui, state, esc, pageHeader, headerDailyEntry, profile, initials, formatDate,
    classmatePendingMessages, dmAttachments, directAttachments
  } = deps;

  function classmatesPage() {
    const classmates = state.classmates?.classmates || [];
    const requests = state.classmates?.requests || { incoming: [], outgoing: [] };
    const active = classmates.find((item) => item.id === state.activeClassmateId) || null;
    if (state.classmateChatOpen) return state.classmateProfileOpen ? classmateProfilePage(active?.peer) : classmateChatPage(active);
    return ui.html`
      ${pageHeader("CLASSMATES", ui.text("同学"), "")}
      <div class="schedule-push-entry"><button type="button" data-action="open-push-settings">${ui.text("消息通知设置")}</button></div>
      <section class="two-col classmates-layout">
        <aside class="classmates-sidebar" aria-label="同学列表">
          <h2>添加同学</h2>
          <p class="muted">当前学校：${esc(state.classmates?.school || profile().school || ui.text("未填写"))}</p>
          <div class="inline-fields">
            <input id="classmateSbId" aria-label="同学的 SB ID（区分大小写）" maxlength="8" placeholder="输入 SB ID（区分大小写）" value="${esc(deps.listDraft)}">
            <button data-action="add-classmate">发送申请</button>
          </div>
          <details class="request-box" ${deps.requestsOpen ? "open" : ""}>
            <summary>申请列表 ${(requests.incoming || []).length ? `<span class="dot"></span>` : ""}</summary>
            ${(requests.incoming || []).length ? requests.incoming.map((req) => ui.html`
              <div class="mini-row"><b>${esc(req.from?.name || ui.text("同学"))}</b><small>SB ID: ${esc(req.from?.sbId || "")}</small><button data-action="friend-accept" data-id="${esc(req.id)}">通过</button><button data-action="friend-ignore" data-id="${esc(req.id)}">忽略</button></div>
            `).join("") : ui.html`<p class="muted">还没有好友申请。</p>`}
            ${(requests.outgoing || []).length ? ui.html`<h3>已发送</h3>${requests.outgoing.map((req) => ui.html`<div class="mini-row"><b>${esc(req.to?.name || ui.text("同学"))}</b><small>等待对方通过</small></div>`).join("")}` : ""}
          </details>
          <h2>同学列表</h2>
          <div class="friend-list">
          ${classmates.length ? classmates.map((mate) => `
            <button class="friend-row ${mate.id === state.activeClassmateId ? "active" : ""}" data-action="select-classmate" data-id="${esc(mate.id)}">
              <span class="classmate-avatar" aria-hidden="true">${mate.peer?.avatarUrl ? `<img src="${esc(mate.peer.avatarUrl)}" alt="">` : esc(initials(mate.peer?.name))}</span>
              <span class="friend-info"><b>${esc(mate.peer?.name || ui.text("同学"))}</b>
              <small>SB ID: ${esc(mate.peer?.sbId || "")}</small>
              ${mate.lastMessage ? `<span class="friend-preview">${esc(mate.lastMessage.mine ? ui.text("你：") : "")}${esc(mate.lastMessage.content || "")}</span>` : ""}</span>
              ${mate.unreadCount > 0 ? ui.html`<span class="friend-unread" aria-label="${esc(mate.unreadCount)} 条未读消息">${mate.unreadCount > 99 ? "99+" : esc(mate.unreadCount)}</span>` : ""}
            </button>
          `).join("") : ui.html`<p class="muted">还没有添加同学。</p>`}
          </div>
        </aside>
      </section>
    `;
  }

  function classmateChatPage(active) {
    const pending = classmatePendingMessages.get(JSON.stringify([state.user?.id, state.activeClassmateId]));
    const messages = pending ? [...state.directMessages, pending] : state.directMessages;
    return ui.html`
      <section class="classmates-chat-view">
        <article class="chat-panel" data-chat-id="${esc(active?.id || "")}" aria-label="同学聊天">
          <header class="dm-header">
            <button class="dm-icon-button" data-action="back-classmates" title="返回同学列表" aria-label="返回同学列表"><svg aria-hidden="true"><use href="/classmates-icons.svg#back"></use></svg></button>
            ${active ? classmateProfileAvatar(active.peer) : ""}
            <div class="dm-peer"><h2>${esc(active?.peer?.name || ui.text("请选择一位同学"))}</h2>${active ? `<p>SB ID: ${esc(active.peer?.sbId || "")}${active.peer?.school ? ` · ${esc(active.peer.school)}` : ""}</p>` : ""}</div>
            ${headerDailyEntry()}
            <button class="dm-icon-button" data-action="refresh-classmates" title="刷新聊天" aria-label="刷新聊天"><svg aria-hidden="true"><use href="/classmates-icons.svg#refresh"></use></svg></button>
          </header>
          <div class="dm-list" role="log" aria-label="聊天记录">${messages.length ? messages.map((msg) => `<div class="dm-row ${msg.mine ? "mine" : ""}">${!msg.mine && active ? classmateProfileAvatar(active.peer) : ""}<div class="dm ${msg.mine ? "mine" : ""}">${!msg.mine ? `<span class="dm-sender">${esc(active?.peer?.name || ui.text("同学"))}</span>` : ""}<div class="dm-content">${esc(msg.content)}</div>${msg === pending ? pending.attachmentPreview : directAttachments.render(msg.attachments)}<small>${esc(msg.pending ? ui.text("正在发送") : formatDate(msg.createdAt))}</small></div></div>`).join("") : `<p class="empty">${state.busy ? ui.text("正在加载聊天记录…") : active ? ui.text("还没有聊天记录。先打个招呼吧。") : ui.text("选择同学后，这里会显示你们的聊天。")}</p>`}</div>
          <form class="dm-compose" data-dm-dropzone>
            <div class="dm-file-queue" aria-label="待发送附件">${dmAttachments.files().map((file, index) => {
              const preview = dmAttachments.preview(file);
              return ui.html`<div class="dm-pending-file">${preview ? ui.html`<img src="${esc(preview)}" alt="待发送图片：${esc(file.name)}">` : ui.markup('<span aria-hidden="true">文件</span>')}<span><b>${esc(file.name)}</b><small>${directAttachments.sizeLabel(file.size)}</small></span><button type="button" data-action="remove-dm-file" data-index="${index}" aria-label="移除附件：${esc(file.name)}">×</button></div>`;
            }).join("")}</div>
            <div class="dm-compose-row"><input id="dmFiles" type="file" multiple hidden><button class="dm-icon-button dm-attach" type="button" data-action="attach-dm" title="添加图片或文件" aria-label="添加图片或文件" ${active ? "" : "disabled"}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m21 11-8.5 8.5a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.9L15 6.5"/></svg></button><input id="dmInput" aria-label="聊天消息" autocomplete="off" maxlength="1200" placeholder="写消息，或添加图片、文件" value="${esc(state.directMessageDrafts[state.activeClassmateId] || "")}" ${active ? "" : "disabled"}><button class="send dm-icon-button" data-action="send-dm" type="submit" title="发送消息" aria-label="发送消息" ${active ? "" : "disabled"}><svg aria-hidden="true"><use href="/classmates-icons.svg#send"></use></svg></button></div>
            <p class="dm-send-status" role="status" aria-live="polite">可粘贴截图或拖入文件 · 单个 12 MB，合计 20 MB</p>
          </form>
        </article>
      </section>
    `;
  }

  function classmateProfileAvatar(peer) {
    const label = ui.message`查看${peer?.name || ui.text("同学")}的主页`;
    return `<button type="button" class="classmate-avatar peer-avatar-button" data-action="view-classmate-profile" title="${esc(label)}" aria-label="${esc(label)}">${peer?.avatarUrl ? `<img src="${esc(peer.avatarUrl)}" alt="">` : esc(initials(peer?.name))}</button>`;
  }

  function classmateProfilePage(peer) {
    return ui.html`
      <section class="classmates-chat-view peer-profile-page">
        <header class="dm-header">
          <button class="dm-icon-button" data-action="back-classmate-chat" title="返回聊天" aria-label="返回聊天"><svg aria-hidden="true"><use href="/classmates-icons.svg#back"></use></svg></button>
          <div class="dm-peer"><h2>${esc(peer?.name || ui.text("同学"))}的主页</h2></div>
          ${headerDailyEntry()}
        </header>
        <div class="peer-profile-body">
          <div class="peer-profile-cover">${peer?.backgroundUrl ? ui.html`<img src="${esc(peer.backgroundUrl)}" alt="${esc(peer.name)}的背景图片">` : ""}</div>
          <div class="peer-profile-info">
            <div class="peer-profile-summary">
              <span class="classmate-avatar peer-profile-avatar">${peer?.avatarUrl ? ui.html`<img src="${esc(peer.avatarUrl)}" alt="${esc(peer.name)}的头像">` : esc(initials(peer?.name))}</span>
              <div><h1>${esc(peer?.name || ui.text("同学"))}</h1><p>SB ID: ${esc(peer?.sbId || ui.text("未设置"))}</p></div>
            </div>
            <dl class="peer-profile-facts">
              <div><dt>学校</dt><dd>${esc(peer?.school || ui.text("未填写"))}</dd></div>
              <div><dt>专业</dt><dd>${esc(peer?.major || ui.text("未填写"))}</dd></div>
            </dl>
            <button class="primary" data-action="back-classmate-chat">发消息</button>
          </div>
        </div>
      </section>
    `;
  }

  return { classmatesPage };
});
