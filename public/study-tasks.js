(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory(require("./request-diagnostics"));
  else root.StudyBridgeStudyTasks = factory(root.StudyBridgeRequestDiagnostics);
})(typeof globalThis === "object" ? globalThis : this, function (diagnostics) {
  "use strict";
  const active = (job) => ["accepting", "queued", "planning", "running"].includes(job.status);
  const key = (context) => JSON.stringify([context?.userId, context?.courseId, context?.conversationId]);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function create({ request, getContext, visible = () => true, onChange, onUncertain, text = (value) => value, language = () => "zh-CN", progress = (done, total) => `已完成 ${done}/${total} 题`, pollMs = 1500 }) {
    let context = null, jobs = [], generation = 0, timer = null, owner = null, failure = "";
    let mutation = 0, paused = false;
    const pending = new Map();
    const operationKey = (chat, id) => JSON.stringify([key(chat), id]);
    const retrying = () => [...pending.values()].some(op => op.action === "retry" && op.scope === key(getContext()));
    const validJob = (job, expected) => typeof job?.id === "string" && job.id
      && (job.revision == null || (Number.isSafeInteger(job.revision) && job.revision >= 0))
      && (job.retryGeneration === undefined || (Number.isSafeInteger(job.retryGeneration) && job.retryGeneration >= 0))
      && (job.userId == null || job.userId === expected.userId)
      && (job.courseId == null || job.courseId === expected.courseId)
      && (job.conversationId == null || job.conversationId === expected.conversationId)
      && (active(job) || ["completed", "partial", "needs_input", "canceled", "failed"].includes(job.status));
    const viewing = () => !paused && visible();
    const current = (expected, sequence) => sequence === generation && key(getContext()) === key(expected) && viewing();
    // The server revision belongs to one job. The local mutation counter only
    // guards reads that started before a write, including an empty snapshot.
    function newest(previous, incoming) {
      if (previous?.revision == null) return incoming;
      if (incoming.revision == null || incoming.revision < previous.revision) return previous;
      // A duplicate read is not a transition. Older servers can acknowledge
      // an explicit action at the same revision, including a re-entry check.
      if (incoming.revision === previous.revision && incoming.status !== previous.status
          && !pending.has(operationKey(context, previous.id))) return previous;
      return incoming;
    }
    // End only this visit. Jobs and pending writes still belong to the chat.
    function resetPolling(suspend) {
      paused = suspend;
      generation++;
      clearTimeout(timer);
      timer = null;
    }
    function pause() { resetPolling(true); }
    function schedule() {
      clearTimeout(timer);
      timer = null;
      if (!jobs.some(active) || !viewing()) return;
      const sequence = generation;
      timer = setTimeout(() => {
        if (sequence === generation) void sync();
      }, pollMs);
    }
    async function sync(prefetched, stillCurrent = () => true, atRead = mutation) {
      const expected = context, sequence = generation;
      const valid = () => stillCurrent() && current(expected, sequence);
      if (!expected || !valid()) return;
      try {
        const response = await (prefetched || request(`/api/courses/${expected.courseId}/study-jobs?conversationId=${encodeURIComponent(expected.conversationId)}`));
        if (!valid()) return;
        // The request may have started before load(), while history was still in flight.
        if (atRead !== mutation) return false;
        // Only an explicit list is a snapshot. Missing or unknown statuses cannot prove it is safe to send.
        if (response?.error || !Array.isArray(response?.jobs) || response.jobs.some(job => !validJob(job, expected))) {
          throw new Error("Invalid task snapshot");
        }
        const previous = new Map(jobs.map(job => [job.id, job]));
        if (new Set(response.jobs.map(job => job.id)).size !== response.jobs.length) throw new Error("Duplicate task ID");
        const next = response.jobs.map(job => newest(previous.get(job.id), job));
        const changed = JSON.stringify(next) !== JSON.stringify(jobs) || failure;
        jobs = next; failure = ""; if (changed) onChange?.();
        return true;
      } catch {
        if (!valid() || atRead !== mutation) return false;
        failure = "进度暂时无法更新，后台任务仍在继续。"; onChange?.();
        return false;
      } finally { if (valid()) schedule(); }
    }
    async function load(next, prefetched, stillCurrent, atRead) {
      resetPolling(false);
      if (owner !== next.userId || key(context) !== key(next)) jobs = [];
      owner = next.userId; context = { ...next }; failure = "";
      return sync(prefetched, stillCurrent, atRead);
    }
    function accept(expected, job, observed) {
      if (key(getContext()) !== key(expected) || !validJob(job, expected)) return;
      if (key(context) !== key(expected)) { jobs = []; generation++; }
      context = { ...expected }; owner = expected.userId;
      // Re-entering a chat can restore a newer row before the first poll returns.
      if (observed?.id === job.id && validJob(observed, expected)) job = newest(observed, job);
      const previous = jobs.find(item => item.id === job.id);
      // Keeping the already displayed job must not invalidate a newer read in flight.
      if (previous !== job && newest(previous, job) === job) {
        mutation++;
        jobs = [job, ...jobs.filter(item => item.id !== job.id)];
      }
      // Merge the chosen version into the optimistic reply even for a late acknowledgement.
      if (!paused) { onChange?.(); schedule(); }
    }
    async function action(id, action) {
      const job = jobs.find((item) => item.id === id);
      const opKey = operationKey(context, id);
      if (!job || pending.has(opKey) || key(getContext()) !== key(context) || retrying()) return;
      // A failed history refresh leaves the original task card visible. Its
      // owner can still stop that running job without resuming automatic reads.
      if (paused && (action !== "cancel" || !active(job) || !visible())) return;
      const expected = { ...context }, sequence = generation;
      const op = { scope: key(expected), action };
      const sameChat = () => op.scope === key(getContext()) && op.scope === key(context)
        && visible() && (!paused || generation === sequence);
      pending.set(opKey, op); onChange?.();
      try {
        // Revisions also advance during ordinary progress. Bind the click only to its retry.
        const body = { action };
        if (job.retryGeneration !== undefined) body.retryGeneration = job.retryGeneration;
        const response = await request(`/api/courses/${expected.courseId}/study-jobs/${id}`, { method: "POST", body });
        if (pending.get(opKey) !== op || op.scope !== key(getContext())) return;
        mutation++;
        if (!sameChat()) return;
        // A second visit may already have fetched the pre-retry snapshot.
        // Verify that visit with a GET, without ever replaying the action.
        if (generation !== sequence || !validJob(response?.job, expected) || response.job.id !== id) {
          if (paused || (await sync() === false && sameChat())) onUncertain?.();
          return;
        }
        jobs = jobs.map((item) => item.id === id ? newest(item, response.job) : item); failure = "";
      } catch (error) {
        if (pending.get(opKey) !== op || !sameChat()) return;
        mutation++;
        onUncertain?.();
        throw error;
      } finally {
        if (pending.get(opKey) === op) {
          pending.delete(opKey);
          if (sameChat()) { onChange?.(); schedule(); }
        }
      }
    }
    function mergeMessages(messages) {
      if (key(context) !== key(getContext())) return messages;
      const result = [...messages];
      for (const job of jobs) {
        const parent = result.findIndex((message) => message.id === job.messageId);
        if (parent < 0) continue;
        const existing = result.findIndex((message) => message.id === job.assistantId || message.studyJobId === job.id && message.role === "assistant");
        const previous = existing >= 0 ? result[existing] : { role: "assistant", id: job.assistantId };
        const summary = !active(job) && previous.content?.match(/\n\n---\n已完成 [^\n]*$/)?.[0];
        const content = job.content ? job.content + (summary || "") : previous.content || "";
        const next = { ...previous, studyJobId: job.id, studyTask: job, pending: false, content };
        if (existing >= 0) result[existing] = next; else result.splice(parent + 1, 0, next);
      }
      return result;
    }
    function html(job) {
      const labels = { accepting: "正在保存题目", queued: "等待处理", planning: "正在识别题目并匹配课程资料", running: "正在分批解答", completed: "整套题已完成", partial: "部分题目需要重试", failed: "任务未完成", canceled: "任务已停止", needs_input: "请补充标明题号的清晰题图或资料" };
      const incomplete = ["partial", "failed", "canceled", "needs_input"].includes(job.status);
      // The failed worker's trace may predate many later status reads.
      const fallback = job.error ? text(job.error) : "";
      const notice = diagnostics && ["failed", "partial"].includes(job.status)
        ? diagnostics.describe(job, fallback, language()) : fallback;
      const retryable = incomplete && (job.status !== "needs_input" || job.batches?.some((batch) => batch.status !== "done"));
      const button = (action, label) => `<button type="button" data-action="study-task-${action}" data-job="${esc(job.id)}" ${pending.has(operationKey(context, job.id)) ? "disabled" : ""}>${esc(text(label))}</button>`;
      return `<div class="study-task-status" role="status"><span>${esc(text(labels[job.status] || "等待处理"))}${job.total ? ` · ${esc(progress(job.completed, job.total))}` : ""}</span>${active(job) ? button("cancel", "停止任务") : `${retryable ? button("retry", "重试未完成题目") : ""}${incomplete ? button("supplement", "补充题图或条件") : ""}`}${notice ? `<span class="reply-notice">${esc(notice)}</span>` : ""}${failure ? `<span class="reply-notice">${esc(text(failure))}</span>` : ""}${active(job) ? `<small>${esc(text("后台会继续处理，刷新页面可恢复进度。"))}</small>` : incomplete ? `<small>${esc(text("补充资料后继续提问，已完成的解答会保留。"))}</small>` : ""}</div>`;
    }
    function supplement(id, messages = []) {
      if (key(context) !== key(getContext())) return "";
      const job = jobs.find((item) => item.id === id);
      if (!job || active(job) || job.status === "completed") return "";
      const numbers = (job.remaining || []).join("、").slice(0, 2400);
      const original = messages.find((message) => message.id === job.messageId);
      const source = original ? [original.displayText || original.content || "", ...(original.attachments || []).map((item) => item.name)].join(" · ").slice(0, 1000) : "";
      return (source ? text("原提问：") + source + "\n" : "") + text("请结合这次补充的题图或条件，继续以下未完成题目：") + (numbers || text("上次未能读清的题目")) + "。\n" + text("只处理这些题目；请讲清方法和关键步骤。资料仍不足时，请指出具体缺项，不要猜答案。") + "\n" + text("补充说明：");
    }
    return { load, pause, accept, action, retrying, revision: () => mutation, mergeMessages, html, supplement, active: () => key(context) === key(getContext()) ? jobs.find(active) : null,
      clear() { pause(); mutation++; jobs = []; context = null; owner = null; pending.clear(); } };
  }
  return { create, active };
});
