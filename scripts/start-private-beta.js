const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { parseEnv } = require("node:util");

const root = path.resolve(__dirname, "..");
const file = process.env.BETA_CONFIG_FILE || path.join(root, ".env.beta");
const config = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {};
// The private service stores these two values beside its main config.
// The sidecar may neither enable login nor change the service or data root.
const wechatFile = path.join(path.dirname(file), "wechat.env");
if (config.STUDYBRIDGE_WECHAT_LOGIN === "beta" && fs.existsSync(wechatFile)) {
  const wechat = parseEnv(fs.readFileSync(wechatFile, "utf8"));
  if (!wechat.WECHAT_OA_APP_ID?.trim() || !wechat.WECHAT_OA_APP_SECRET?.trim()) {
    throw new Error("Incomplete private beta WeChat settings.");
  }
  config.WECHAT_OA_APP_ID = wechat.WECHAT_OA_APP_ID;
  config.WECHAT_OA_APP_SECRET = wechat.WECHAT_OA_APP_SECRET;
}
const origin = new URL(config.APP_BASE_URL || "http://127.0.0.1:4361");
const preview = origin.protocol === "http:" && origin.hostname === "127.0.0.1";
if (origin.href !== origin.origin + "/" || origin.username || origin.password ||
    (!preview && origin.protocol !== "https:") || ["studybridge.ink", "www.studybridge.ink"].includes(origin.hostname)) {
  throw new Error("Set APP_BASE_URL to a dedicated HTTPS beta origin or an HTTP 127.0.0.1 preview.");
}
const owner = (config.BETA_OWNER_EMAIL || (preview ? "owner@example.test" : "")).trim().toLowerCase();

if (!preview && (!config.SMTP_HOST || !(config.MAIL_FROM || config.SMTP_FROM || config.SMTP_USER))) {
  throw new Error("Set beta SMTP_HOST and sender before serving an HTTPS beta.");
}
if (!preview || config.BETA_ROLE_ORIGIN) {
  const authority = new URL(config.BETA_ROLE_ORIGIN || "https://studybridge.ink");
  if (authority.href !== authority.origin + "/" || authority.origin === origin.origin ||
      !(authority.protocol === "https:" || (preview && authority.protocol === "http:" && authority.hostname === "127.0.0.1")) ||
      (config.BETA_ROLE_KEY || "").length < 32) {
    throw new Error("Set the main-site BETA_ROLE_ORIGIN and a shared BETA_ROLE_KEY of at least 32 characters.");
  }
  config.BETA_ROLE_ORIGIN = authority.origin;
}
const directory = path.resolve(root, config.BETA_DATA_DIR || ".data/private-beta");
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const secretFile = path.join(directory, "session.key");
try { fs.writeFileSync(secretFile, randomBytes(48).toString("hex"), { flag: "wx", mode: 0o600 }); }
catch (error) { if (error.code !== "EEXIST") throw error; }
const secret = fs.readFileSync(secretFile, "utf8").trim();
if (!/^[a-f0-9]{96}$/.test(secret)) throw new Error("Invalid private beta session key.");

// Load integrations exclusively from the beta configuration, even in a shell used for production.
for (const key of Object.keys(process.env)) {
  if (!["HOME", "PATH", "TMPDIR", "TEMP", "TMP", "LANG", "TZ", "SystemRoot"].includes(key)) delete process.env[key];
}
Object.assign(process.env, config, {
  STUDYBRIDGE_PRIVATE_BETA: "true", STUDYBRIDGE_DB: "local", SESSION_SECRET: secret,
  LOCAL_DB_FILE: path.join(directory, "beta.json"), LOCAL_DB_BACKUP_DIR: path.join(directory, "backups"),
  BETA_OWNER_EMAIL: owner, ADMIN_EMAILS: owner, BETA_LOCAL_MAIL: preview && !config.SMTP_HOST ? path.join(directory, "latest-email.txt") : "",
  APP_BASE_URL: origin.origin, PORT: preview ? origin.port || "80" : config.PORT || "4361",
  NODE_ENV: preview ? "development" : "production",
  REQUIRE_EMAIL_VERIFICATION: "true", ALLOW_EMAIL_CODE_FALLBACK: "false"
});
if (!require("../lib/email-verification").validEmail(owner)) throw new Error("Set BETA_OWNER_EMAIL.");
require("../server");
