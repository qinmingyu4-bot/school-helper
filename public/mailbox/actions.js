"use strict";

window.StudyBridgeModules.mailboxActions = function ({
  appearanceController, mailboxView, onAction
}) {
  onAction("mailbox-settings", async () => {
    appearanceController.open();
    document.querySelector('.settings-dialog [data-settings-section="mailbox"]')?.click();
  });

  onAction("draft-email", async () => {
    await mailboxView.reply.generate();
  });

  onAction("mailbox-*", async (button, action) => {
    await mailboxView.action(button);
    if (action === "mailbox-view" && ["reply", "learning"].includes(button.dataset.view)) document.getElementById(`mailbox-${button.dataset.view}-button`)?.focus({ preventScroll: true });
  });
};
