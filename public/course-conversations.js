(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeCourseConversations = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DEFAULT_ID = "default";
  // Keep the planner in the full course collection: schedule storage still owns it.
  const visibleCourses = (courses) => courses.filter((course) => course.name !== "Schedule & Deadlines" && !course.archivedAt);
  const key = (userId, courseId, conversationId = DEFAULT_ID) => JSON.stringify([userId, courseId, conversationId]);
  function title(value) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 120) throw new Error("对话标题需为 1–120 个字符。");
    return value.trim();
  }
  function touch(conversation, message) {
    const firstQuestion = message.role === "user" && !conversation.titleEdited && !conversation.autoTitled && conversation.title === "新对话";
    const question = String(message.displayText || message.content || "").split("\n\nAttachments:\n")[0].replace(/\s+/g, " ").trim();
    return { ...conversation, updatedAt: message.createdAt,
      ...(firstQuestion ? { autoTitled: true, title: question ? question.slice(0, 40) + (question.length > 40 ? "…" : "") : "文件讨论" } : {}) };
  }
  function olderUrl(courseId, conversationId, before) {
    return "/api/courses/" + encodeURIComponent(courseId) + "/messages?conversationId=" +
      encodeURIComponent(conversationId) + "&before=" + encodeURIComponent(before);
  }
  function historyCursor(page) {
    return typeof page?.nextBefore === "string" && /^[A-Za-z0-9_-]{1,1024}$/.test(page.nextBefore) ? page.nextBefore : "";
  }
  function belongsToChat(row, context) {
    return typeof row?.id === "string" && row.id.length > 0 &&
      (row.userId == null || row.userId === context.userId) &&
      (row.courseId == null || row.courseId === context.courseId) &&
      (row.conversationId || DEFAULT_ID) === context.conversationId;
  }
  function prependHistory(current, page, before, context) {
    const next = historyCursor(page);
    // A rolled-back service might ignore before and include brand new messages.
    if (!before || page?.pageBefore !== before || !Array.isArray(page.messages) || page.messages.length > 80 || next === before ||
        (page.nextBefore != null && !next)) return null;
    const seen = new Set(current.map(row => row.id));
    const earlier = [];
    for (const row of page.messages) {
      if (!belongsToChat(row, context)) return null;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      earlier.push(row);
    }
    // A server rolled back to the legacy API might return its newest page again.
    if (!earlier.length) return null;
    return { messages: earlier.concat(current), before: next };
  }
  function olderLabel(page, english) {
    if (page.loading) return english ? "Loading earlier messages…" : "正在加载更早的消息…";
    if (page.failed) return english ? "Retry loading earlier messages" : "重试加载更早的消息";
    return english ? "Load earlier messages" : "加载更早的消息";
  }
  return { DEFAULT_ID, key, title, touch, visibleCourses, olderUrl, historyCursor, belongsToChat, prependHistory, olderLabel };
});
