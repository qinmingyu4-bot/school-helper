"use strict";

window.StudyBridgeModules.adminMembership = function ({
  $, adminMembershipPending, appearanceController, features, root, runtime, state, studyThinking, ui
}) {
  function applyMembership(tier) {
    if (!state.user || !["standard", "plus", "pro", "admin", "co-admin"].includes(tier)) return;
    if (state.user.membershipTier !== tier) {
      state.user = { ...state.user, membershipTier: tier };
      runtime.membershipGeneration++;
      globalThis.StudyBridgeDocsStudy?.syncLevel();
      globalThis.StudyBridgeLecture?.syncLevel();
      const select = $("studyThinkingEffort");
      if (select) {
        const advancedThinking = features.studyComposer.canUseAdvancedThinking();
        for (const option of select.options) option.disabled = Boolean(studyThinking.levels[option.value]?.plusOnly && !advancedThinking);
        select.value = features.studyComposer.studyThinkingEffort();
      }
    }
    root.querySelectorAll("[data-current-membership]").forEach((badge) => { badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier); });
    appearanceController.refreshMembership(tier);
  }

  function updateAdminMembershipLabels() {
    const users = state.admin?.users || [], byId = new Map(users.map(user => [user.id, user]));
    const count = root.querySelector("[data-membership-count]");
    if (count) count.textContent = features.adminDashboard.adminMembershipCount(users);
    root.querySelectorAll("[data-membership-user-row]").forEach((row) => {
      const user = byId.get(row.dataset.membershipUserRow); if (!user) return;
      const tier = features.adminDashboard.managedLevel(user), badge = row.querySelector(".membership-badge"), button = row.querySelector('[data-action="set-user-membership"]');
      badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier);
      if (!button) return;
      const select = row.querySelector("[data-user-level]"), current = tier;
      if (select.dataset.current !== current) {
        select.dataset.current = current;
        select.value = current;
      }
      select.disabled = adminMembershipPending.has(user.id);
      button.disabled = select.disabled || select.value === current;
    });
  }

  function mergeAdminMembership(overview) {
    const fresh = new Map(overview.users.map(user => [user.id, user]));
    for (const user of state.admin?.users || []) {
      const value = fresh.get(user.id); if (!value) continue;
      user.lastSeenAt = value.lastSeenAt; user.membershipTier = value.membershipTier; user.role = value.role;
    }
    state.admin.membershipCsrfToken = overview.membershipCsrfToken;
    features.coreActivity.updateAdminActivityLabels(); updateAdminMembershipLabels();
  }

  return {
    applyMembership, mergeAdminMembership, updateAdminMembershipLabels
  };
};
