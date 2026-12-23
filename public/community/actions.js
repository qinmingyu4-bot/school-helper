"use strict";

window.StudyBridgeModules.communityActions = function ({
  $, api, communityEditor, communityMutations, communityReplies, features, loadPage, onAction, profile,
  runtime, setToast, state, ui
}) {
  onAction("community-compose", async (button) => {
    $("postTopic")?.focus();
    $("postTopic")?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  });

  onAction(["community-select", "community-default"], async (button, action) => {
    const value = action === "community-default" ? profile()[state.communityChannel] : $("communityChannelValue")?.value.trim();
    if (!value) throw new Error(ui.text("请先选择或输入频道名称。"));
    state.communitySelections[state.communityChannel] = value;
    await loadPage("community");
    return;
  });

  onAction("community-retry", async (button) => {
    await loadPage("community");
    return;
  });

  onAction("community-channel", async (button) => {
    state.communityChannel = button.dataset.channel || "all";
    await loadPage("community");
    return;
  });

  onAction(["community-search", "community-search-clear"], async (button, action) => {
    state.communitySearch = action === "community-search-clear" ? "" : state.communitySearchDraft.trim();
    state.communitySearchDraft = state.communitySearch;
    await loadPage("community"); return;
  });

  onAction("community-more", async (button) => {
    if (state.communityMoreLoading || !state.community?.nextBefore) return;
    const generation = runtime.pageLoadGeneration, query = features.communityView.communityQuery(), userId = state.user.id;
    const before = state.community.nextBefore;
    state.communityMoreLoading = true; features.coreRender.render();
    try {
      const data = await api(`/api/community?${query}&before=${encodeURIComponent(before)}`);
      if (state.user?.id !== userId || generation !== runtime.pageLoadGeneration || state.page !== "community") return;
      state.community = { ...data, posts: [...new Map([...state.community.posts, ...data.posts].map((post) => [post.id, post])).values()] };
    } finally { if (generation === runtime.pageLoadGeneration) { state.communityMoreLoading = false; features.coreRender.render(); } }
    return;
  });

  onAction("community-edit", async (button) => {
    const draft = communityEditor.snapshot();
    if (draft?.saving || (draft && !confirm(ui.text("放弃当前未保存的编辑，打开这条帖子？")))) return;
    const userId = state.user.id, pageGeneration = runtime.pageLoadGeneration, generation = ++runtime.communityEditOpenGeneration;
    button.disabled = true;
    try {
      const result = await api(`/api/community/posts/${encodeURIComponent(button.dataset.id)}`);
      if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== runtime.pageLoadGeneration || generation !== runtime.communityEditOpenGeneration) return;
      communityEditor.start(result.post);
      $("communityEditTitle")?.scrollIntoView({ behavior: "smooth", block: "center" });
      $("communityEditContent")?.focus({ preventScroll: true });
    } finally { button.disabled = false; }
    return;
  });

  onAction("community-edit-save", async (button) => {
    runtime.communityEditOpenGeneration++; await communityEditor.save(); return;
  });

  onAction("community-edit-cancel", async (button) => {
    runtime.communityEditOpenGeneration++; communityEditor.cancel(); return;
  });

  onAction("community-post", async (button) => {
    if (state.communityPosting || !state.communityDraft.channels.length) return;
    const userId = state.user.id, draft = JSON.stringify(state.communityDraft);
    const channels = state.communityDraft.channels.map((type) => ({ type, ...(type === "all" ? {} : { value: state.communitySelections[type] ?? profile()[type] ?? "" }) }));
    state.communityPosting = true; features.coreRender.render();
    try {
      await api("/api/community/posts", { method: "POST", body: { channels, topic: state.communityDraft.topic || "问问题", content: state.communityDraft.content, anonymous: state.communityDraft.anonymous } });
      if (state.user?.id !== userId) return;
      if (JSON.stringify(state.communityDraft) === draft) state.communityDraft = { topic: "", content: "", anonymous: false, channels: state.communityDraft.channels.slice() };
      state.communityChoices = null;
      setToast(ui.text("讨论已发布到所选频道。"));
      if (state.page === "community") await loadPage("community");
    } finally { state.communityPosting = false; if (state.page === "community") features.coreRender.render(); }
    return;
  });

  onAction("community-replies-toggle", async (button) => {
    const thread = communityReplies.thread(button.dataset.id);
    thread.open = !thread.open;
    features.communityView.updateCommunityThread(button.dataset.id);
    if (thread.open && !thread.loaded) await communityReplies.load(button.dataset.id);
    return;
  });

  onAction(["community-replies-refresh", "community-replies-older"], async (button, action) => {
    await communityReplies.load(button.dataset.id, action === "community-replies-older"); return;
  });

  onAction("community-reply-send", async (button) => {
    await communityReplies.send(button.dataset.id); return;
  });

  onAction("community-reply-delete", async (button) => {
    if (confirm(ui.text("删除这条回复？"))) await communityReplies.remove(button.dataset.id, button.dataset.replyId);
    return;
  });

  onAction("community-focus-close", async (button) => {
    state.communityFocusedPost = null; features.coreRender.render(); return;
  });

  onAction(["community-notifications-refresh", "community-notifications-more", "community-notification-open", "community-like", "community-delete"], async (button, action) => {
    const userId = state.user.id, pageGeneration = runtime.pageLoadGeneration, mutation = `${userId}:${action}:${button.dataset.id || ""}`;
    if (communityMutations.has(mutation)) return;
    communityMutations.add(mutation); button.disabled = true;
    try {
      if (action === "community-like" || action === "community-delete") {
        const post = state.communityFocusedPost?.id === button.dataset.id ? state.communityFocusedPost : state.community?.posts.find((post) => post.id === button.dataset.id);
        if (!post) return;
        if (action === "community-delete") {
          if (!confirm(ui.text("删除这条帖子？它将从所有发布频道移除，回复也将无法访问。"))) return;
          await api(`/api/community/posts/${post.id}`, { method: "DELETE" });
          if (state.user?.id !== userId) return;
          if (state.community) state.community.posts = state.community.posts.filter((item) => item.id !== post.id);
          if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = null;
          if (state.communityNotices) state.communityNotices.notifications = state.communityNotices.notifications.filter((notice) => notice.postId !== post.id);
        } else {
          const channel = post.channels.find((entry) => entry.type === state.communityChannel && (entry.type === "all" || entry.label === features.communityView.communityValue())) || post.channels[0];
          const query = new URLSearchParams({ channel: channel.type });
          if (channel.type !== "all") query.set("value", channel.label);
          const result = await api(`/api/community/posts/${post.id}/like?${query}`, { method: "PATCH", body: { liked: !post.likedByMe } });
          if (state.user?.id !== userId) return;
          if (state.community) state.community.posts = state.community.posts.map((item) => item.id === post.id ? result.post : item);
          if (state.communityFocusedPost?.id === post.id) state.communityFocusedPost = result.post;
        }
      } else if (action === "community-notification-open") {
        const result = await api(`/api/community/posts/${button.dataset.postId}`);
        await api(`/api/community/notifications/${encodeURIComponent(button.dataset.id)}/read`, { method: "PATCH" });
        if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== runtime.pageLoadGeneration) return;
        const notice = state.communityNotices?.notifications.find((item) => item.id === button.dataset.id);
        if (notice) notice.read = true;
        state.communityFocusedPost = result.post;
        communityReplies.thread(result.post.id).open = true;
        features.coreRender.render();
        await communityReplies.load(result.post.id);
        document.getElementById(`community-thread-${result.post.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      } else {
        const before = action === "community-notifications-more" ? state.communityNotices?.nextBefore : "";
        if (action === "community-notifications-more" && !before) return;
        const result = await api(`/api/community/notifications${before ? `?before=${encodeURIComponent(before)}` : ""}`);
        if (state.user?.id !== userId || state.page !== "community" || pageGeneration !== runtime.pageLoadGeneration) return;
        state.communityNotices = { ...result, notifications: before ? [...new Map([...state.communityNotices.notifications, ...result.notifications].map((notice) => [notice.id, notice])).values()] : result.notifications };
        state.communityNoticeError = "";
      }
      if (state.page === "community") features.coreRender.render();
    } finally { communityMutations.delete(mutation); button.disabled = false; }
    return;
  });
};
