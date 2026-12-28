"use strict";
const fsSync = require("fs");
const os = require("os");
const path = require("path");

function createStatus({
  fileIsoTime, db, localDatabaseFilePath, displayPath
}) {
  function autoSyncStatusClean() {
    const candidates = [
      path.join(os.homedir(), "studybridge-auto-deploy.sh"),
      "/home/ubuntu/studybridge-auto-deploy.sh"
    ];
    const scriptPath = candidates.find((item) => fsSync.existsSync(item)) || "";
    const logPath = path.join(os.homedir(), "studybridge-deploy.log");
    return {
      configured: Boolean(scriptPath),
      scriptPath: scriptPath ? scriptPath.replace(os.homedir(), "~") : "",
      lastLogAt: fileIsoTime(logPath),
      note: scriptPath ? "\u670d\u52a1\u5668\u81ea\u52a8\u540c\u6b65\u811a\u672c\u5df2\u5b58\u5728\u3002" : "\u672a\u68c0\u6d4b\u5230\u81ea\u52a8\u540c\u6b65\u811a\u672c\u3002"
    };
  }

  async function databaseStatusClean() {
    const mode = db.mode || process.env.STUDYBRIDGE_DB || "local";
    try {
      // For the local store, count in one snapshot. Never return cleanup IDs,
      // filenames or the records themselves to the status endpoint.
      const counts = mode === "local" ? await db.local.read(state => ({
        userCount: Object.keys(state.users).length,
        pendingFileCleanups: Object.keys(state.pendingFileDeletes || {}).filter(
          key => !db.local.writer.completedFileDeletes.has(key)
        ).length
      })) : { userCount: (await db.listUsers()).length };
      const localFile = mode === "local" ? localDatabaseFilePath() : "";
      const localStat = localFile && fsSync.existsSync(localFile) ? fsSync.statSync(localFile) : null;
      return {
        mode,
        ready: true,
        ...counts,
        dataSavedWithAccount: true,
        filePath: localFile ? displayPath(localFile) : "",
        fileExists: localStat ? true : mode !== "local",
        fileUpdatedAt: localStat ? localStat.mtime.toISOString() : "",
        fileBytes: localStat ? localStat.size : 0,
        note:
          mode === "local"
            ? "\u7528\u6237\u8d44\u6599\u3001\u8bfe\u7a0b\u3001\u804a\u5929\u548c deadline \u90fd\u6309\u8d26\u53f7\u4fdd\u5b58\u5728\u670d\u52a1\u5668\u672c\u5730\u6570\u636e\u5e93\u3002"
            : "\u4e91\u6570\u636e\u5e93\u8fde\u63a5\u6b63\u5e38\u3002"
      };
    } catch (error) {
      return {
        mode,
        ready: false,
        userCount: 0,
        note: error?.message || "\u6570\u636e\u5e93\u8bfb\u53d6\u5931\u8d25\u3002"
      };
    }
  }

  return {
    databaseStatusClean, autoSyncStatusClean
  };
}

module.exports = { createStatus };
