"use strict";

window.StudyBridgeModules.adminDashboard = function ({
  $, VERSION, adminMembershipPending, adminUsage, api, esc, features, feedbackView, isAdmin, loadPage, onActions,
  root, runtime, serverMonitor, setToast, state, teamWorkspace, ui, userActivity
}) {
  const { adminPage, directory: adminDirectory, section: adminSection, managedLevel, adminMembershipCount, adminActions, refreshAdminMembership } = window.StudyBridgeAdminPage({
    ui, state, esc, pageHeader: features.coreShell.pageHeader, isAdmin, formatDate: features.coreText.formatDate, userActivity, adminUsage,
    feedbackView, releaseQueueHtml: (...args) => features.adminReleases.releaseQueueHtml(...args), serverMonitor, teamWorkspace, VERSION,
    storage: window.StudyBridgeStorage,
    api, $, render: (...args) => features.coreRender.render(...args), setToast, loadPage, confirmGift: (...args) => features.adminReleases.confirmGift(...args), alert: message => window.alert(message),
    root, applyMembership: (...args) => features.adminMembership.applyMembership(...args), updateAdminMembershipLabels: (...args) => features.adminMembership.updateAdminMembershipLabels(...args), mergeAdminMembership: (...args) => features.adminMembership.mergeAdminMembership(...args), adminMembershipPending,
    getVisit: () => runtime.pageLoadGeneration
  });

  async function switchAdminSection(id, push) {
    if (state.mode !== "admin" || state.page !== "admin" || !isAdmin()) return;
    const section = adminSection(id);
    if (section === adminSection() && push) return;
    state.adminSection = section;
    if (push) history.pushState(history.state, "", "/app?page=admin&section=" + state.adminSection);
    await loadPage("admin");
    if (state.mode !== "admin" || !isAdmin() || section !== adminSection()) return;
    const workspace = root.querySelector(".admin-workspace");
    if (!workspace) return;
    workspace.scrollTop = 0;
    if (window.matchMedia("(max-width: 900px)").matches) window.scrollTo(0, 0);
    const title = workspace.querySelector("h1");
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
  }
  root.addEventListener("click", event => {
    const link = event.target.closest("a[data-admin-section]");
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button) return;
    event.preventDefault();
    const directory = link.closest("#developerDirectory");
    if (directory) {
      directory.open = false;
      if (link.dataset.adminSection === adminSection()) directory.querySelector("summary").focus({ preventScroll: true });
    }
    switchAdminSection(link.dataset.adminSection, true);
  });
  function dismissDeveloperDirectory(event) {
    const directory = $("developerDirectory");
    if (directory?.open && !directory.contains(event.target)) directory.open = false;
  }
  document.addEventListener("pointerdown", dismissDeveloperDirectory, true);
  document.addEventListener("focusin", dismissDeveloperDirectory);
  window.matchMedia("(max-width: 900px)").addEventListener("change", () => {
    const directory = $("developerDirectory");
    if (directory) directory.open = false;
  });
  window.addEventListener("popstate", () => {
    const query = new URLSearchParams(location.search);
    if (query.get("page") === "admin") switchAdminSection(query.get("section"), false);
  });
  onActions(adminActions);

  return {
    adminDirectory, adminMembershipCount, adminPage, adminSection, managedLevel,
    refreshAdminMembership
  };
};
