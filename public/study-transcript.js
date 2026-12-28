(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory(require("./course-conversations"));
  else root.StudyBridgeTranscript = factory(root.StudyBridgeCourseConversations);
})(typeof globalThis === "undefined" ? this : globalThis, function (chats) {
  "use strict";
  let active;

  async function readAll({ api, current, userId, courseId, conversationId }, signal, progress) {
    const pages = [], ids = new Set(), cursors = new Set();
    const path = "/api/courses/" + encodeURIComponent(courseId) + "/messages?transcript=1&conversationId=" +
      encodeURIComponent(conversationId);
    let before = null;
    do {
      if (signal.aborted || !current()) return;
      const page = await api(path + (before ? "&before=" + before : ""), { signal, cache: "no-store" });
      if (signal.aborted || !current()) return;
      const scope = page?.transcript, rows = page?.messages;
      // An older server may ignore the new query and return only the latest 80.
      if (scope?.userId !== userId || scope.courseId !== courseId || scope.conversationId !== conversationId ||
          page.pageBefore !== before || !Array.isArray(rows) || rows.length > 80 ||
          (before && !rows.length) || (page.nextBefore !== null && (!chats.historyCursor(page) ||
          rows.length !== 80 || cursors.has(page.nextBefore)))) throw Error("Incomplete history");
      for (const row of rows) {
        if (typeof row?.id !== "string" || !row.id || ids.has(row.id) || !["user", "assistant"].includes(row.role) ||
            typeof row.text !== "string" || !Array.isArray(row.files) ||
            row.files.some(name => typeof name !== "string")) throw Error("Invalid message");
        ids.add(row.id);
      }
      pages.push(rows);
      before = page.nextBefore;
      cursors.add(before);
      progress(ids.size);
    } while (before);
    return pages.reverse().flat();
  }

  function contents(row) {
    return [row.text, ...row.files.map(name => "[" + name + "]")].filter(Boolean).join("\n");
  }

  function exportText(title, rows, userLabel) {
    return [title, ...rows.map(row => (row.role === "user" ? userLabel : "StudyBridge") +
      (row.createdAt ? " · " + row.createdAt : "") + "\n" + contents(row))].join("\n\n") + "\n";
  }

  function open(context) {
    if (active || !context.current()) return;
    const { english, title } = context, t = (zh, en) => english ? en : zh;
    const dialog = document.createElement("dialog");
    dialog.id = "studyTranscript";
    dialog.className = "study-tool-preview";
    dialog.setAttribute("aria-labelledby", "transcriptTitle");
    const element = (tag, parent, text, className) => {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text) el.textContent = text;
      parent.append(el);
      return el;
    };
    const heading = element("div", dialog, "", "dialog-heading");
    element("h2", heading, title).id = "transcriptTitle";
    const close = element("button", heading, "×");
    close.setAttribute("aria-label", t("关闭", "Close"));
    const tools = element("div", dialog, "", "transcript-tools");
    const query = element("input", tools);
    query.type = "search";
    query.autocomplete = "off";
    query.placeholder = t("查找当前对话全文", "Search this conversation");
    query.setAttribute("aria-label", query.placeholder);
    const status = element("small", tools);
    status.setAttribute("role", "status");
    const retry = element("button", tools, t("重试", "Retry"));
    const results = element("div", dialog, "", "dialog-body");
    results.tabIndex = 0;
    const footer = element("div", dialog, "", "dialog-footer");
    const previous = element("button", footer, t("上一页", "Previous"));
    const next = element("button", footer, t("下一页", "Next"));
    const save = element("button", footer, t("下载全文 .txt", "Download all .txt"), "primary");
    save.dataset.transcriptDownload = "";
    element("small", footer, t("导出当前对话已保存的全部文字和附件名，不含文件内容。", "Includes all saved text and attachment names in this chat, without the files."));
    const controller = new AbortController();
    const { signal } = controller;
    const current = () => dialog.open && !signal.aborted && context.current();
    const dismiss = () => {
      controller.abort();
      dialog.remove();
      if (active?.dialog === dialog) active = null;
    };
    active = { current, dialog };
    dialog.onclose = dismiss;
    close.onclick = () => dialog.close();
    window.addEventListener("pagehide", dismiss, { signal, once:true });
    let rows, matches, start, pattern;
    const user = t("我", "You"), size = 25;
    const render = () => {
      if (!current()) return;
      results.replaceChildren();
      const end = Math.min(matches.length, start + size);
      previous.disabled = start === 0;
      next.disabled = end === matches.length;
      status.textContent = matches.length ? (start + 1) + "–" + end + " / " + matches.length :
        rows.length ? t("没有匹配的消息", "No matching messages") : t("还没有保存的消息", "No saved messages");
      for (const row of matches.slice(start, end)) {
        const card = element("article", results);
        element("small", card, (row.role === "user" ? user : "StudyBridge") +
          (row.createdAt ? " · " + new Date(row.createdAt).toLocaleString(english ? "en" : "zh-CN") : ""));
        const text = contents(row), found = pattern?.exec(text);
        const message = element("div", card);
        if (found) {
          message.append(text.slice(0, found.index));
          element("mark", message, found[0]);
          message.append(text.slice(found.index + found[0].length));
        } else message.textContent = text;
      }
      results.scrollTop = 0;
    };
    const filter = () => {
      if (!rows || !current()) return;
      const value = query.value.trim();
      pattern = value ? new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : null;
      matches = pattern ? rows.filter(row => pattern.test(contents(row))) : rows;
      start = 0;
      render();
    };
    query.oninput = filter;
    previous.onclick = () => { start -= size; render(); };
    next.onclick = () => { start += size; render(); };
    save.onclick = () => {
      if (!current() || !rows?.length) return;
      const file = new Blob(["\uFEFF", exportText(title, rows, user)], { type:"text/plain;charset=utf-8" });
      const link = document.createElement("a");
      link.download = "StudyBridge-" + new Date().toISOString().slice(0, 10) + ".txt";
      link.href = URL.createObjectURL(file);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    const load = async () => {
      retry.hidden = true;
      save.disabled = previous.disabled = next.disabled = true;
      status.textContent = t("正在读取对话…", "Loading chat…");
      try {
        rows = await readAll(context, signal, n => {
          status.textContent = t("已读取 " + n + " 条消息", n + " messages loaded");
        });
        if (!current()) return;
        save.disabled = !rows.length;
        filter();
      } catch {
        if (!current()) return;
        status.textContent = t("未能读取完整对话，请重试。", "Could not load the complete conversation. Please retry.");
        retry.hidden = false;
      }
    };
    retry.onclick = load;
    document.body.append(dialog);
    dialog.showModal();
    query.focus();
    void load();
  }

  function sync() {
    if (active && !active.current()) active.dialog.close();
  }
  return { open, sync, readAll, exportText };
});
