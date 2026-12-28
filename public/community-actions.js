(function (scope, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else scope.StudyBridgeCommunityActions = create;
})(globalThis, function createCommunityActions(deps) {
  "use strict";
  const { api, ui, state, field, profile, render, loadPage, getVisit, setToast,
    communityQuery, communityValue, editor, replies, updateThread, confirm } = deps;
  const blankDraft = (channels = ["all"]) => ({ topic: "", content: "", anonymous: false, channels });
  let owner, pending, reads;
  let edit = 0, focus = 0, noticeList = 0;

  function reset() {
    owner = state.user?.id;
    pending = new Set();
    reads = new Map();
    Object.assign(state, {
      communityChannel: "all", communitySelections: { school: null, major: null },
      communityChoices: null, communitySearch: "", communitySearchDraft: "",
      communityNotices: null, communityNoticeError: "", communityNoticesOpen: false,
      communityDraft: blankDraft(), communityPosting: false
    });
  }
  reset();

  function begin(fromCommunity) {
    if (owner !== state.user?.id) reset();
    if (!fromCommunity) reads.clear();
    state.community = null;
    state.communityError = "";
    state.communityFocusedPost = null;
    state.communityMoreLoading = false;
  }

  // A fast second channel choice can reuse a pending lookup. Do not cache
  // failures or share results between accounts or distinct visits.
  function lookup(url) {
    const cache = reads;
    if (!cache.has(url)) {
      const work = api(url).finally(() => { if (cache.get(url) === work) cache.delete(url); });
      cache.set(url, work);
    }
    return cache.get(url);
  }

  async function loadNotices(current, before) {
    const token = ++noticeList;
    try {
      const result = await lookup("/api/community/notifications" + (before ? "?before=" + encodeURIComponent(before) : ""));
      if (!current() || token !== noticeList) return;
      const existing = state.communityNotices?.notifications || [];
      // Read receipts are monotonic. A slower refresh cannot undo a newer PATCH.
      const read = new Set(existing.filter(item => item.read).map(item => item.id));
      const notices = new Map(before ? existing.map(item => [item.id, item]) : []);
      for (const item of result.notifications) notices.set(item.id, read.has(item.id) ? { ...item, read: true } : item);
      state.communityNotices = { ...result, notifications: [...notices.values()] };
      state.communityNoticeError = "";
    } catch (error) {
      if (current() && token === noticeList) state.communityNoticeError = error.message;
    }
  }

  async function load(current, reuseNotices) {
    const selected = state.communityChannel === "all" || Boolean(communityValue().trim());
    // Reuse settled notices for local filters. A refresh already under way
    // must be adopted by the next channel so a slower old list cannot win.
    const settled = state.communityNotices && !state.communityNoticeError && !reads.has("/api/community/notifications");
    const [feed, choices] = await Promise.all([
      selected ? api("/api/community?" + communityQuery()) : null,
      state.communityChoices || lookup("/api/community/channels").catch(() => null),
      reuseNotices && settled ? null : loadNotices(current)
    ]);
    if (!current()) return;
    state.community = feed;
    state.communityChoices = choices;
  }

  async function more(current) {
    if (state.communityMoreLoading || !state.community?.nextBefore) return;
    const before = state.community.nextBefore;
    state.communityMoreLoading = true;
    render();
    try {
      const data = await api(`/api/community?${communityQuery()}&before=${encodeURIComponent(before)}`);
      if (!current()) return;
      const posts = new Map(state.community.posts.map(item => [item.id, item]));
      for (const post of data.posts) if (!posts.has(post.id)) posts.set(post.id, post);
      state.community = { ...data, posts: [...posts.values()] };
    } finally {
      if (current()) { state.communityMoreLoading = false; render(); }
    }
  }

  async function publish(current, sameAccount) {
    if (state.communityPosting || !state.communityDraft.channels.length) return;
    const draft = state.communityDraft, original = JSON.stringify(draft);
    const channels = draft.channels.map(type => ({ type, ...(type === "all" ? {} : { value: state.communitySelections[type] ?? profile()[type] ?? "" }) }));
    state.communityPosting = true;
    render();
    try {
      await api("/api/community/posts", { method: "POST", body: {
        channels, topic: draft.topic || "问问题", content: draft.content, anonymous: draft.anonymous
      } });
      if (!sameAccount()) return;
      if (JSON.stringify(state.communityDraft) === original) state.communityDraft = blankDraft(draft.channels.slice());
      state.communityChoices = null;
      if (!current()) return;
      setToast(ui.text("讨论已发布到所选频道。"));
      await loadPage("community");
    } finally {
      if (sameAccount()) {
        state.communityPosting = false;
        if (state.page === "community") render();
      }
    }
  }

  async function startEdit(id, current) {
    const draft = editor.snapshot();
    if (draft?.saving || (draft && !confirm(ui.text("放弃当前未保存的编辑，打开这条帖子？")))) return;
    const token = ++edit;
    const result = await api("/api/community/posts/" + encodeURIComponent(id));
    if (!current() || token !== edit || result.post?.id !== id) return;
    editor.start(result.post);
    field("communityEditTitle")?.scrollIntoView({ behavior: "smooth", block: "center" });
    field("communityEditContent")?.focus({ preventScroll: true });
  }

  async function openNotice(id, postId, current) {
    const notice = () => state.communityNotices?.notifications.find(item => item.id === id && item.postId === postId);
    if (!notice()) return;
    const token = ++focus;
    const active = () => current() && token === focus;
    const result = await api("/api/community/posts/" + encodeURIComponent(postId));
    if (!active() || !notice() || result.post?.id !== postId) return;
    if (!notice().read) {
      await api(`/api/community/notifications/${encodeURIComponent(id)}/read`, { method: "PATCH" });
      if (!current()) return;
      const saved = notice();
      if (saved) saved.read = true;
    }
    if (!active()) return;
    state.communityFocusedPost = result.post;
    replies.thread(postId).open = true;
    render();
    await replies.load(postId);
    if (active()) field("community-thread-" + postId)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function changePost(id, remove, sameAccount) {
    const post = state.communityFocusedPost?.id === id ? state.communityFocusedPost : state.community?.posts.find(item => item.id === id);
    if (!post) return;
    if (remove) {
      if (!confirm(ui.text("删除这条帖子？它将从所有发布频道移除，回复也将无法访问。"))) return;
      await api("/api/community/posts/" + encodeURIComponent(id), { method: "DELETE" });
      if (!sameAccount()) return;
      if (state.community) state.community.posts = state.community.posts.filter(item => item.id !== id);
      if (state.communityFocusedPost?.id === id) state.communityFocusedPost = null;
      if (state.communityNotices) state.communityNotices.notifications = state.communityNotices.notifications.filter(item => item.postId !== id);
      noticeList++;
    } else {
      const channel = post.channels.find(entry => entry.type === state.communityChannel && (entry.type === "all" || entry.label === communityValue())) || post.channels[0];
      const query = new URLSearchParams({ channel: channel.type });
      if (channel.type !== "all") query.set("value", channel.label);
      const result = await api(`/api/community/posts/${encodeURIComponent(id)}/like?${query}`, { method: "PATCH", body: { liked: !post.likedByMe } });
      if (!sameAccount() || result.post?.id !== id) return;
      // Only the accepted reaction belongs to this request. Text and channels
      // can have been edited after the like was sent.
      const apply = item => item.id !== id ? item : { ...item, likedByMe: result.post.likedByMe, likeCount: result.post.likeCount };
      if (state.community) state.community.posts = state.community.posts.map(apply);
      if (state.communityFocusedPost) state.communityFocusedPost = apply(state.communityFocusedPost);
    }
    if (state.page === "community") render();
  }

  async function run(button) {
    const { action, id, postId, channel, replyId } = button.dataset;
    if (!owner || state.user?.id !== owner || state.page !== "community" || button.isConnected === false || button.disabled) return;
    const visit = getVisit(), jobs = pending;
    const sameAccount = () => jobs === pending && state.user?.id === owner;
    const current = () => sameAccount() && state.page === "community" && getVisit() === visit;
    const key = action + ":" + (id || "");
    const lock = ["community-like", "community-delete", "community-edit", "community-notification-open",
      "community-notifications-refresh", "community-notifications-more"].includes(action);
    if (lock) {
      if (jobs.has(key)) return;
      jobs.add(key);
      button.disabled = true;
    }
    try {
      switch (action) {
        case "community-compose":
          field("postTopic")?.focus();
          field("postTopic")?.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        case "community-select":
        case "community-default": {
          const value = action === "community-default" ? profile()[state.communityChannel] : field("communityChannelValue")?.value.trim();
          if (!value) throw new Error(ui.text("请先选择或输入频道名称。"));
          state.communitySelections[state.communityChannel] = value;
          break;
        }
        case "community-retry": return await loadPage("community");
        case "community-channel": state.communityChannel = channel || "all"; break;
        case "community-search":
        case "community-search-clear":
          state.communitySearch = action === "community-search-clear" ? "" : state.communitySearchDraft.trim();
          state.communitySearchDraft = state.communitySearch;
          break;
        case "community-more": return await more(current);
        case "community-edit": return await startEdit(id, current);
        case "community-edit-save": edit++; return await editor.save();
        case "community-edit-cancel": edit++; return editor.cancel();
        case "community-post": return await publish(current, sameAccount);
        case "community-replies-toggle": {
          const thread = replies.thread(id);
          thread.open = !thread.open;
          updateThread(id);
          if (thread.open && !thread.loaded) await replies.load(id);
          return;
        }
        case "community-replies-refresh":
        case "community-replies-older": return await replies.load(id, action === "community-replies-older");
        case "community-reply-send": return await replies.send(id);
        case "community-reply-delete": if (confirm(ui.text("删除这条回复？"))) await replies.remove(id, replyId); return;
        case "community-focus-close": focus++; state.communityFocusedPost = null; render(); return;
        case "community-notification-open": return await openNotice(id, postId, current);
        case "community-notifications-refresh":
        case "community-notifications-more": {
          const before = action === "community-notifications-more" ? state.communityNotices?.nextBefore : "";
          if (action === "community-notifications-more" && !before) return;
          await loadNotices(current, before);
          if (current()) render();
          return;
        }
        case "community-like":
        case "community-delete": return await changePost(id, action === "community-delete", sameAccount);
        default: return;
      }
      await loadPage("community", {reuseCommunityNotices:true});
    } catch (error) {
      if (current()) throw error;
    } finally {
      if (lock) { jobs.delete(key); button.disabled = false; }
    }
  }

  return { begin, load, run };
});
