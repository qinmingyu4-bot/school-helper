"use strict";

window.StudyBridgeModules.communityFeed = function ({
  $, api, communityEditor, communityReplies, esc, features, loadPage, onAction, profile, root, runtime, setToast,
  state, ui
}) {
  const communityActions = window.StudyBridgeCommunityActions({
    api, ui, state, field: $, profile, render: (...args) => features.coreRender.render(...args), loadPage, getVisit: () => runtime.pageLoadGeneration,
    setToast, communityQuery, communityValue, editor: communityEditor, replies: communityReplies,
    updateThread: updateCommunityThread, confirm: message => confirm(message)
  });

  function communityValue() {
    return state.communityChannel === "all" ? "" : state.communitySelections[state.communityChannel] ?? profile()[state.communityChannel] ?? "";
  }

  function communityQuery() {
    const query = new URLSearchParams({ channel: state.communityChannel });
    if (state.communityChannel !== "all") query.set("value", communityValue());
    if (state.communitySearch) query.set("search", state.communitySearch);
    return query.toString();
  }

  function communityThreadHtml(postId) {
    const thread = communityReplies.thread(postId);
    const disabled = thread.loading || thread.sending;
    return ui.html`<section class="community-thread" id="community-thread-${esc(postId)}" data-community-thread="${esc(postId)}" aria-label="帖子回复" ${thread.open ? "" : "hidden"}>
      ${thread.open ? ui.html`<div class="community-thread-heading"><h5>帖子回复</h5><button type="button" data-action="community-replies-refresh" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>刷新回复</button></div>
      ${thread.nextBefore ? ui.html`<button type="button" data-action="community-replies-older" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>加载更早回复</button>` : ""}
      <div class="community-reply-list">${thread.replies.map((reply) => `<article class="community-reply"><div><b>${esc(reply.authorName)}${reply.mine ? ui.text(" · 我") : ""}</b><time datetime="${esc(reply.createdAt)}">${esc(features.coreText.formatDate(reply.createdAt))}</time></div><p>${esc(reply.content)}</p>${reply.mine || ["admin", "owner"].includes(state.user?.role) ? ui.html`<button type="button" data-action="community-reply-delete" data-id="${esc(postId)}" data-reply-id="${esc(reply.id)}" ${disabled ? "disabled" : ""}>删除回复</button>` : ""}</article>`).join("")}</div>
      ${thread.loading ? ui.html`<p role="status" class="muted">正在加载回复…</p>` : thread.loaded && !thread.replies.length ? ui.html`<p class="muted">还没有回复，来分享你的想法吧。</p>` : ""}
      ${thread.error ? `<p class="community-reply-error" role="alert">${esc(thread.error)}</p>` : ""}
      <label for="community-reply-${esc(postId)}">参与讨论</label><textarea id="community-reply-${esc(postId)}" data-community-reply="${esc(postId)}" maxlength="1600" rows="3" placeholder="写下你的回复…" ${thread.sending ? "disabled" : ""}>${esc(thread.draft)}</textarea>
      <div class="community-reply-actions"><label class="community-anonymous"><input type="checkbox" data-community-reply-anon="${esc(postId)}" ${thread.anonymous ? "checked" : ""} ${disabled ? "disabled" : ""}>匿名回复</label><small>${thread.anonymous ? ui.text("显示为匿名同学") : ui.text("显示账号姓名")}</small><button type="button" class="primary" data-action="community-reply-send" data-id="${esc(postId)}" ${disabled ? "disabled" : ""}>${thread.sending ? ui.text("发送中…") : ui.text("发送回复")}</button></div>` : ""}
    </section>`;
  }

  function updateCommunityThread(postId) {
    if (state.page !== "community") return;
    const section = document.getElementById(`community-thread-${postId}`);
    if (!section) return;
    const focused = document.activeElement;
    const restore = focused?.dataset?.communityReply === postId;
    const selection = restore ? [focused.selectionStart, focused.selectionEnd] : null;
    section.outerHTML = communityThreadHtml(postId);
    const thread = communityReplies.thread(postId);
    const toggle = root.querySelector(`[data-action="community-replies-toggle"][data-id="${CSS.escape(postId)}"]`);
    if (toggle) { toggle.setAttribute("aria-expanded", String(thread.open)); toggle.textContent = thread.open ? ui.text("收起讨论") : ui.text("回复 / 讨论"); }
    const input = document.getElementById(`community-reply-${postId}`);
    if (restore && input && !input.disabled) { input.focus({ preventScroll: true }); input.setSelectionRange(...selection); }
  }

  function updateEditedCommunityPost(post) {
    if (state.community) {
      const matches = post.channels.some((entry) => entry.key === state.community.channel?.key)
        && `${post.topic}\n${post.content}`.normalize("NFKC").toLowerCase().includes(String(state.communitySearch || "").normalize("NFKC").toLowerCase());
      state.community.posts = state.community.posts.flatMap((item) => item.id === post.id ? (matches ? [post] : []) : [item]);
    }
    if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = post;
    for (const notice of state.communityNotices?.notifications || []) if (notice.postId === post.id) notice.topic = post.topic;
    state.communityChoices = null;
    setToast(ui.text("帖子已更新，点赞和回复已保留。"));
    if (state.page === "community") {
      if (state.busy) void loadPage("community");
      else { runtime.pageLoadGeneration++; state.communityMoreLoading = false; }
    }
  }

  function communityEditHtml() {
    const draft = communityEditor.snapshot();
    if (!draft) return "";
    return ui.html`<section class="community-edit-card" aria-labelledby="communityEditTitle">
      <h3 id="communityEditTitle">编辑帖子</h3><p class="muted">修改将同步到所有选中频道，原有点赞和回复会保留。</p>
      <fieldset ${draft.saving ? "disabled" : ""}>
        <legend>发布到（可多选）</legend>
        ${["all", "school", "major"].map((type) => `<label class="community-edit-destination"><input type="checkbox" data-community-edit-channel="${type}" ${draft.channels.includes(type) ? "checked" : ""}>${ui.text(type === "all" ? "全部社区" : type === "school" ? "学校社区" : "专业社区")}</label>
          ${type !== "all" && draft.channels.includes(type) ? ui.html`<label for="communityEdit-${type}">${ui.text(type === "school" ? "学校名称" : "专业名称")}</label><input id="communityEdit-${type}" data-community-edit-value="${type}" maxlength="90" value="${esc(draft.values[type])}" placeholder="${ui.text(type === "school" ? "学校名称" : "专业名称")}">` : ""}`).join("")}
        <label for="communityEditTopic">讨论主题</label><input id="communityEditTopic" data-community-edit-field="topic" maxlength="40" value="${esc(draft.topic)}">
        <label for="communityEditContent">帖子内容</label><textarea id="communityEditContent" data-community-edit-field="content" maxlength="1600" rows="5">${esc(draft.content)}</textarea>
        <label class="community-edit-destination"><input type="checkbox" data-community-edit-anonymous ${draft.anonymous ? "checked" : ""}>匿名发布（所有频道一致）</label>
        ${draft.error ? `<p class="community-reply-error" role="alert">${esc(ui.text(draft.error))}</p>` : ""}
        <div class="community-edit-actions"><button type="button" class="primary" data-action="community-edit-save">${ui.text(draft.saving ? "保存中…" : "保存修改")}</button><button type="button" data-action="community-edit-cancel">取消编辑</button></div>
      </fieldset></section>`;
  }

  function communityPage() {
    const data = state.community;
    const posts = state.communityFocusedPost ? [state.communityFocusedPost] : data?.posts || [];
    const channel = state.communityChannel;
    const channelName = channel === "all" ? ui.text("全部社区") : communityValue() || (channel === "school" ? ui.text("请选择学校") : ui.text("请选择专业"));
    const canPost = !state.communityPosting && state.communityDraft.channels.length > 0;
    const kind = channel === "school" ? ui.text("学校") : ui.text("专业");
    const choices = [...new Set([profile()[channel], communityValue(), ...(channel === "school" ? features.accountProfile.schoolOptions() : ["Finance", "Economics", "Business", "Computer Science", "Engineering", "Nursing", "Mathematics", "Statistics", "Psychology", "Biology"]), ...(state.communityChoices?.[channel === "school" ? "schools" : "majors"] || [])].filter(Boolean))];
    const conversationIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-3 3V11.5A7.5 7.5 0 0 1 9.5 4h3a7.5 7.5 0 0 1 7.5 7.5Z"/><path d="M7 10h8M7 14h5"/></svg>`;
    return ui.html`
      ${features.coreShell.pageHeader("COMMUNITY", ui.text("社区"), ui.text("与同学交流想法，一起找到答案。"))}
      <details class="community-notifications" ${state.communityNoticesOpen ? "open" : ""}><summary>回复通知 · ${(state.communityNotices?.notifications || []).filter((notice) => !notice.read).length} 条未读（已加载）</summary>
        <p>你的帖子收到回复时，会在这里通知你。进入社区或点击刷新可获取新回复。</p>
        <button type="button" data-action="community-notifications-refresh">刷新通知</button>
        ${state.communityNoticeError ? `<p role="alert">${esc(state.communityNoticeError)}</p>` : ""}
        <div>${(state.communityNotices?.notifications || []).map((notice) => ui.html`<button type="button" class="community-notification ${notice.read ? "is-read" : ""}" data-action="community-notification-open" data-id="${esc(notice.id)}" data-post-id="${esc(notice.postId)}"><strong>${notice.read ? "" : "● "}${esc(notice.authorName)} 回复了「${esc(notice.topic || ui.text("讨论")) }」</strong><span>${esc(notice.content)}</span><time>${esc(features.coreText.formatDate(notice.createdAt))}</time></button>`).join("") || ui.html`<p class="muted">还没有回复通知。</p>`}</div>
        ${state.communityNotices?.nextBefore ? ui.html`<button type="button" data-action="community-notifications-more">加载更早通知</button>` : ""}
      </details>
      <div class="community-layout">
        <section class="community-discussions" aria-labelledby="communityFeedTitle">
          <div class="community-intro"><span class="community-kicker">一起学习 · 一起交流</span><h2>在这里，遇见同路的同学</h2><p>聊聊选课、分享经验，或把卡住你的问题交给大家。</p></div>
          <nav class="community-tabs" aria-label="社区频道">
            ${["all", "school", "major"].map((item) => `<button type="button" class="${channel === item ? "active" : ""}" aria-pressed="${channel === item}" data-action="community-channel" data-channel="${item}">${item === "all" ? ui.text("全部社区") : item === "school" ? ui.text("学校社区") : ui.text("专业社区")}</button>`).join("")}
          </nav>
          ${channel !== "all" ? ui.html`<div class="community-channel-picker"><label for="communityChannelValue">选择${kind}</label><div class="community-picker-row"><input id="communityChannelValue" list="communityChannelChoices" maxlength="90" value="${esc(communityValue())}" placeholder="选择或输入${kind}名称"><datalist id="communityChannelChoices">${choices.map((item) => `<option value="${esc(item)}"></option>`).join("")}</datalist><button type="button" data-action="community-select">查看</button></div><div class="community-picker-hint"><span>可从列表选择，也可以输入其他${kind}名称。</span>${profile()[channel] ? ui.html`<button type="button" data-action="community-default">我的${kind}</button>` : ""}</div></div>` : ""}
          <div class="community-search"><label for="communitySearchInput">搜索当前频道</label><div class="community-picker-row"><input id="communitySearchInput" type="search" maxlength="80" value="${esc(state.communitySearchDraft)}" placeholder="搜索主题或正文"><button type="button" data-action="community-search">搜索</button>${state.communitySearch ? ui.html`<button type="button" data-action="community-search-clear">清除</button>` : ""}<button type="button" data-action="community-retry">刷新</button></div></div>
          ${data?.indexing ? ui.html`<p class="community-feed-status" role="status">正在分批整理历史讨论，点击刷新可继续加载。</p>` : ""}
          ${state.communityFocusedPost ? ui.html`<button type="button" data-action="community-focus-close">返回频道列表</button>` : ""}
          <div class="community-feed-heading"><h3 id="communityFeedTitle">${state.communityFocusedPost ? ui.text("通知中的讨论") : esc(channelName)}</h3><span>已加载 ${posts.length} 条讨论</span></div>
          ${communityEditHtml()}
          <div class="community-feed">
            ${state.busy ? ui.html`<p class="community-feed-status" role="status">正在加载讨论…</p>` : state.communityError ? ui.html`<div class="community-feed-status" role="alert"><p>${esc(state.communityError)}</p><button type="button" data-action="community-retry">重新加载</button></div>` : !state.communityFocusedPost && channel !== "all" && !communityValue().trim() ? ui.html`<p class="community-feed-status">先选择或输入一个${kind}，看看大家在聊什么。</p>` : posts.length ? posts.map((post) => ui.html`
              <article class="community-post">
                <div class="community-post-meta"><span class="community-avatar" aria-hidden="true">${esc((post.authorName || ui.text("同")).slice(0, 1))}</span><div><b>${esc(post.authorName)}</b><time datetime="${esc(post.createdAt)}">${esc(features.coreText.formatDate(post.createdAt))}</time></div><span class="community-channel-badge">${esc(post.channels?.map((entry) => entry.label).join(" · ") || post.channelLabel || ui.text("全部社区"))}</span></div>
                <h4>${esc(post.topic)}</h4>
                <div class="formatted-text">${features.coreText.formatText(post.content)}</div>
                ${post.editedAt ? ui.html`<small class="community-edited">已编辑 · ${esc(features.coreText.formatDate(post.editedAt))}</small>` : ""}
                ${post.mine ? ui.html`<button type="button" class="community-edit-button" data-action="community-edit" data-id="${esc(post.id)}">编辑帖子</button>` : ""}
                <footer><button type="button" class="community-like ${post.likedByMe ? "is-liked" : ""}" aria-pressed="${Boolean(post.likedByMe)}" aria-label="${post.likedByMe ? ui.text("取消赞同") : ui.text("赞同")}" data-action="community-like" data-id="${esc(post.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H3V10h4Zm0 0 5-7c2 0 3 1 2 4l-1 3h5a2 2 0 0 1 2 2l-1 7a2 2 0 0 1-2 2H7"/></svg>赞同 <span>${post.likeCount || 0}</span></button>${post.mine || ["admin", "owner"].includes(state.user?.role) ? ui.html`<button type="button" data-action="community-delete" data-id="${esc(post.id)}">删除帖子</button>` : ""}</footer>
                <button type="button" class="community-replies-toggle" data-action="community-replies-toggle" data-id="${esc(post.id)}" aria-expanded="${communityReplies.thread(post.id).open}" aria-controls="community-thread-${esc(post.id)}">${communityReplies.thread(post.id).open ? ui.text("收起讨论") : ui.text("回复 / 讨论")}</button>
                ${communityThreadHtml(post.id)}
              </article>`).join("") : ui.html`<div class="community-empty"><span class="community-empty-icon">${conversationIcon}</span><h4>${state.communitySearch ? ui.text("这一批没有匹配的讨论") : ui.text("第一条讨论，从你开始")}</h4><p>${state.communitySearch ? ui.text("可继续加载更早内容，或换一个关键词。") : ui.text("这里还没有讨论，分享一个问题或一点经验吧。")}</p><div class="community-topic-hints"><span>选课交流</span><span>作业求助</span><span>学习搭子</span></div><button type="button" data-action="community-compose">发起第一条讨论 <span aria-hidden="true">↗</span></button></div>`}
          </div>
          ${!state.communityFocusedPost && data?.nextBefore ? `<button type="button" data-action="community-more" ${state.communityMoreLoading ? "disabled" : ""}>${state.communityMoreLoading ? ui.text("加载中…") : state.communitySearch ? ui.text("继续搜索更早讨论") : ui.text("加载更多讨论")}</button>` : ""}
        </section>
        <aside class="community-compose-column" aria-labelledby="communityComposeTitle">
          <section class="community-composer-card">
            <div class="community-compose-heading"><span>${conversationIcon}</span><div><h3 id="communityComposeTitle">发起讨论</h3><p>让交流从一个想法开始</p></div></div>
            <fieldset class="community-destinations"><legend>发布到（可多选）</legend>
              ${["all", "school", "major"].map((type) => { const value = type === "all" ? "" : state.communitySelections[type] ?? profile()[type] ?? ""; return `<label><input type="checkbox" data-community-destination="${type}" ${state.communityDraft.channels.includes(type) ? "checked" : ""} ${type !== "all" && !value ? "disabled" : ""}>${esc(type === "all" ? ui.text("全部社区") : (type === "school" ? ui.text("学校：") : ui.text("专业：")) + (value || ui.text("请先选择或填写")))}</label>`; }).join("")}
              <small>仅发布到勾选的频道；所有频道共享点赞、回复和匿名设置。</small>
            </fieldset>
            <label for="postTopic">讨论主题</label>
            <input id="postTopic" maxlength="40" value="${esc(state.communityDraft.topic)}" placeholder="例如 ECO101 / 选课建议">
            <label for="postContent">想和大家聊什么？</label>
            <textarea id="postContent" maxlength="1600" placeholder="写下你的问题，或分享一段学习经验……">${esc(state.communityDraft.content)}</textarea>
            <div class="community-compose-footer"><label class="community-anonymous"><input id="postAnon" type="checkbox" ${state.communityDraft.anonymous ? "checked" : ""}>匿名发布</label><button type="button" class="primary" data-action="community-post" ${canPost ? "" : "disabled"}>${state.communityPosting ? ui.text("发布中…") : ui.text("发布讨论")} <span aria-hidden="true">↗</span></button></div>
          </section>
          <p class="community-guidance">友善交流，尊重每一种声音。<br>分享时请留意自己和他人的隐私。</p>
        </aside>
      </div>
    `;
  }
  onAction("community-*", communityActions.run);

  return {
    communityActions, communityPage, updateCommunityThread, updateEditedCommunityPost
  };
};
