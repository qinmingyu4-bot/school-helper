"use strict";
const { createHash, randomBytes } = require("node:crypto");
const { createId, hashPassword, normalizeEmail } = require("./security");

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const changed = () => failure(409, "密码或重置申请已更新，请刷新后再试。");
const isResetRequest = row => row?.kind === "passwordReset";
const pending = row => row.active !== false && (row.status || "pending") === "pending";
const belongs = (row, user) => isResetRequest(row) && (!row.userId || row.userId === user.id)
  && normalizeEmail(row.email) === normalizeEmail(user.email);
const versionMatches = (row, user) => row.passwordVersion === undefined ||
  row.passwordVersion === Number(user.passwordVersion || 0);
const keyFor = row => ({ pk: "INVITE#" + row.code, sk: "META" });

function newRequest(user, email, history) {
  const prior = history.filter(row => belongs(row, user));
  if (prior.some(row => pending(row) && versionMatches(row, user))) return null;
  // A reset row is never a redeemable invitation. Give concurrent requests
  // the same storage key, keeping older completed requests and their IDs.
  const key = JSON.stringify([user.id, email, Number(user.passwordVersion || 0), prior.length]);
  const code = "RESET-" + createHash("sha256").update(key).digest("hex").slice(0, 32).toUpperCase();
  const at = new Date().toISOString();
  return {
    id: createId("reset"), code, kind: "passwordReset", label: "Password reset for " + user.name,
    email, userId: user.id, passwordVersion: Number(user.passwordVersion || 0), requestName: user.name, status: "pending", maxUses: 1,
    createdBy: "student-request", role: "student", uses: 0, active: true, createdAt: at, updatedAt: at
  };
}

async function requestManualReset(db, email) {
  const user = await db.findUserByEmail(email, { consistent: true });
  if (!user) return;
  if (!db.dynamo) {
    await db.local.write(state => {
      const request = newRequest(user, email, Object.values(state.invites || {}));
      if (!request) return false;
      (state.invites ||= {})[request.id] = request;
      return true;
    }, { batch: true, tables: ["invites"], skipSave: created => !created });
    return;
  }
  const history = await db.dynamo.scanType("invite", { consistent: true });
  const request = newRequest(user, email, history);
  if (!request) return;
  const key = keyFor(request);
  try {
    await db.dynamo.transactPut([{ ...key, type: "invite", data: request, createOnly: true }]);
  } catch (error) {
    if (error.code !== "TransactionCanceledException") throw error;
    const existing = await db.dynamo.get(key.pk, key.sk, { consistent: true });
    if (!belongs(existing, user)) throw error;
  }
}

// Validate the application and the current email binding before generating
// anything. The plaintext only leaves this function after both writes commit.
async function completeManualReset(db, id, adminId) {
  const request = db.dynamo
    ? (await db.dynamo.scanType("invite", { consistent: true,
        keyMatch: item => isResetRequest(item.data) && item.pk === keyFor(item.data).pk && item.sk === "META" })).find(row => row.id === id)
    : await db.local.read(state => state.invites?.[id]);
  if (!isResetRequest(request) || request.id !== id) throw failure(404, "Password reset request not found.");
  if (!pending(request)) throw failure(400, "This request has already been completed.");
  const email = normalizeEmail(request.email);
  const emailKey = { pk: "EMAIL#" + email, sk: "USER" };
  const mapping = db.dynamo ? await db.dynamo.get(emailKey.pk, emailKey.sk, { consistent: true }) : null;
  const user = db.dynamo ? mapping && await db.getUser(mapping.userId, { consistent: true }) : await db.findUserByEmail(email);
  if (!user) throw failure(404, "Student account not found.");
  if (!belongs(request, user) || !versionMatches(request, user)) throw changed();
  const temporaryPassword = "SB-" + randomBytes(4).toString("hex").toUpperCase() + "-" + randomBytes(2).toString("hex").toUpperCase();
  const passwordHash = await hashPassword(temporaryPassword);
  const at = new Date().toISOString();
  const updated = { ...user, passwordHash, passwordVersion: Number(user.passwordVersion || 0) + 1, updatedAt: at };
  const receipt = { ...request, active: false, status: "completed", completedAt: at, completedBy: adminId, updatedAt: at, maxUses: 1 };
  if (db.dynamo) {
    try {
      await db.dynamo.transactPut([
        { ...emailKey, checkOnly: true, expectedData: mapping },
        { pk: "USER#" + user.id, sk: "PROFILE", type: "user", data: updated, expectedData: user },
        { ...keyFor(request), type: "invite", data: receipt, expectedData: request }
      ]);
    } catch (error) {
      if (error.code === "TransactionCanceledException") throw changed();
      throw error;
    }
  } else {
    await db.local.write(state => {
      if (state.emailIndex[email] !== user.id || JSON.stringify(state.users[user.id]) !== JSON.stringify(user)
        || JSON.stringify(state.invites[id]) !== JSON.stringify(request)) throw changed();
      state.users[user.id] = updated;
      state.invites[id] = receipt;
    }, { batch: true, tables: ["users", "emailIndex", "invites"] });
  }
  return { temporaryPassword, request: receipt };
}

module.exports = { isResetRequest, requestManualReset, completeManualReset };
