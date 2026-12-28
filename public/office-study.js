(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory(globalThis, require("./request-diagnostics"));
  else root.StudyBridgeDocsStudy = factory(root, root.StudyBridgeRequestDiagnostics);
})(globalThis, function (w, diagnostics) {
  "use strict";
  const t = (zh, en) => w.StudyBridgeI18n.getLanguage() === "en" ? en : zh;
  const general = "general";
  let current, requestedBy, draftOwner;
  // Short-lived, per-user drafts only. Never retain an editor or an excerpt across a remount.
  const drafts = new Map();

  // Tiptap exposes the owning Editor on its view DOM. Never mutate the
  // contenteditable DOM directly: saves, undo and peer edits use transactions.
  function editorOf(host) {
    const editor = host?.querySelector("[data-doc-editor] .ProseMirror")?.editor;
    return editor?.isEditable && !editor.isDestroyed ? editor : null;
  }
  function selection(editor) {
    if (!editor) return null;
    const { doc, selection: range } = editor.state;
    if (range.empty) return null;
    let { from, to } = range;
    if (from === 0 && to === doc.content.size && doc.childCount === 1 && doc.firstChild.isTextblock) {
      from++;
      to--;
    }
    const text = doc.textBetween(from, to, "\n", "\uFFFC");
    if (!text.trim() || text.includes("\uFFFC")) return null;
    return { editor, doc, from, to, text, single: doc.resolve(from).parent.isTextblock && doc.resolve(from).sameParent(doc.resolve(to)) };
  }
  function valid(editor, target) {
    return Boolean(editor && editor === target?.editor && editor.isEditable && !editor.isDestroyed &&
      editor.state.doc === target.doc && (target.single || target.from === target.to));
  }
  function write(editor, target, text) {
    if (!text.trim() || !valid(editor, target)) return false;
    const { from, to } = target;
    const { schema, tr } = editor.state;
    const parent = tr.doc.resolve(from);
    if (!parent.parent.isTextblock) return false;
    const marks = (from < to ? tr.doc.nodeAt(from)?.marks : null) || parent.marks();
    const parts = [];
    for (const [i, line] of text.replace(/\r\n?/g, "\n").split("\n").entries()) {
      if (i) parts.push(schema.nodes.hardBreak.create());
      if (line) parts.push(schema.text(line, marks));
    }
    // Use schema text nodes even if the answer looks like HTML.
    tr.replaceWith(from, to, parts);
    if (!tr.docChanged) return false;
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus(from + parts.reduce((length, node) => length + node.nodeSize, 0));
    return true;
  }

  function compose(question, quote) {
    const text = question.trim();
    if (!text) throw Error(t("请输入问题。", "Enter a question."));
    const message = quote ? text + "\n\n" + t("论文选文", "Paper excerpt") + "\n" + quote.text : text;
    if (message.length > 4000) throw Error(t("问题和选文合计超过 4000 字符，请缩短后再发送。", "Shorten the question and excerpt to 4,000 characters."));
    return message;
  }
  async function readReply(response, update, accepted) {
    let result;
    await w.StudyBridgeChatStream.readEvents(response, ({ event, data }) => {
      const packet = JSON.parse(data);
      if (event === "start" && packet.message?.id) accepted?.(packet.message);
      if (event === "delta" && typeof packet.text === "string") update(packet.text);
      if (event === "error") throw diagnostics.streamError(packet, t("回复中断。", "Reply interrupted."));
      if (event === "done") { result = packet; return false; }
    });
    if (!result) throw diagnostics.streamError({ reason: "connection_interrupted" }, t("连接中断，请先刷新对话核对记录。", "Connection lost. Refresh the conversation to check its history."));
    return result;
  }
  function width(available, wanted) {
    const max = Math.min(560, Math.floor(available * 0.45));
    return Math.min(max, Math.max(304, Math.round(wanted || available * 0.33)));
  }

  function create(ctx) {
    const { userId, api } = ctx;
    const panel = document.createElement("aside");
    panel.className = "docs-study";
    panel.hidden = true;
    panel.setAttribute("aria-label", t("学习对话", "Study chat"));
    panel.innerHTML = `
      <div class="ds-resize" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${t("调整对话宽度", "Resize chat")}"></div>
      <header>
        <div class="ds-pickers">
          <select class="ds-course" aria-label="${t("选择课程", "Course")}"></select>
          <select class="ds-thread" aria-label="${t("选择对话", "Conversation")}"></select>
        </div>
        <button type="button" class="ds-refresh" aria-label="${t("刷新对话", "Refresh chat")}">↻</button>
        <button type="button" class="ds-close" aria-label="${t("收起对话", "Close chat")}">−</button>
      </header>
      <div class="ds-history" tabindex="0" aria-label="${t("对话记录", "Chat history")}"></div>
      <div class="ds-notice" role="status"></div>
      <form>
        <div class="ds-quote" hidden><span></span><button type="button" aria-label="${t("移除引用", "Remove excerpt")}">×</button></div>
        <textarea rows="2" maxlength="4000" aria-label="${t("输入问题", "Question")}" placeholder="${t("继续追问，或引用论文选文…", "Ask a question or quote the paper…")}"></textarea>
        <div class="ds-actions">
          <button type="button" class="ds-cite">${t("引用选文", "Quote selection")}</button>
          <select class="ds-level" aria-label="${t("思考强度", "Thinking level")}"></select>
          <button class="ds-send" type="submit"></button>
        </div>
      </form>
      <dialog>
        <h3>${t("预览替换", "Review replacement")}</h3>
        <small>${t("原文", "Original")}</small><p></p>
        <label>${t("替换为", "Replace with")}<textarea rows="6"></textarea></label>
        <div class="ds-actions"><button type="button" class="ds-cancel">${t("取消", "Cancel")}</button>
        <button type="button" class="ds-apply">${t("确认替换", "Replace")}</button></div>
      </dialog>`;
    const find = s => panel.querySelector(s);
    const course = find(".ds-course"), thread = find(".ds-thread"), log = find(".ds-history");
    const input = find("form textarea"), effort = find(".ds-level"), send = find(".ds-send");
    const grip = find(".ds-resize"), preview = find("dialog"), quotes = new Map(), targets = new Map();
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "ds-toggle";
    toggle.textContent = t("学习对话", "Study chat");
    toggle.setAttribute("aria-expanded", "false");
    const notice = message => { find(".ds-notice").textContent = message || ""; };
    let host, workspace, project, observer, size, wanted, destroyed = false;
    let context, loaded = false, busy = false, running, quote, messages = [], version = 0, ready = false;
    let reading, lastRead, receiptId, reconcile = false, older = {};
    const historyPages = w.StudyBridgeCourseConversations;
    const live = () => !destroyed && host?.isConnected;
    const tasks = w.StudyBridgeStudyTasks.create({ request: ctx.taskRequest, getContext: () => context,
      visible: () => live() && !panel.hidden,
      onUncertain: () => { ready = false; notice(t("请刷新核对任务状态。", "Refresh to check task status.")); },
      onChange: () => { if (live()) { renderHistory(); controls(); } } });
    const english = ["Quick", "Standard", "In-depth", "Deep", "Maximum"];
    Object.entries(w.StudyBridgeThinking.levels).forEach(([id, item], index) => {
      const option = new Option(t(item.label, english[index]), id);
      option.disabled = !!item.plusOnly && !ctx.advanced();
      effort.add(option);
    });
    effort.value = ctx.effort();
    function syncLevel() {
      const advanced = ctx.advanced();
      for (const option of effort.options) option.disabled = !!w.StudyBridgeThinking.levels[option.value]?.plusOnly && !advanced;
      if (effort.selectedOptions[0]?.disabled) effort.value = ctx.effort();
    }

    function controls() {
      const active = tasks.active();
      course.disabled = thread.disabled = find(".ds-refresh").disabled = !!running || busy;
      find(".ds-cite").disabled = !ready || !!running;
      input.disabled = !ready || !!running;
      const more = log.querySelector(".ds-older");
      if (more) more.disabled = !ready || !!running || busy || !!older.loading;
      send.disabled = busy || (!ready && !active && !running);
      const stop = running || active;
      send.textContent = stop ? "■" : "↑";
      send.title = stop ? t("停止生成", "Stop") : t("发送", "Send");
      send.setAttribute("aria-label", send.title);
    }
    function showQuote(value) {
      receiptId = undefined;
      quote = value;
      find(".ds-quote").hidden = !quote;
      find(".ds-quote span").textContent = quote?.text || "";
    }
    function draftKey() {
      return JSON.stringify([userId, project, context.courseId, context.conversationId]);
    }
    function remember() {
      if (!context || !project || userId !== draftOwner) return;
      const key = draftKey();
      if (input.value) drafts.set(key, { text: input.value, receiptId, quoted: Boolean(quote) });
      else drafts.delete(key);
      if (quote) quotes.set(key, quote);
      else quotes.delete(key);
    }

    function action(row, label, run) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = async () => {
        try { await run(); } catch (error) { notice(error.message); }
      };
      row.append(button);
    }
    const stale = () => t("原文或文档已变动，请重新选择。", "The document changed. Select the text again.");
    function review(target, content) {
      if (!valid(editorOf(host), target)) throw Error(stale());
      find("dialog p").textContent = target.text;
      const replacement = find("dialog textarea");
      replacement.value = content;
      find(".ds-apply").onclick = () => {
        if (!replacement.value.trim()) { replacement.focus(); return; }
        preview.close();
        if (!write(editorOf(host), target, replacement.value)) notice(stale());
        else notice(t("已替换，可在文档中撤销。", "Replaced. Undo in the document if needed."));
      };
      preview.showModal();
    }
    find(".ds-cancel").onclick = () => preview.close();

    function bubble(m) {
      const reply = m.role === "assistant";
      const box = document.createElement("div"), body = document.createElement("div");
      box.className = reply ? "ds-answer" : "ds-question";
      const content = String(m.displayText || m.content || "");
      if (reply) {
        const label = document.createElement("b");
        label.textContent = "StudyBridge";
        box.append(label);
        body.className = "reply-content";
        w.StudyBridgeMarkdown.renderInto(body, content, true);
      } else body.textContent = content || m.attachments?.map(a => a.name).join(", ") || "";
      box.append(body);
      if (reply && content && !m.interrupted && !m.pending && (!m.studyTask || m.studyTask.status === "completed")) {
        const row = document.createElement("div");
        row.className = "ds-actions";
        // Capture only explicit quoted ranges, never the current selection of an unrelated turn.
        const target = targets.get(m.id);
        const output = () => body.innerText?.trim() || content;
        if (target?.single) action(row, t("预览替换", "Review replacement"), () => review(target, output()));
        action(row, t("插入光标处", "Insert at cursor"), () => {
          const editor = editorOf(host);
          if (!editor) throw Error(stale());
          const { to } = editor.state.selection;
          if (!write(editor, { editor, doc: editor.state.doc, from: to, to }, output())) throw Error(stale());
          notice(t("已插入，可在文档中撤销。", "Inserted. Undo in the document if needed."));
        });
        action(row, t("复制", "Copy"), async () => {
          await w.StudyBridgeClipboard.copyText(output());
          notice(t("已复制。", "Copied."));
        });
        box.append(row);
      }
      if (reply && (m.interrupted || m.studyTask && m.studyTask.status !== "completed")) {
        const status = document.createElement("small");
        const fallback = t("回复未完成，请在学习区查看。", "Incomplete reply. Check Study for details.");
        status.textContent = m.studyTask && w.StudyBridgeStudyTasks.active(m.studyTask)
          ? t("后台处理中…", "Working in the background…")
          : diagnostics.describe(m.studyTask || m, fallback, w.StudyBridgeI18n.getLanguage());
        box.append(status);
      }
      log.append(box);
      return body;
    }

    async function loadOlder() {
      if (!ready || !context || running || busy || older.loading || !older.before || panel.hidden) return;
      const page = older, owner = context, visit = version;
      const current = () => live() && !panel.hidden && owner === context && page === older && visit === version;
      const button = log.querySelector(".ds-older");
      page.loading = button.disabled = true;
      button.textContent = historyPages.olderLabel(page, w.StudyBridgeI18n.getLanguage() === "en");
      try {
        const data = await ctx.read(historyPages.olderUrl(owner.courseId, owner.conversationId, page.before));
        if (!current() || !ready || running || busy) return;
        const merged = historyPages.prependHistory(messages, data, page.before, owner);
        if (!merged) throw Error("History changed");
        const offset = log.scrollHeight - log.scrollTop;
        older = { before: merged.before };
        messages = merged.messages;
        renderHistory();
        log.scrollTop = log.scrollHeight - offset;
      } catch {
        if (current()) page.failed = true;
      } finally {
        page.loading = false;
        const retry = current() && log.querySelector(".ds-older");
        if (retry) {
          retry.textContent = historyPages.olderLabel(page, w.StudyBridgeI18n.getLanguage() === "en");
          controls();
        }
      }
    }

    function renderHistory(bottom = false) {
      const follow = bottom || log.scrollHeight - log.scrollTop - log.clientHeight < 48;
      const top = log.scrollTop;
      log.replaceChildren();
      if (older.before) {
        const button = document.createElement("button");
        button.className = "ds-older";
        button.type = "button";
        button.textContent = historyPages.olderLabel(older, w.StudyBridgeI18n.getLanguage() === "en");
        button.disabled = !!older.loading || !!running || busy || !ready;
        button.onclick = loadOlder;
        log.append(button);
      }
      for (const m of tasks.mergeMessages(messages)) bubble(m);
      log.scrollTop = follow ? log.scrollHeight : top;
    }

    async function load(courseId, chatId, refresh = false) {
      if (running || busy) return;
      reading = lastRead = { courseId, chatId, refresh };
      reconcile = false;
      const id = ++version;
      const applies = () => live() && id === version;
      remember();
      const same = context && context.courseId === courseId && context.conversationId === chatId;
      ready = false;
      if (same) tasks.pause();
      else { context = null; tasks.clear(); targets.clear(); }
      const revision = tasks.revision();
      if (!same) {
        messages = [];
        older = {};
        input.value = "";
        showQuote(null);
        log.replaceChildren();
      }
      controls();
      notice(t("正在读取对话…", "Loading chat…"));
      try {
        if (refresh) {
          const data = await ctx.read("/api/courses");
          if (!applies()) return;
          course.replaceChildren(new Option(t("主聊天", "Main chat"), general));
          for (const c of w.StudyBridgeCourseConversations.visibleCourses(data.courses)) {
            if (c.id !== general && c.chatType !== "general") course.add(new Option(c.name, c.id));
          }
          course.value = courseId;
          if (!course.value) {
            thread.replaceChildren();
            throw Error(t("原课程不可用，请重新选择。", "Select another course. The previous one is unavailable."));
          }
        }
        const selected = course.value, base = "/api/courses/" + encodeURIComponent(selected);
        const main = selected === general;
        thread.hidden = main;
        if (!same) thread.replaceChildren();
        if (!main) {
          const data = await ctx.read(base + "/conversations");
          if (!applies()) return;
          thread.replaceChildren();
          for (const chat of data.conversations) thread.add(new Option(chat.title, chat.id));
          if (!thread.options.length) {
            notice(t("请先在学习区为此课程创建对话。", "Create a chat in Study for this course first."));
            return;
          }
          if (chatId != null) {
            thread.value = chatId;
            if (!thread.value) throw Error(t("请选择有效的对话。", "Select an available conversation."));
          }
        }
        const conversationId = main ? "default" : thread.value;
        const suffix = "?conversationId=" + encodeURIComponent(conversationId);
        const [history, jobs] = await Promise.all([ctx.read(base + "/messages" + suffix),
          main ? { jobs: [] } : ctx.read(base + "/study-jobs" + suffix)]);
        if (!applies()) return;
        if (!Array.isArray(history?.messages)) throw Error(t("请刷新对话。", "Refresh chat."));
        context = { userId, courseId: selected, conversationId };
        messages = history.messages;
        older = { before: historyPages?.historyCursor?.(history) };
        const key = draftKey();
        const saved = drafts.get(key);
        input.value = saved?.text || "";
        showQuote(quotes.get(key));
        if (saved && saved.quoted === Boolean(quote)) receiptId = saved.receiptId;
        const synced = await tasks.load(context, Promise.resolve(jobs), applies, revision);
        if (!applies()) return;
        if (synced !== true) throw Error(t("任务状态读取失败，请刷新。", "Refresh to check task status."));
        ready = true;
        notice("");
        renderHistory(true);
        controls();
      } catch (error) {
        if (applies()) notice(error.message || t("对话加载失败，请刷新。", "Refresh to retry."));
      } finally {
        if (id === version) reading = null;
      }
    }
    course.onchange = () => load(course.value);
    thread.onchange = () => load(course.value, thread.value);
    find(".ds-refresh").onclick = () => {
      const selected = course.value || lastRead?.courseId;
      if (!selected || !project) return;
      const chat = selected === general ? "default" : thread.value || lastRead?.chatId;
      void load(selected, chat, true);
    };
    find(".ds-cite").onmousedown = event => event.preventDefault();
    find(".ds-cite").onclick = () => {
      const value = selection(editorOf(host));
      if (!value) return notice(t("先选中论文里的文字。", "Select text in the paper first."));
      // Store the source independently from the live selection. Returning to
      // the editor and typing must not overwrite the quoted paragraph.
      value.editor.commands.setTextSelection(value.to);
      showQuote(value);
      notice(t("发送后，选文将保存在当前对话中。", "Sending saves this excerpt in the selected chat."));
      input.focus();
    };
    find(".ds-quote button").onclick = () => { showQuote(null); notice(""); };

    input.oninput = effort.onchange = () => { receiptId = undefined; };

    async function submit() {
      if (busy || !live()) return;
      if (running) { running.abort(); return; }
      const job = tasks.active();
      if (job) {
        busy = true; controls();
        try { await tasks.action(job.id, "cancel"); }
        finally { busy = false; controls(); resumeRead(); }
        return;
      }
      if (!ready) return;
      syncLevel();
      const { courseId, conversationId } = context;
      if (ctx.pending(courseId, conversationId)) throw Error(t("学习区仍在回答，请稍后刷新对话。", "A Study reply is pending. Refresh shortly."));
      if (quote && (quote.editor !== editorOf(host) || quote.doc !== quote.editor.state.doc)) throw Error(stale());
      const message = compose(input.value, quote), target = quote;
      const main = courseId === general;
      let mode;
      try {
        const suffix = conversationId === "default" ? "" : "." + conversationId;
        mode = w.localStorage.getItem("studybridge.studyMode." + userId + "." + courseId + suffix);
      } catch { /* Use the default mode when storage is unavailable. */ }
      const modes = w.StudyBridgeStudyModes;
      const controller = running = new AbortController();
      const key = draftKey();
      const applies = () => live() && controller === running && context && key === draftKey();
      let accepted;
      remember();
      controls();
      notice(t("正在回答…", "Thinking…"));
      bubble({ role: "user", content: message });
      const output = bubble({ role: "assistant", content: "", pending: true });
      log.scrollTop = log.scrollHeight;
      let frame, partial = "";
      try {
        const learningStyle = await ctx.prepare();
        if (!applies() || controller.signal.aborted) return;
        if (target && (target.editor !== editorOf(host) || target.doc !== target.editor.state.doc)) throw Error(stale());
        // Retain the course submission ID only with its original draft.
        // An uncertain delivery may be retried manually after a refresh.
        if (!main && !receiptId) {
          receiptId = diagnostics.randomUUID();
          remember();
        }
        const data = await api("/api/courses/" + encodeURIComponent(courseId) + "/chat", {
          method: "POST", signal: controller.signal, headers: { accept: "text/event-stream" },
          body: { message, docsQuestionLength: target ? input.value.trim().length : undefined,
            conversationId, learningStyle, thinkingEffort: effort.value,
            mode: main ? "general" : modes.getMode(mode) ? mode : modes.defaultMode,
            background: true, stream: true, requestId: receiptId || diagnostics.randomUUID() },
          readStream: response => readReply(response, delta => {
            if (!applies()) return;
            partial += delta;
            if (!frame) frame = w.requestAnimationFrame(() => {
              frame = null;
              const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
              output.textContent = partial;
              if (follow) log.scrollTop = log.scrollHeight;
            });
          }, saved => {
            accepted = saved;
            // A saved question must not reappear as an unsent draft after leaving Docs.
            if (applies()) { input.value = ""; showQuote(null); remember(); }
          })
        });
        if (!applies()) return;
        if (data.job && data.message) {
          if (!data.message.id || !messages.some(m => m.id === data.message.id)) messages.push(data.message);
          tasks.accept(context, data.job);
        } else {
          if (data.messages?.length !== 2 || data.messages[1].role !== "assistant") {
            throw Error(t("未收到完整回复，请刷新核对。", "Incomplete reply. Refresh to check history."));
          }
          messages.push(...data.messages);
          if (target && data.messages[1].id && target.editor === editorOf(host)) {
            for (const [key, previous] of targets) if (previous.doc !== target.doc) targets.delete(key);
            targets.set(data.messages[1].id, target);
          }
        }
        input.value = "";
        showQuote(null);
        remember();
        notice("");
      } catch (error) {
        if (!applies()) return;
        if (accepted) {
          // The question is already saved. Keep the original id and never offer a partial reply for insertion.
          messages.push(accepted);
          ready = false;
          const check = t("问题已保存，回复中断。请刷新对话核对记录。", "Question saved. Reply interrupted. Refresh to check history.");
          notice(error.traceId ? check + " " + error.message : check);
        } else notice(controller.signal.aborted ? t("已停止。", "Stopped.") : error.message);
      } finally {
        if (frame) w.cancelAnimationFrame(frame);
        if (controller === running) {
          running = null;
          if (live()) { controls(); renderHistory(true); resumeRead(); }
        }
      }
    }
    find("form").onsubmit = event => {
      event.preventDefault();
      void submit().catch(error => notice(error.message));
    };
    input.onkeydown = event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (!event.repeat && !running && !tasks.active()) find("form").requestSubmit();
      }
    };
    let resizeFrame;
    function resize() {
      if (panel.hidden) return;
      const total = workspace.clientWidth;
      const pixels = width(total, wanted);
      if (workspace.style.getPropertyValue("--ds-width") !== pixels + "px") {
        workspace.style.setProperty("--ds-width", pixels + "px");
      }
      grip.setAttribute("aria-valuemin", "304");
      grip.setAttribute("aria-valuemax", String(width(total, Infinity)));
      grip.setAttribute("aria-valuenow", String(pixels));
    }
    grip.onpointerdown = event => {
      if (event.button !== 0) return;
      grip.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    grip.onpointermove = event => {
      if (!grip.hasPointerCapture(event.pointerId)) return;
      wanted = width(workspace.clientWidth, workspace.getBoundingClientRect().right - event.clientX);
      resize();
    };
    grip.onkeydown = event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      wanted = width(workspace.clientWidth, panel.offsetWidth + (event.key === "ArrowLeft" ? 20 : -20));
      resize();
    };
    // A collapsed panel pauses polling. Reconcile once on return, even if a
    // response arrived while hidden. Only repeat reads, never a send or cancel.
    function resumeRead() {
      if (live() && !panel.hidden && reconcile && context && !running && !busy) {
        void load(context.courseId, context.conversationId);
      }
    }
    function open(value) {
      if (!value && preview.open) preview.close();
      const wasHidden = panel.hidden;
      panel.hidden = !value;
      toggle.setAttribute("aria-expanded", String(value));
      workspace.classList.toggle("ds-open", value);
      resize();
      if (value && !project) { controls(); return; }
      if (value && !loaded) {
        loaded = true;
        void load(ctx.courseId || general, ctx.conversationId, true);
      } else if (!value) {
        if (older.loading) {
          older = { before: older.before };
          if (!running) renderHistory();
        }
        if (reading) version++;
        if (running || busy || tasks.active()) reconcile = true;
        tasks.pause();
        toggle.focus({ preventScroll: true });
      } else if (reading && !running && !busy && wasHidden) {
        void load(reading.courseId, reading.chatId, reading.refresh);
      } else resumeRead();
    }
    toggle.onclick = () => open(panel.hidden);
    find(".ds-close").onclick = () => open(false);
    panel.onkeydown = event => {
      if (event.key === "Escape" && !preview.open) open(false);
    };
    function checkDocument() {
      const id = host.querySelector("[data-project-picker]")?.value;
      if (!id) return;
      if (project && id !== project) {
        remember();
        version++;
        running?.abort();
        running = null;
        tasks.clear();
        context = null;
        reading = lastRead = null;
        ready = loaded = reconcile = false;
        messages = [];
        older = {};
        log.replaceChildren();
        if (preview.open) preview.close();
        targets.clear();
        quotes.clear();
        showQuote(null);
        input.value = "";
        notice("");
        open(false);
      }
      project = id;
      if (!loaded && !panel.hidden) open(true);
    }
    function attach(next) {
      if (!next.closest(".workspace")?.querySelector(".office-view-switch")) return;
      size?.disconnect();
      if (resizeFrame != null) w.cancelAnimationFrame(resizeFrame);
      resizeFrame = null;
      observer?.disconnect();
      host = next;
      workspace = host.closest(".workspace");
      workspace.querySelector(".office-view-switch").append(toggle);
      host.after(panel);
      observer = new MutationObserver(checkDocument);
      observer.observe(host, { childList: true });
      checkDocument();
      // Never change grid sizing during the ResizeObserver delivery loop.
      // Height-only changes (new messages, expanded editor) need no column update.
      let lastWidth;
      size = new ResizeObserver(([entry]) => {
        if (!live() || panel.hidden || entry.target !== workspace || lastWidth === entry.contentRect.width) return;
        lastWidth = entry.contentRect.width;
        if (resizeFrame == null) resizeFrame = w.requestAnimationFrame(() => {
          resizeFrame = null;
          if (live()) resize();
        });
      });
      size.observe(workspace);
      open(!panel.hidden || requestedBy === userId);
      requestedBy = null;
    }
    function dispose() {
      remember();
      destroyed = true;
      version++;
      running?.abort();
      tasks.clear();
      observer?.disconnect();
      size?.disconnect();
      if (resizeFrame != null) w.cancelAnimationFrame(resizeFrame);
      resizeFrame = null;
      if (preview.open) preview.close();
      workspace?.classList.remove("ds-open");
      workspace?.style.removeProperty("--ds-width");
      toggle.remove();
      panel.remove();
    }
    return { userId, language: w.StudyBridgeI18n.getLanguage(), attach, dispose, syncLevel };
  }
  function mount(host, ctx) {
    if (requestedBy !== ctx.userId || !ctx.inDocs) requestedBy = null;
    if (current && (!host || current.userId !== ctx.userId || current.language !== w.StudyBridgeI18n.getLanguage())) {
      current.dispose();
      current = null;
    }
    if (draftOwner !== ctx.userId) {
      drafts.clear();
      draftOwner = ctx.userId;
    }
    if (!host || !ctx.userId) return;
    if (!current) current = create(ctx);
    current.syncLevel();
    current.attach(host);
  }
  return { mount, syncLevel() { current?.syncLevel(); }, fromStudy(id) { requestedBy = id; }, selection, valid, write, width, compose, readReply };
});
