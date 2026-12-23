"use strict";

const crypto = require("crypto");
const { createId } = require("../security");
const NEXT = require("./next");

module.exports = function createCommunityRoutes({
  communityChannelForUser, communityPublishChannels, communitySchoolKey, db, publicCommunityPost, readJson,
  requireUser, sendError, sendJson
}) {
  return async function routeCommunity(req, res, url, method) {
    if (url.pathname === "/api/community/channels" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await db.listCommunityChannels());
    }

    const communityBefore = (prefix = "POST#") => {
      const before = url.searchParams.get("before") || "";
      if (before.length > 240 || (before && (!/^(POST#|NOTICE#)?\d{4}-\d{2}-\d{2}T[^#]+#[\w~:.\-]+$/.test(before) || (prefix ? !before.startsWith(prefix) : !/^\d/.test(before))))) throw Object.assign(new Error("分页参数无效。"), { statusCode: 400 });
      return before;
    };
    if (url.pathname === "/api/community" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      let channel;
      try { channel = communityChannelForUser(user, url.searchParams.get("channel") || "all", url.searchParams.get("value")); }
      catch (error) { return sendError(res, 400, error.message); }
      const search = (url.searchParams.get("search") || "").trim();
      if (search.length > 80) return sendError(res, 400, "搜索词最多 80 字。");
      const result = await db.listCommunityPage(channel.key, { before: communityBefore(), search });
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
        const body = await readJson(req), changes = {};
        try {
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
        } catch (error) { return sendError(res, 400, error.message); }
        const post = await db.editCommunityPost(communityPostMatch[1], user.id, changes, body.editRevision);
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
      await db.deleteCommunityReply(communityReplyDelete[1], decodeURIComponent(communityReplyDelete[2]), user.id, user.role === "admin", url.searchParams.get("createdAt") || "");
      return sendJson(res, 200, { deleted: true });
    }

    const communityRepliesMatch = url.pathname.match(/^\/api\/community\/posts\/([^/]+)\/replies$/);
    if (communityRepliesMatch && (method === "GET" || method === "POST")) {
      const user = await requireUser(req, res);
      if (!user) return;
      const postId = communityRepliesMatch[1];
      if (!await db.getCommunityPost(postId)) return sendError(res, 404, "帖子不存在。");
      const publicReply = (reply) => ({ id: reply.id, postId: reply.postId, content: reply.content, anonymous: reply.anonymous === true,
        authorName: reply.anonymous ? "匿名同学" : reply.authorName, createdAt: reply.createdAt, mine: reply.userId === user.id });
      if (method === "GET") {
        const result = await db.listCommunityReplies(postId, communityBefore(""));
        return sendJson(res, 200, { replies: result.replies.map(publicReply), nextBefore: result.nextBefore });
      }
      const body = await readJson(req);
      const content = typeof body.content === "string" ? body.content.trim() : "";
      if (!content || content.length > 1600) return sendError(res, 400, "回复内容须为 1–1600 字。");
      const createdAt = new Date().toISOString();
      const reply = await db.createCommunityReply({ id: `${createdAt}~${crypto.randomUUID()}`, postId, content, createdAt,
        anonymous: body.anonymous === true, userId: user.id, authorName: user.name });
      return sendJson(res, 201, { reply: publicReply(reply) });
    }

    if (url.pathname === "/api/community/notifications" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await db.listCommunityNotifications(user.id, communityBefore("NOTICE#")));
    }
    const communityNoticeMatch = url.pathname.match(/^\/api\/community\/notifications\/([^/]+)\/read$/);
    if (communityNoticeMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      await db.readCommunityNotification(user.id, decodeURIComponent(communityNoticeMatch[1]));
      return sendJson(res, 200, { read: true });
    }

    const openCommunityLikeMatch = url.pathname.match(/^\/api\/community\/posts\/([^/]+)\/like$/);
    if (openCommunityLikeMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      let channel;
      try { channel = communityChannelForUser(user, url.searchParams.get("channel") || "all", url.searchParams.get("value")); }
      catch (error) { return sendError(res, 400, error.message); }
      const body = await readJson(req);
      if (body.liked !== undefined && typeof body.liked !== "boolean") return sendError(res, 400, "点赞状态无效。");
      const post = await db.toggleCommunityPostLike(channel.key, openCommunityLikeMatch[1], user.id, body.liked);
      if (!post) return sendError(res, 404, "帖子不存在。");
      return sendJson(res, 200, { post: publicCommunityPost(post, user) });
    }

    if (url.pathname === "/api/community/school" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      const school = String(user.profile?.school || "").trim();
      const schoolKey = communitySchoolKey(school);
      if (!schoolKey) return sendError(res, 400, "Please fill in your school in Profile first.");
      const posts = await db.listCommunityPosts(schoolKey);
      return sendJson(res, 200, {
        school,
        schoolKey,
        posts: posts.map((post) => publicCommunityPost(post, user))
      });
    }

    if (url.pathname === "/api/community/school/posts" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const school = String(user.profile?.school || "").trim();
      const schoolKey = communitySchoolKey(school);
      if (!schoolKey) return sendError(res, 400, "Please fill in your school in Profile first.");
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

    const communityLikeMatch = url.pathname.match(/^\/api\/community\/school\/posts\/([^/]+)\/like$/);
    if (communityLikeMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      const schoolKey = communitySchoolKey(user.profile?.school || "");
      if (!schoolKey) return sendError(res, 400, "Please fill in your school in Profile first.");
      const post = await db.toggleCommunityPostLike(schoolKey, communityLikeMatch[1], user.id);
      if (!post) return sendError(res, 404, "Community post not found.");
      return sendJson(res, 200, { post: publicCommunityPost(post, user) });
    }

    return NEXT;
  };
};
