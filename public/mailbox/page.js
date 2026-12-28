"use strict";

window.StudyBridgeModules.mailboxPage = function ({
  features, mailboxView, ui
}) {
  function emailPage() {
    return `${features.coreShell.pageHeader("EMAIL ASSISTANT", ui.text("邮箱助手"), ui.text("读懂来信，写好回复，跟进重要安排。"))}${mailboxView.html()}`;
  }

  return {
    emailPage
  };
};
