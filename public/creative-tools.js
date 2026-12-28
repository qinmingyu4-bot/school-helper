(function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;

  const labels = { preparing: "准备中", generating: "生成中", checking: "检查文件中", ready: "已完成", failed: "生成失败", canceled: "已取消" };
  const active = (job) => ["preparing", "generating", "checking"].includes(job.status);
  const printSettings = window.StudyBridgeCheatsheetPrint;
  const previewKeys = ["paper", "orientation", "columns", "fontSize", "marginMm", "monochrome"];
  let previewInputMode = "keyboard";
  let userId = "", jobs = [], capabilities = { video: false, configured: true }, selectedId = "", timer = 0, focus = null;
  let accountVersion = 0, jobRevision = 0;
  const deletedIds = new Set(), deletingIds = new Set();
  let context, loading = false, submitting = false, error = "", drafts = {}, skipCapture = false;
  const icon = (id) => `<svg aria-hidden="true"><use href="/classmates-icons.svg#${id}"></use></svg>`;
  function reset(owner = "") {
    clearTimeout(timer);
    ++accountVersion;
    deletedIds.clear();
    deletingIds.clear();
    userId = owner;
    context = null;
    jobs = [];
    selectedId = error = "";
    drafts = {};
    loading = submitting = skipCapture = false;
    focus = null;
  }
  function use(ctx) {
    if (userId !== ctx.userId) reset(ctx.userId);
    context = ctx;
    const key = ctx.tool === "cheatsheet" ? `cheatsheet:${ctx.courseId}` : ctx.tool;
    return drafts[key] ||= { prompt: "", courseId: ctx.tool === "cheatsheet" ? ctx.courseId : "", format: ctx.tool === "cheatsheet" ? "pdf" : ctx.tool === "sheets" ? "xlsx" : ctx.tool === "slides" ? "pptx" : "docx", size: "1024x1024", quality: "medium", parentId: "", files: [], print: { ...printSettings.defaults } };
  }
  function fileUrl(job, file, inline = false) { return `/api/creative/${job.id}/files/${file.id}${inline ? "?inline=1" : ""}`; }
  function capture() {
    if (skipCapture) { skipCapture = false; return; }
    if (!context || !document.getElementById("creativePrompt")) return;
    const draft = use(context);
    for (const [id, key] of [["creativePrompt", "prompt"], ["creativeFormat", "format"], ["creativeCourse", "courseId"], ["creativeSize", "size"], ["creativeQuality", "quality"]]) {
      const element = document.getElementById(id);
      if (element && !(context.tool === "cheatsheet" && key === "courseId")) draft[key] = element.value;
    }
    for (const key of Object.keys(printSettings.defaults)) {
      const element = document.getElementById(`print-${key}`);
      if (element) draft.print[key] = element.type === "checkbox" ? element.checked : element.type === "number" ? Number(element.value) : element.value;
    }
    const element = document.activeElement;
    focus = element?.id === "creativePrompt" ? [element.selectionStart, element.selectionEnd] : null;
  }
  function refresh(ctx) { skipCapture = true; ctx.render(); }
  function restoreFocus() {
    const element = document.getElementById("creativePrompt");
    if (focus && element) { element.focus({ preventScroll: true }); element.setSelectionRange(...focus); }
    focus = null;
  }
  function estimateText(print, parentId, createdAt) {
    const complex = Boolean(parentId) || print.sides === "double" || print.sheets > 1;
    const upperSeconds = complex ? 180 : 90;
    if (Date.now() - Date.parse(createdAt) >= upperSeconds * 1000) {
      return ui.text("已超过预计时间，任务仍在处理。");
    }
    return complex ? ui.text("预计共需 1–3 分钟，多页可能更久。") : ui.text("预计共需 30–90 秒。");
  }
  function canPoll() {
    return context?.visible() && !document.hidden && jobs.some(active);
  }
  function schedule() {
    clearTimeout(timer);
    if (!canPoll()) return;
    const version = accountVersion;
    timer = setTimeout(() => {
      if (version === accountVersion && canPoll()) void load(context, true);
    }, 2500);
  }
  async function load(ctx, quiet = false) {
    use(ctx);
    if (loading) return;
    loading = true;
    const owner = ctx.userId, version = accountVersion, revision = jobRevision;
    try {
      const pending = quiet && ctx.tool === "cheatsheet" && jobs.find(active);
      if (pending) {
        const result = await ctx.api(`/api/creative/${encodeURIComponent(pending.id)}`).catch(failure => {
          if (failure.status === 404) return { job: null };
          throw failure;
        });
        if (owner !== userId || version !== accountVersion || deletedIds.has(pending.id)) return;
        const index = jobs.findIndex(job => job.id === pending.id);
        if (index === -1) return;
        if (JSON.stringify(jobs[index]) === JSON.stringify(result.job)) {
          if (pending.cheatsheet && ctx.visible()) {
            const message = estimateText(pending.cheatsheet, pending.parentId, pending.createdAt);
            for (const node of document.querySelectorAll?.("[data-cheatsheet-eta]") || []) {
              if (node.dataset.cheatsheetEta === pending.id && node.textContent !== message) node.textContent = message;
            }
          }
          return;
        }
        if (result.job) jobs[index] = result.job;
        else jobs.splice(index, 1);
        if (ctx.visible()) ctx.render();
        return;
      }
      const [result, config] = await Promise.all([ctx.api("/api/creative"), ctx.api("/api/creative/capabilities")]);
      if (owner !== userId || version !== accountVersion || revision !== jobRevision) return;
      const changed = JSON.stringify(jobs) !== JSON.stringify(result.jobs || []) || JSON.stringify(capabilities) !== JSON.stringify(config);
      jobs = (result.jobs || []).filter(job => !deletedIds.has(job.id)); capabilities = config;
      if (changed && quiet && ctx.visible()) ctx.render();
    } catch (failure) { if (!quiet && owner === userId && version === accountVersion) error = failure.message; }
    finally { if (owner === userId && version === accountVersion) { loading = false; schedule(); } }
  }
  function html(ctx) {
    if (ctx.tool === "video") return ui.html`<p class="notice">StudyBridge 不支持任何形式的视频制作。</p>`;
    const draft = use(ctx), esc = ctx.esc;
    const image = ctx.tool === "images", cheat = ctx.tool === "cheatsheet";
    const matching = jobs.filter((job) => cheat ? job.cheatsheet && job.courseId === ctx.courseId : image ? job.kind === "image" : job.kind === "document" && !job.cheatsheet && (ctx.tool === "sheets" ? job.format === "xlsx" : ctx.tool === "slides" ? job.format === "pptx" : ["docx", "pdf"].includes(job.format)));
    const selected = matching.find((job) => job.id === selectedId) || matching[0];
    const pending = jobs.find(active);
    const parent = jobs.find((job) => job.id === draft.parentId);
    const missingCourse = cheat && !ctx.courses.some((course) => course.id === draft.courseId);
    const previews = selected?.status === "ready" ? selected.files?.filter((file) => file.extension === "png") || [] : [];
    const pdf = cheat && selected?.files?.find(file => file.extension === "pdf");
    const pdfUrl = pdf ? fileUrl(selected, pdf, true) + "#toolbar=1&view=Fit" : "";
    const printedPages = previews.map((file) => ui.html`<figure class="creative-preview"><a href="${pdfUrl || fileUrl(selected, file, true)}" ${cheat ? 'data-cheatsheet-open aria-haspopup="dialog"' : ""} target="_blank" rel="noopener noreferrer" title="放大预览"><img src="${fileUrl(selected, file, true)}" alt="${esc(file.name)}" loading="lazy"></a></figure>`).join("");
    const progress = cheat && selected && ({ preparing: "正在准备课程资料", generating: "正在制作 PDF 和预览图", checking: "正在检查并保存文件" })[selected.status];
    const estimate = cheat && pending?.cheatsheet && pending.courseId === ctx.courseId
      ? `<span data-cheatsheet-eta="${esc(pending.id)}">${estimateText(pending.cheatsheet, pending.parentId, pending.createdAt)}</span>` : "";
    const sample = cheat ? printSample(draft.print) : "";
    return ui.html`<section class="creative-workspace${cheat ? " cheatsheet-workspace" : ""}">
      <div class="creative-input">
        <div class="creative-heading"><h2>${cheat ? "Cheatsheet PDF" : image ? ui.text("图片") : ctx.tool === "sheets" ? ui.text("Excel 表格") : ctx.tool === "slides" ? ui.text("PowerPoint 演示") : ui.text("文档")}</h2>${cheat ? `<p class="creative-course-label">${esc(ctx.courses.find((course) => course.id === ctx.courseId)?.name || ui.text("未选择课程"))}</p>` : ""}</div>
        ${cheat ? ui.markup('<p class="muted">选择课程后，AI 会结合该课程已上传的资料和历史图片，并使用已保存的 Learning Style。生成后可点“继续修改”。</p>') : ""}
        ${cheat ? ui.html`<div class="creative-settings"><label for="creativeCourse">选择课程<select id="creativeCourse" aria-describedby="creativeCourseHelp"><option value="" disabled ${missingCourse ? "selected" : ""}>${ctx.courses.length ? ui.text("请选择课程") : ui.text("暂无课程")}</option>${ctx.courses.map((course) => `<option value="${esc(course.id)}" ${draft.courseId === course.id ? "selected" : ""}>${esc(course.name)}</option>`).join("")}</select></label></div><p id="creativeCourseHelp" class="muted">${missingCourse ? ui.text("请先在学习区添加课程，再选择课程制作。") : ui.text("自动读取所选课程的资料；草稿、打印设置和作品记录按课程分别保留。")}</p>` : ""}
        ${parent ? ui.html`<div class="creative-revision"><span>修改上一版 · ${esc(parent.format.toUpperCase())}</span><button class="creative-icon" data-action="creative-new" title="取消修改，创建新作品" aria-label="创建新作品">${icon("back")}</button></div>` : ""}
        <label for="creativePrompt">${parent ? ui.text("修改要求") : ui.text("生成要求")}</label>
        <textarea id="creativePrompt" maxlength="6000" rows="7" placeholder="${image ? ui.text("描述画面、风格和需要保留的细节") : ui.text("填写主题、用途、语言、篇幅和格式要求")}">${esc(draft.prompt)}</textarea>
        ${cheat ? printForm(draft.print) : `<div class="creative-settings">
          ${image ? ui.html`<label>尺寸<select id="creativeSize">${[["1024x1024", ui.text("正方形")], ["1536x1024", ui.text("横向")], ["1024x1536", ui.text("纵向")]].map(([value, label]) => `<option value="${value}" ${draft.size === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><label>质量<select id="creativeQuality">${[["low", ui.text("标准")], ["medium", ui.text("精细")], ["high", ui.text("高质量")]].map(([value, label]) => `<option value="${value}" ${draft.quality === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>` : ui.html`${ctx.tool === "docs" ? ui.html`<label>格式<select id="creativeFormat"><option value="docx" ${draft.format === "docx" ? "selected" : ""}>Word (.docx)</option><option value="pdf" ${draft.format === "pdf" ? "selected" : ""}>PDF (.pdf)</option></select></label>` : ""}<label>课程资料<select id="creativeCourse"><option value="">不使用课程资料</option>${ctx.courses.map((course) => `<option value="${esc(course.id)}" ${draft.courseId === course.id ? "selected" : ""}>${esc(course.name)}</option>`).join("")}</select></label>`}
        </div>`}
        ${cheat ? `<div class="cheatsheet-mobile-preview">${sample}</div>` : ""}
        <label class="creative-upload">${icon("attach")}<span>${image ? ui.text("参考图片") : ui.text("参考文件")}</span><input id="creativeFiles" type="file" multiple accept="${image ? ".png,.jpg,.jpeg,.webp" : ".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"}"></label>
        ${draft.files.length ? ui.html`<div class="creative-sources">${draft.files.map((file) => `<span>${esc(file.name)}</span>`).join("")}<button class="creative-icon" data-action="creative-clear-files" title="移除参考文件" aria-label="移除参考文件">${icon("trash")}</button></div>` : ""}
        <div class="creative-submit"><button class="primary" data-action="creative-generate" ${missingCourse || pending || submitting ? "disabled" : ""}>${icon("send")}${submitting ? ui.text("提交中") : parent ? ui.text("生成修改版") : ui.text("生成")}</button>${pending ? ui.html`<button class="creative-icon" data-action="creative-cancel" data-id="${pending.id}" title="取消生成" aria-label="取消生成">${icon("stop")}</button><span role="status"><span class="reply-spinner" aria-hidden="true"></span>${ui.text(labels[pending.status] || "准备中")} ${estimate}</span>` : cheat && submitting === draft ? `<span role="status">${estimateText(draft.print, draft.parentId)}</span>` : ""}</div>
        ${error ? `<p class="creative-error" role="alert">${esc(error)}</p>` : ""}
        <div class="creative-history-heading"><h3>作品记录</h3><button class="creative-icon" data-action="creative-refresh" title="刷新记录" aria-label="刷新记录">${icon("refresh")}</button></div>
        <div class="creative-history">${matching.length ? matching.map((job) => { const select = `<button type="button" class="creative-history-item ${selected?.id === job.id ? "selected" : ""}" data-action="creative-select" data-id="${esc(job.id)}"><span>${esc(job.request || job.prompt)}</span><small>${job.format.toUpperCase()} · ${ui.text(labels[job.status] || "准备中")}</small></button>`; return image ? `<div class="creative-history-row">${select}${!active(job) ? `<button type="button" class="creative-icon creative-history-delete" data-action="creative-delete" data-id="${esc(job.id)}" title="${ui.text("删除作品")}" aria-label="${esc(ui.message`删除作品：${job.request || job.prompt}`)}" ${deletingIds.has(job.id) ? "disabled" : ""}>${icon("trash")}</button>` : ""}</div>` : select; }).join("") : ui.html`<p class="muted">暂无作品</p>`}</div>
      </div>
      <div class="creative-result">
        <div class="creative-result-heading"><h2>${selected ? selected.format.toUpperCase() : ui.text("预览")}</h2>${selected ? `<div class="creative-result-actions">${selected.status === "ready" ? ui.html`${pdfUrl ? ui.html`<a class="creative-icon" href="${pdfUrl}" target="_blank" rel="noopener noreferrer" title="打开 PDF 查看器预览和打印" aria-label="预览和打印 PDF">${icon("print")}</a>` : ""}<button class="creative-icon" data-action="creative-revise" data-id="${selected.id}" title="继续修改" aria-label="继续修改">${icon("refresh")}</button>` : ""}${!active(selected) ? ui.html`<button class="creative-icon" data-action="creative-delete" data-id="${selected.id}" title="删除作品" aria-label="删除作品">${icon("trash")}</button>` : ""}</div>` : ""}</div>
        ${selected ? `<p class="creative-result-status" role="status">${active(selected) ? '<span class="reply-spinner" aria-hidden="true"></span>' : ""}${ui.text(progress || labels[selected.status] || "准备中")} ${progress && selected.id === pending?.id ? estimate : ""}</p>${selected.error ? `<p class="creative-error" role="alert">${esc(selected.error)}</p>` : ""}${selected.allowanceRefund?.status === "refunded" ? `<p class="muted" role="status">${ui.text("本次失败任务不扣额度，预占及相关扣额已退还。")}</p>` : selected.allowanceRefund?.status === "needs_review" ? `<p class="muted" role="status">${ui.text("该历史任务的扣额需要核对，尚未自动退还。")}</p>` : ""}${selected.files?.length ? `<div class="creative-downloads">${selected.files.map((file) => ui.html`<a href="${fileUrl(selected, file)}" class="creative-download" title="下载 ${esc(file.name)}">${icon("download")}<span>${esc(file.name)}</span><small>${Math.max(1, Math.round(file.size / 1024))} KB</small></a>`).join("")}</div>` : ""}${selected.summary ? `<div class="creative-summary">${window.StudyBridgeMarkdown.render(selected.summary)}</div>` : ""}` : ""}
        ${cheat ? `<div class="cheatsheet-preview-stage${progress ? " is-generating" : ""}${previews.length ? " has-printed-pages" : ""}">${sample}${previews.length ? `<div class="cheatsheet-printed-pages">${printedPages}</div>` : ""}</div>` : selected ? printedPages : `<div class="creative-empty">${ui.text("暂无预览")}</div>`}
        ${cheat && previews.length ? ui.html`<dialog class="cheatsheet-viewer" aria-label="放大预览"><div class="cheatsheet-viewer-bar">${pdfUrl ? ui.html`<a href="${pdfUrl}" target="_blank" rel="noopener noreferrer">预览和打印 PDF</a>` : ""}<form method="dialog"><button type="submit" autofocus>关闭</button></form></div><img alt=""></dialog>` : ""}
      </div>
    </section>`;
  }
  async function handle(button, ctx) {
    if (ctx.tool === "video" || ctx.isCurrent?.() === false) return true;
    capture();
    const draft = use(ctx), action = button.dataset.action, id = button.dataset.id;
    const version = accountVersion;
    const current = () => version === accountVersion && ctx.isCurrent?.() !== false;
    error = "";
    try {
      if (action === "creative-generate") {
        if (submitting) return;
        if (ctx.tool === "cheatsheet" && !ctx.courses.some((course) => course.id === draft.courseId)) throw new Error(ui.text("请先选择课程。"));
        submitting = draft; refresh(ctx);
        try {
          const submitted = { ...draft, print: { ...draft.print } };
          await ctx.beforeGenerate?.();
          if (!current()) return;
          const attachments = await ctx.readFiles(submitted.files);
          if (!current()) return;
          const { job } = await ctx.api("/api/creative", { method: "POST", body: { kind: ctx.tool === "images" ? "image" : "document", format: submitted.format, prompt: submitted.prompt, parentId: submitted.parentId, courseId: ctx.tool === "images" ? "" : submitted.courseId, size: submitted.size, quality: submitted.quality, ...(ctx.tool === "cheatsheet" ? { cheatsheet: printSettings.normalize(submitted.print) } : {}), attachments } });
          if (!current()) return;
          ++jobRevision;
          jobs = [job, ...jobs.filter(row => row.id !== job.id)];
          selectedId = job.id;
          // File selection replaces the array. Do not clear files picked for the next job.
          if (draft.files === submitted.files) draft.files = [];
          if (draft.parentId === submitted.parentId) draft.parentId = "";
        } finally { if (version === accountVersion) submitting = false; }
      } else if (action === "creative-select") selectedId = id;
      else if (action === "creative-cancel") await ctx.api(`/api/creative/${id}/cancel`, { method: "POST" });
      else if (action === "creative-delete") {
        const job = jobs.find(job => job.id === id);
        if (!job || active(job) || deletingIds.has(id)) return;
        deletingIds.add(id);
        try {
          const removed = await ctx.confirmDelete(job, async () => {
            if (!current()) throw new Error(ui.text("登录账号已改变，请重新打开作品记录。"));
            await ctx.api(`/api/creative/${encodeURIComponent(id)}`, { method: "DELETE" });
            if (!current()) return null;
            deletedIds.add(id);
            jobs = jobs.filter(job => job.id !== id);
            if (selectedId === id) selectedId = "";
            for (const saved of Object.values(drafts)) if (saved.parentId === id) saved.parentId = "";
            return true;
          });
          if (!removed || !current()) return;
        } finally { if (version === accountVersion) deletingIds.delete(id); }
      } else if (action === "creative-revise") {
        const parent = jobs.find((job) => job.id === id);
        draft.parentId = id; draft.prompt = ""; draft.files = [];
        draft.format = parent?.format || draft.format; draft.courseId = parent?.courseId || "";
        draft.size = parent?.size || draft.size; draft.quality = parent?.quality || draft.quality;
        if (parent?.cheatsheet) draft.print = { ...parent.cheatsheet };
      }
      else if (action === "creative-new") { draft.parentId = ""; draft.prompt = ""; }
      else if (action === "creative-clear-files") draft.files = [];
      else if (action === "creative-refresh") await load(ctx);
    } catch (failure) {
      if (!current()) return;
      error = failure.message;
    }
    if (!current()) return;
    if (ctx.visible()) {
      // Only these synchronous commands deliberately replace the existing controls.
      if (action === "creative-new" || action === "creative-revise") refresh(ctx);
      else ctx.render();
      if (action === "creative-delete") document.querySelector?.(".creative-history-item.selected, .creative-history-heading button")?.focus({ preventScroll: true });
    }
    schedule();
  }
  function printSampleStyle(settings) {
    const { width, height, columns, fontSize, marginPt, gutterPt } = printSettings.plan(settings);
    return {
      "--sheet-ratio": width / height,
      "--sheet-columns": columns,
      "--sheet-font": `${fontSize / width * 100}cqw`,
      "--sheet-margin-x": `${marginPt / width * 100}%`,
      "--sheet-margin-y": `${marginPt / height * 100}%`,
      "--sheet-gutter": `${gutterPt / width * 100}cqw`
    };
  }
  function printSample(settings) {
    const valid = {};
    for (const key of previewKeys) {
      try { valid[key] = printSettings.normalize({ [key]: settings[key] })[key]; }
      catch { valid[key] = printSettings.defaults[key]; }
    }
    const style = Object.entries(printSampleStyle(valid)).map(([key, value]) => `${key}:${value}`).join(";");
    const sections = [
      ["描述统计", "均值 x̄ = Σx / n。先排序，再找中位数。数据偏斜或有离群值时，优先查看中位数和四分位距 IQR。"],
      ["概率规则", "已知 B，使用 P(A | B) = P(A ∩ B) / P(B)。先确认 P(B) > 0。独立事件可以相乘，互斥事件的交集为零。"],
      ["抽样与标准误", "独立抽样时，样本均值的标准误为 σ / √n。总体标准差未知时可用样本标准差 s 估计。"],
      ["置信区间", "估计值 ± 临界值 × 标准误。先判断参数是均值还是比例，再检查对应方法的使用条件。"],
      ["选择检验", "同一对象测两次，先求差，再用配对 t 检验。两个互相独立的样本均值，可考虑 Welch t 检验。"],
      ["线性回归", "预测值 ŷ = b₀ + b₁x。斜率是 x 每增加一个单位时，预测值的变化量。避免外推到观察范围之外。"]
    ].map(([title, text]) => `<p><strong>${ui.text(title)}</strong>　${ui.text(text)}</p>`).join("");
    return `<div class="cheatsheet-sheet" data-print-sample data-monochrome="${valid.monochrome}" style="${style}" aria-hidden="true"><div class="cheatsheet-sheet-copy">${sections.repeat(16)}</div></div>`;
  }
  function updatePrintSample(event) {
    const form = event.target.closest?.(".cheatsheet-settings");
    if (!form || !previewKeys.some((key) => event.target.id === `print-${key}`)) return;
    const settings = {};
    for (const key of previewKeys) {
      const field = form.querySelector(`#print-${key}`);
      if (field.type === "number" && (!field.value || !field.validity.valid)) return;
      settings[key] = field.type === "checkbox" ? field.checked : field.type === "number" ? field.valueAsNumber : field.value;
    }
    const workspace = form.closest(".cheatsheet-workspace");
    const style = printSampleStyle(settings);
    for (const sheet of workspace.querySelectorAll("[data-print-sample]")) {
      for (const [key, value] of Object.entries(style)) sheet.style.setProperty(key, value);
      sheet.dataset.monochrome = settings.monochrome;
    }
  }
  function previewField(event) { return event.target.closest?.("[data-print-preview]"); }
  for (const [eventName, active] of [["pointerover", true], ["pointerout", false]]) {
    document.addEventListener(eventName, (event) => {
      const label = previewField(event);
      if (!label || event.pointerType === "touch" || label.contains(event.relatedTarget)) return;
      label.closest(".cheatsheet-workspace").toggleAttribute("data-print-hover", active);
    });
  }
  document.addEventListener("pointerdown", (event) => {
    previewInputMode = event.pointerType === "touch" ? "touch" : "mouse";
    const workspace = previewField(event)?.closest(".cheatsheet-workspace");
    workspace?.toggleAttribute("data-print-focus", previewInputMode === "touch");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab") previewInputMode = "keyboard";
    const workspace = previewField(event)?.closest(".cheatsheet-workspace");
    if (!workspace) return;
    if (event.key === "Escape") workspace.removeAttribute("data-print-focus");
    else if ((event.key.length === 1 || ["ArrowUp", "ArrowDown", "Backspace", "Delete"].includes(event.key)) && !workspace.hasAttribute("data-print-hover")) {
      workspace.setAttribute("data-print-focus", "");
    }
  });
  for (const [eventName, active] of [["focusin", true], ["focusout", false]]) {
    document.addEventListener(eventName, (event) => {
      const workspace = previewField(event)?.closest(".cheatsheet-workspace");
      workspace?.toggleAttribute("data-print-focus", active && previewInputMode !== "mouse");
    });
  }
  document.addEventListener("click", event => {
    const link = event.target.closest?.("[data-cheatsheet-open]");
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const dialog = link.closest(".cheatsheet-workspace").querySelector(".cheatsheet-viewer");
    if (!dialog?.showModal) return;
    event.preventDefault();
    const thumbnail = link.querySelector("img"), page = dialog.querySelector("img");
    function sizeViewer() {
      if (page.naturalHeight) dialog.style.setProperty("--page-ratio", page.naturalWidth / page.naturalHeight);
    }
    page.onload = sizeViewer;
    if (thumbnail.naturalHeight) dialog.style.setProperty("--page-ratio", thumbnail.naturalWidth / thumbnail.naturalHeight);
    page.src = thumbnail.src;
    page.alt = thumbnail.alt;
    dialog.showModal();
  });
  document.addEventListener("input", updatePrintSample);
  document.addEventListener("change", (event) => {
    updatePrintSample(event);
    if (!context) return;
    if (event.target.id === "creativeCourse" && context.tool === "cheatsheet") {
      capture();
      error = "";
      context.selectCourse(event.target.value);
      return;
    }
    if (event.target.id !== "creativeFiles") return;
    capture(); use(context).files = Array.from(event.target.files || []); context.render();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) schedule(); });
  function printForm(settings) {
    const select = (key, label, choices) => `<label>${label}<select id="print-${key}">${choices.map(([value, text]) => `<option value="${value}" ${settings[key] === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
    return ui.html`<div class="creative-settings cheatsheet-settings">
      ${select("paper", ui.text("纸张"), [["A4", "A4"], ["Letter", "Letter"]])}
      ${select("orientation", ui.text("方向"), [["portrait", ui.text("纵向")], ["landscape", ui.text("横向")]])}
      ${select("sides", ui.text("打印面数"), [["single", ui.text("单面")], ["double", ui.text("双面")]])}
      <label>纸张数量<input id="print-sheets" type="number" min="1" max="4" step="1" value="${settings.sheets}"></label>
      <label data-print-preview>分栏<input id="print-columns" type="number" min="1" max="3" step="1" value="${settings.columns}"></label>
      <label data-print-preview>最小字号 (pt)<input id="print-fontSize" type="number" min="8" max="14" step="0.5" value="${settings.fontSize}"></label>
      <label data-print-preview>边距 (mm)<input id="print-marginMm" type="number" min="5" max="20" step="1" value="${settings.marginMm}"></label>
      <label class="cheatsheet-monochrome" data-print-preview><input id="print-monochrome" type="checkbox" ${settings.monochrome ? "checked" : ""}>黑白版</label>
    </div>`;
  }
  window.StudyBridgeCreativeTools = { html, load, handle, capture, reset, restoreFocus, select: id => { selectedId = id; }, stop: () => clearTimeout(timer), videoEnabled: () => false };
})();
