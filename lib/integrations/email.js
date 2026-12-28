"use strict";
const fs = require("fs/promises");

function createEmail({
  privateBeta, nodemailer
}) {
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

  return {
    sendEmail
  };
}

module.exports = { createEmail };
