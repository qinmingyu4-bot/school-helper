"use strict";
const { randomUUID } = require("node:crypto");
const { createId } = require("./security");

function communitySchoolKey(school) {
  return String(school || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

function communityChannelForUser(user, requestedType = "all", requestedValue) {
  const channelType = String(requestedType || "all").toLowerCase();
  if (channelType === "school" || channelType === "major") {
    const value = requestedValue == null ? user.profile?.[channelType] || "" : requestedValue;
    const key = typeof value === "string" && value.trim().length <= 90 && communitySchoolKey(value);
    if (!key) {
      const message = channelType === "school" ? "请选择或输入有效的学校名称（最多 90 字）。" : "请选择或输入有效的专业名称（最多 90 字）。";
      throw Object.assign(new Error(message), { statusCode: 400 });
    }
    return { type: channelType, label: value.trim(), key: `${channelType}:${key}` };
  }
  return { type: "all", label: "全部社区", key: "all" };
}

function communityPublishChannels(user, selected) {
  if (!Array.isArray(selected) || !selected.length || selected.length > 3) throw new Error("请选择 1–3 个发布频道。");
  const result = selected.map((entry) => {
    if (!entry || !["all", "school", "major"].includes(entry.type)) throw new Error("发布频道无效。");
    return communityChannelForUser(user, entry.type, entry.value);
  });
  if (new Set(result.map((entry) => entry.type)).size !== result.length) throw new Error("每种频道只能选择一次。");
  return result;
}

function communityBefore(url, prefix = "POST#") {
  const before = url.searchParams.get("before") || "";
  if (!before) return "";
  const rightKind = prefix ? before.startsWith(prefix) : /^\d/.test(before);
  if (before.length > 240 || !rightKind || !/^(POST#|NOTICE#)?\d{4}-\d{2}-\d{2}T[^#]+#[\w~:.\-]+$/.test(before)) {
    throw Object.assign(new Error("分页参数无效。"), { statusCode: 400 });
  }
  return before;
}

function decodeId(encoded) {
  try { return decodeURIComponent(encoded); }
  catch { throw Object.assign(new Error("编号格式无效。"), { statusCode: 400 }); }
}

function postChanges(user, body) {
  const changes = {};
  if (body.channels !== undefined) changes.channels = communityPublishChannels(user, body.channels);
  if (body.content !== undefined) {
    if (typeof body.content !== "string" || body.content.trim().length < 3 || body.content.trim().length > 1600) throw new Error("正文须为 3–1600 字。");
    changes.content = body.content.trim();
  }
  if (body.topic !== undefined) {
    if (typeof body.topic !== "string" || body.topic.trim().length > 40) throw new Error("主题最多 40 字。");
    changes.topic = body.topic.trim() || "问问题";
  }
  if (body.anonymous !== undefined) {
    if (typeof body.anonymous !== "boolean") throw new Error("匿名设置无效。");
    changes.anonymous = body.anonymous;
  }
  if (!Object.keys(changes).length) throw new Error("请提供要修改的内容或频道。");
  if (!Number.isSafeInteger(body.editRevision) || body.editRevision < 0) throw new Error("请重新打开帖子编辑后再保存。");
  return changes;
}

function createCommunityApi({ db, requireUser, readJson, sendJson, sendError }) {
  function publicCommunityPost(post, viewer) {
    const likes = Array.isArray(post.likes) ? post.likes : [];
    const channels = db.communityPostChannels(post);
    return {
      id: post.id, channels, channelType: channels[0].type, channelKey: channels[0].key, channelLabel: channels[0].label,
      topic: post.topic || "问问题", content: post.content || "", anonymous: post.anonymous === true,
      authorName: post.anonymous ? "匿名同学" : post.authorName || "同学", mine: post.userId === viewer.id,
      createdAt: post.createdAt, updatedAt: post.updatedAt, editedAt: post.editedAt || null, editRevision: post.editRevision || 0,
      likeCount: likes.length, likedByMe: likes.includes(viewer.id)
    };
  }

  return async function handleCommunity(req, res, url, method) {
    if (url.pathname === "/api/community/channels" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await db.listCommunityChannels());
    }

    if (url.pathname === "/api/community" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      const channel = communityChannelForUser(user, url.searchParams.get("channel"), url.searchParams.get("value"));
      const search = (url.searchParams.get("search") || "").trim();
      if (search.length > 80) return sendError(res, 400, "搜索词最多 80 字。");
      const result = await db.listCommunityPage(channel.key, { before: communityBefore(url), search });
      return sendJson(res, 200, { channel, ...result, posts: result.posts.map((post) => publicCommunityPost(post, user)) });
    }

    if (url.pathname === "/api/community/posts" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      let selected;
      try {
        if (body.channels !== undefined) {
          selected = communityPublishChannels(user, body.channels);
        } else {
          // Old clients retain the aggregate-feed behavior until their assets refresh.
          const channel = communityChannelForUser(user, body.channel || "all", body.channelValue);
          selected = channel.type === "all" ? [channel] : [channel, communityChannelForUser(user, "all")];
        }
      } catch (error) { return sendError(res, 400, error.message); }
      const content = typeof body.content === "string" ? body.content.trim() : "";
      const topic = typeof body.topic === "string" ? body.topic.trim() : "问问题";
      if (content.length < 3 || content.length > 1600 || topic.length > 40) return sendError(res, 400, "正文须为 3–1600 字，主题最多 40 字。");
      const first = selected[0];
      const post = await db.createCommunityPost({ id: createId("post"), channels: selected, channelType: first.type,
        channelKey: first.key, channelLabel: first.label, topic, content, anonymous: body.anonymous === true,
        userId: user.id, authorName: user.name });
      return sendJson(res, 201, { post: publicCommunityPost(post, user) });
    }

    const communityPostMatch = url.pathname.match(/^\/api\/community\/posts\/([^/]+)$/);
    if (communityPostMatch && ["GET", "PATCH", "DELETE"].includes(method)) {
      const user = await requireUser(req, res);
      if (!user) return;
      if (method === "PATCH") {
        const existing = await db.getCommunityPost(communityPostMatch[1]);
        if (!existing) return sendError(res, 404, "帖子不存在或已删除。");
        if (existing.userId !== user.id) return sendError(res, 403, "只能编辑自己发布的帖子。");
        const body = await readJson(req);
        let changes;
        try { changes = postChanges(user, body); }
        catch (error) { return sendError(res, 400, error.message); }
        const post = await db.editCommunityPost(communityPostMatch[1], user.id, changes, body.editRevision, existing);
        if (!post) return sendError(res, 404, "帖子不存在或已删除。");
        return sendJson(res, 200, { post: publicCommunityPost(post, user) });
      }
      const post = method === "DELETE" ? await db.deleteCommunityPost(communityPostMatch[1], user.id, user.role === "admin") : await db.getCommunityPost(communityPostMatch[1]);
      if (!post) return sendError(res, 404, "帖子不存在或已删除。");
      return sendJson(res, 200, method === "DELETE" ? { deleted: true } : { post: publicCommunityPost(post, user) });
    }

    const communityReplyDelete = url.pathname.match(/^\/api\/community\/posts\/([^/]+)\/replies\/([^/]+)$/);
    if (communityReplyDelete && method === "DELETE") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (!await db.getCommunityPost(communityReplyDelete[1])) return sendError(res, 404, "帖子不存在。");
      await db.deleteCommunityReply(communityReplyDelete[1], decodeId(communityReplyDelete[2]), user.id, user.role === "admin", url.searchParams.get("createdAt") || "");
      return sendJson(res, 200, { deleted: true });
    }

    const communityRepliesMatch = url.pathname.match(/^\/api\/community\/posts\/([^/]+)\/replies$/);
    if (communityRepliesMatch && (method === "GET" || method === "POST")) {
      const user = await requireUser(req, res);
      if (!user) return;
      const postId = communityRepliesMatch[1];
      const post = await db.getCommunityPost(postId);
      if (!post) return sendError(res, 404, "帖子不存在。");
      const publicReply = (reply) => ({ id: reply.id, postId: reply.postId, content: reply.content, anonymous: reply.anonymous === true,
        authorName: reply.anonymous ? "匿名同学" : reply.authorName, createdAt: reply.createdAt, mine: reply.userId === user.id });
      if (method === "GET") {
        const result = await db.listCommunityReplies(postId, communityBefore(url, ""));
        return sendJson(res, 200, { replies: result.replies.map(publicReply), nextBefore: result.nextBefore });
      }
      const body = await readJson(req);
      const content = typeof body.content === "string" ? body.content.trim() : "";
      if (!content || content.length > 1600) return sendError(res, 400, "回复内容须为 1–1600 字。");
      const createdAt = new Date().toISOString();
      const reply = await db.createCommunityReply({ id: `${createdAt}~${randomUUID()}`, postId, content, createdAt,
        anonymous: body.anonymous === true, userId: user.id, authorName: user.name }, post);
      return sendJson(res, 201, { reply: publicReply(reply) });
    }

    if (url.pathname === "/api/community/notifications" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await db.listCommunityNotifications(user.id, communityBefore(url, "NOTICE#")));
    }
    const communityNoticeMatch = url.pathname.match(/^\/api\/community\/notifications\/([^/]+)\/read$/);
    if (communityNoticeMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      await db.readCommunityNotification(user.id, decodeId(communityNoticeMatch[1]));
      return sendJson(res, 200, { read: true });
    }

    const openCommunityLikeMatch = url.pathname.match(/^\/api\/community\/posts\/([^/]+)\/like$/);
    if (openCommunityLikeMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      const channel = communityChannelForUser(user, url.searchParams.get("channel"), url.searchParams.get("value"));
      const body = await readJson(req);
      if (body.liked !== undefined && typeof body.liked !== "boolean") return sendError(res, 400, "点赞状态无效。");
      const post = await db.toggleCommunityPostLike(channel.key, openCommunityLikeMatch[1], user.id, body.liked);
      if (!post) return sendError(res, 404, "帖子不存在。");
      return sendJson(res, 200, { post: publicCommunityPost(post, user) });
    }

    // Legacy clients expect a bare schoolKey in the response. Always use
    // the qualified key for lookups, even if the school is called "All".
    const schoolLike = method === "PATCH" && url.pathname.match(/^\/api\/community\/school\/posts\/([^/]+)\/like$/);
    if (schoolLike || (method === "GET" && url.pathname === "/api/community/school") ||
        (method === "POST" && url.pathname === "/api/community/school/posts")) {
      const user = await requireUser(req, res);
      if (!user) return;
      const school = String(user.profile?.school || "").trim();
      const schoolKey = communitySchoolKey(school);
      if (!schoolKey) return sendError(res, 400, "Please fill in your school in Profile first.");
      const channelKey = `school:${schoolKey}`;
      if (schoolLike) {
        const post = await db.toggleCommunityPostLike(channelKey, schoolLike[1], user.id);
        if (!post) return sendError(res, 404, "Community post not found.");
        return sendJson(res, 200, { post: publicCommunityPost(post, user) });
      }
      if (method === "GET") {
        const posts = await db.listCommunityPosts(channelKey);
        return sendJson(res, 200, {
          school,
          schoolKey,
          posts: posts.map((post) => publicCommunityPost(post, user))
        });
      }
      const body = await readJson(req);
      const content = String(body.content || "").trim().slice(0, 1600);
      const topic = String(body.topic || "问问题").trim().slice(0, 40);
      if (content.length < 3) return sendError(res, 400, "Post content is too short.");
      const post = await db.createCommunityPost({
        id: createId("post"),
        school,
        schoolKey,
        topic,
        content,
        anonymous: body.anonymous === true,
        userId: user.id,
        authorName: user.name,
        authorRole: user.role || "student"
      });
      return sendJson(res, 201, { post: publicCommunityPost(post, user) });
    }

    return sendError(res, 404, "API route not found.");
  };
}

module.exports = { createCommunityApi };
