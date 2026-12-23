"use strict";

function now() {
  return new Date().toISOString();
}

function claimInvite(invite, userId) {
  if (!invite || invite.kind === "passwordReset" || invite.active === false || Number(invite.uses || 0) >= 1 || invite.usedBy?.length) {
    throw Object.assign(new Error("Invitation code is invalid, disabled, or already used."), { statusCode: 403 });
  }
  const { bootstrap, ...record } = invite;
  return { ...record, maxUses: 1, uses: 1, usedBy: [{ userId, usedAt: now() }], updatedAt: now(), createdAt: record.createdAt || now() };
}

module.exports = { now, claimInvite };
