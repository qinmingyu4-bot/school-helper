(function (root) {
  "use strict";
  // The server adds a content hash. Keep this URL compatible with older open tabs.
  const src = "/assets/grade-planner.v1.js";
  let loading;

  function load() {
    if (root.StudyBridgeGradePlanner?.mount) return Promise.resolve(root.StudyBridgeGradePlanner);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      function finish() {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        const planner = root.StudyBridgeGradePlanner;
        if (planner?.mount) resolve(planner);
        else reject(new Error("Grade planner unavailable"));
      }
      const timer = setTimeout(finish, 15000);
      script.src = src;
      script.onload = script.onerror = finish;
      document.head.append(script);
    }).finally(() => { loading = null; });
    return loading;
  }

  async function mount(host) {
    if (!host?.isConnected || host.dataset.gradeLoad || host.dataset.mounted) return;
    const owner = host.dataset.userId;
    const current = () => host.isConnected && host.dataset.userId === owner;
    const en = () => document.documentElement.lang.startsWith("en");
    host.dataset.gradeLoad = "pending";
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    message.textContent = en() ? "Loading grade planner…" : "正在打开成绩规划…";
    // The slotted checklist belongs to the workspace, not the lazy-loaded planner.
    const daily = host.querySelector?.(":scope > .daily-entry");
    const status = (...nodes) => host.replaceChildren(...(daily ? [daily] : []), ...nodes);
    status(message);
    try {
      const planner = await load();
      if (!current()) return;
      message.remove();
      await planner.mount(host);
    } catch {
      if (!current()) return;
      host.dataset.gradeLoad = "failed";
      message.textContent = en() ? "Could not open grade planner." : "暂时无法打开成绩规划。";
      const refresh = document.createElement("button");
      refresh.type = "button";
      refresh.textContent = en() ? "Reload page" : "刷新页面";
      refresh.onclick = () => { if (current()) root.location.reload(); };
      // A partially mounted editor may own a draft. Never discard it automatically.
      if (host.shadowRoot) {
        host.shadowRoot.append(message, refresh);
        return;
      }
      const retry = document.createElement("button");
      retry.type = "button";
      retry.dataset.gradeRetry = "";
      retry.textContent = en() ? "Retry" : "重试";
      retry.onclick = () => {
        if (!current() || host.dataset.gradeLoad !== "failed") return;
        delete host.dataset.gradeLoad;
        void mount(host);
      };
      status(message, retry, refresh);
    }
  }

  root.StudyBridgeGradeLoader = { mount };
})(window);
