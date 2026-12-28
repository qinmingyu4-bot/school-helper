"use strict";
// A partition key alone is insufficient when restoring older account snapshots.
function conflict() {
  return Object.assign(new Error("订阅账号信息冲突，请刷新后重试。"), { statusCode: 409, billingSafe: true });
}
function checkLedger(row, userId, mode) {
  if (row == null) return null;
  if (!userId || row.userId !== userId || row.mode !== mode) throw conflict();
  return row;
}
function checkOwner(owner, mode, customerId, userId) {
  if (owner == null) return null;
  if (typeof owner.userId !== "string" || !owner.userId.trim() || owner.mode !== mode ||
      (owner.customerId !== undefined && owner.customerId !== customerId) ||
      (userId !== undefined && owner.userId !== userId)) throw conflict();
  return owner;
}
function checkReceipt(row, customerId) {
  if (customerId !== undefined && row?.customerId !== customerId) throw conflict();
}

function validCheckoutId(value) {
  return typeof value === "string" && /^[\w-]{8,100}$/.test(value);
}

module.exports = { checkLedger, checkOwner, checkReceipt, conflict, validCheckoutId };
