"use strict";

const { embeddedImage } = require("../profile-media");

module.exports = function createCommunity({ db }) {
  function communitySchoolKey(school) {
    return String(school || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90);
  }

  function communityChannelKey(type, value = "") {
    const channelType = String(type || "all").toLowerCase();
    if (channelType === "school") return `school:${communitySchoolKey(value)}`;
    if (channelType === "major") return `major:${communitySchoolKey(value)}`;
    return "all";
  }

  function communityChannelForUser(user, requestedType = "all", requestedValue) {
    const channelType = String(requestedType || "all").toLowerCase();
    if (channelType === "school" || channelType === "major") {
      const value = requestedValue == null ? user.profile?.[channelType] || "" : requestedValue;
      if (typeof value !== "string" || value.trim().length > 90 || !communitySchoolKey(value)) {
        throw new Error(channelType === "school" ? "请选择或输入有效的学校名称（最多 90 字）。" : "请选择或输入有效的专业名称（最多 90 字）。");
      }
      const label = value.trim();
      return { type: channelType, label, key: communityChannelKey(channelType, label) };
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

  async function publicClassmate(connection, viewerId, summary) {
    const peerId = (connection.userIds || []).find((id) => id !== viewerId);
    const peer = peerId ? await db.getUser(peerId) : null;
    if (!summary) {
      const messages = await db.listDirectMessages(connection.id, Infinity);
      summary = { last: messages.at(-1), unread: messages.filter((message) => message.senderId !== viewerId && !message.readAt).length };
    }
    const last = summary.last;
    function mediaUrl(field, kind) {
      const value = peer.profile?.[field] || "";
      if (!/^data:/i.test(value)) return value;
      const image = embeddedImage(peer, kind);
      return image ? `/api/classmates/${encodeURIComponent(connection.id)}/profile-images/${kind}/${image.version}` : "";
    }
    return {
      id: connection.id,
      unreadCount: summary.unread,
      peer: peer
        ? {
            id: peer.id,
            name: peer.name || "同学",
            email: peer.email || "",
            school: peer.profile?.school || "",
            major: peer.profile?.major || "",
            avatarUrl: mediaUrl("avatarUrl", "avatar"),
            backgroundUrl: mediaUrl("backgroundUrl", "cover"),
            sbId: peer.profile?.sbId || ""
          }
        : null,
      lastMessage: last
        ? {
            content: last.content || (last.attachments?.length ? last.attachments.map((item) => item.kind === "image" ? "[图片]" : `[文件] ${item.name}`).join(" · ") : ""),
            createdAt: last.createdAt,
            mine: last.senderId === viewerId
          }
        : null,
      updatedAt: connection.updatedAt || connection.createdAt
    };
  }

  return {
    communityChannelForUser, publicCommunityPost, communityPublishChannels, communitySchoolKey,
    publicClassmate
  };
};
