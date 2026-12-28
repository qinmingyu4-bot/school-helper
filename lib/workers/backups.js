"use strict";
const crypto = require("crypto");
const fsSync = require("fs");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");

function createBackups({
  db, drain, appRoot
}) {
  const localBackupDisabled = process.env.LOCAL_DB_BACKUP_DISABLED === "true";
  const backupHours = Number(process.env.LOCAL_DB_BACKUP_INTERVAL_HOURS || 6);
  const localBackupIntervalHours = Number.isFinite(backupHours) && backupHours <= 596 ? Math.max(1, backupHours) : 6;
  const retentionSetting = Number(process.env.LOCAL_DB_BACKUP_RETENTION || 72);
  const localBackupRetention = Number.isSafeInteger(retentionSetting) ? Math.max(3, retentionSetting) : 72;

  function localDatabaseFilePath() {
    return db.local?.file || path.resolve(process.env.LOCAL_DB_FILE || ".data/studybridge.json");
  }

  function localBackupDirectory() {
    return path.resolve(process.env.LOCAL_DB_BACKUP_DIR || path.join(path.dirname(localDatabaseFilePath()), "backups"));
  }

  function displayPath(filePath) {
    if (!filePath) return "";
    const normalized = path.resolve(filePath);
    const home = os.homedir();
    if (normalized.startsWith(home)) return `~${normalized.slice(home.length)}`;
    if (normalized.startsWith(appRoot)) return `.${normalized.slice(appRoot.length)}`;
    return normalized;
  }

  function backupFileName(reason = "auto") {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const cleanReason = String(reason || "auto").replace(/[^a-z0-9_-]+/gi, "-").slice(0, 24) || "auto";
    return `studybridge-${stamp}-${cleanReason}-${crypto.randomUUID()}.json`;
  }

  async function listLocalBackups() {
    const backupDir = localBackupDirectory();
    try {
      const live = await fs.realpath(localDatabaseFilePath()).catch(() => null);
      const parent = await fs.realpath(backupDir);
      if (live && path.dirname(live) === parent) return [];
      const names = await fs.readdir(backupDir);
      const rows = await Promise.all(
        names
          .filter((name) => /^studybridge-.+\.json$/i.test(name))
          .map(async (name) => {
            const filePath = path.join(backupDir, name);
            const stat = await fs.stat(filePath);
            return { name, filePath, mtimeMs: stat.mtimeMs, mtime: stat.mtime.toISOString(), bytes: stat.size };
          })
      );
      return rows.sort((a, b) => b.mtimeMs - a.mtimeMs);
    } catch {
      return [];
    }
  }

  async function purgeOldLocalBackups(backups) {
    await Promise.all(
      backups.slice(localBackupRetention).map(async (backup) => {
        try {
          await fs.unlink(backup.filePath);
          for (const suffix of [".materials", ".assets"]) {
            await fs.rm(backup.filePath + suffix, { recursive: true, force: true });
          }
        }
        catch { /* Retain private files when the matching backup cannot be removed. */ }
      })
    );
  }

  const localSnapshots = require("../local-backup");
  let backupInProgress;
  async function ensureLocalDatabaseBackup(reason = "auto") {
    if (db.mode !== "local" || localBackupDisabled) return null;
    if (backupInProgress) return backupInProgress;
    backupInProgress = createLocalBackup(reason).finally(() => { backupInProgress = null; });
    return backupInProgress;
  }

  async function createLocalBackup(reason) {
    if (!fsSync.existsSync(localDatabaseFilePath())) return null;
    const backups = await listLocalBackups();
    const newest = backups[0];
    const minutes = Number(process.env.LOCAL_DB_BACKUP_MINUTES || 30);
    const minAgeMs = Math.max(30, Number.isFinite(minutes) ? minutes : 30) * 60 * 1000;
    if (newest && Date.now() - newest.mtimeMs < minAgeMs &&
        fsSync.existsSync(newest.filePath + ".assets/manifest.json")) return newest;
    const target = path.join(localBackupDirectory(), backupFileName(reason));
    await localSnapshots.dailySnapshot(db, target);
    const stat = await fs.stat(target);
    const updated = [{ name: path.basename(target), filePath: target, mtimeMs: stat.mtimeMs, mtime: stat.mtime.toISOString(), bytes: stat.size }, ...backups];
    await purgeOldLocalBackups(updated);
    return updated[0];
  }

  let backupStatusInProgress;
  async function localBackupStatusClean() {
    if (!backupStatusInProgress) {
      backupStatusInProgress = inspectLocalBackup().finally(() => { backupStatusInProgress = null; });
    }
    return backupStatusInProgress;
  }

  async function inspectLocalBackup() {
    if (db.mode !== "local") {
      return {
        mode: "cloud",
        configured: true,
        ready: true,
        required: false,
        note: "Cloud database mode is enabled. Use cloud-provider backups before public launch."
      };
    }

    const source = localDatabaseFilePath();
    const fileExists = fsSync.existsSync(source);
    let verifiedPath;
    if (fileExists && !localBackupDisabled) {
      try {
        const latest = await ensureLocalDatabaseBackup("status");
        if (latest) {
          await localSnapshots.verify(latest.filePath, true);
          verifiedPath = latest.filePath;
        }
      } catch { /* An old or partial snapshot must not be reported as ready. */ }
    }
    const backups = await listLocalBackups();
    const latest = backups[0] || null;
    const maxAgeMs = Math.max(26, localBackupIntervalHours * 3) * 60 * 60 * 1000;
    const fresh = Boolean(latest && Date.now() - latest.mtimeMs <= maxAgeMs);
    const ready = Boolean(latest && latest.filePath === verifiedPath);
    return {
      mode: "local-file",
      configured: !localBackupDisabled,
      ready,
      fresh,
      fileExists,
      filePath: displayPath(source),
      backupDir: displayPath(localBackupDirectory()),
      count: backups.length,
      latestAt: latest?.mtime || "",
      latestBytes: latest?.bytes || 0,
      retention: localBackupRetention,
      intervalHours: localBackupIntervalHours,
      note: localBackupDisabled
        ? "Local database backups are disabled. Turn on backups before inviting more users."
        : ready
          ? fresh
            ? "Latest local database and file snapshot verified. Check independent storage separately."
            : "Backups exist, but the newest backup is older than expected. Check the server auto-backup timer."
          : fileExists
            ? "No complete local snapshot verified. Check files, available space and backup logs."
            : "Local database file has not been created yet."
    };
  }

  function scheduleLocalDatabaseBackups() {
    if (db.mode !== "local" || localBackupDisabled) return;
    const run = (reason) => {
      drain.track(ensureLocalDatabaseBackup(reason)).catch((error) => {
        console.error("StudyBridge local database backup failed. Previous snapshots retained.");
      });
    };
    const startup = setTimeout(() => run("startup"), 3000);
    const recurring = setInterval(() => run("scheduled"), localBackupIntervalHours * 60 * 60 * 1000);
    return () => { clearTimeout(startup); clearInterval(recurring); };
  }

  return {
    ensureLocalDatabaseBackup, localDatabaseFilePath, displayPath, localBackupStatusClean, scheduleLocalDatabaseBackups
  };
}

module.exports = { createBackups };
