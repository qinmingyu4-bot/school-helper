"use strict";

const fs = require("fs/promises");
const { validEmail } = require("../email-verification");

module.exports = function createEmail({ adminEmails, nodemailer, privateBeta }) {
  function feedbackRecipient() {
    const address = String(process.env.FEEDBACK_EMAIL_TO ?? adminEmails()[0] ?? "").trim();
    return validEmail(address) && !/[<>,;:"()]/.test(address) ? address : "";
  }

  function feedbackOrigin() {
    try {
      const url = new URL(process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL);
      if (["https:", "http:"].includes(url.protocol)) return url.origin;
    } catch { /* Fall back to the official console for notification links. */ }
    return "https://studybridge.ink";
  }

  async function sendEmail({ to, subject, text, html }) {
    if (privateBeta && process.env.BETA_LOCAL_MAIL) {
      await fs.writeFile(process.env.BETA_LOCAL_MAIL, `To: ${to}\n${subject}\n\n${text}\n`, { mode: 0o600 });
      return;
    }
    if (!nodemailer) throw Object.assign(new Error("Email sender is unavailable."), { emailSetup: true });
    const host = process.env.SMTP_HOST;
    const portNumber = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.MAIL_FROM || process.env.SMTP_FROM || user;
    if (!host || !from || (user && !pass)) throw Object.assign(new Error("Email delivery is not configured."), { emailSetup: true });

    const transporter = nodemailer.createTransport({
      host,
      port: portNumber,
      secure: process.env.SMTP_SECURE === "true" || portNumber === 465,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      auth: user ? { user, pass } : undefined
    });

    await transporter.sendMail({ from, to, subject, text, html });
  }

  function emailDeliveryConfigured() {
    const host = String(process.env.SMTP_HOST || "").trim();
    const user = String(process.env.SMTP_USER || "").trim();
    const pass = String(process.env.SMTP_PASS || "").trim();
    const from = String(process.env.MAIL_FROM || process.env.SMTP_FROM || user).trim();
    return Boolean(nodemailer && host && from && (!user || pass));
  }

  return { emailDeliveryConfigured, sendEmail, feedbackRecipient, feedbackOrigin };
};
