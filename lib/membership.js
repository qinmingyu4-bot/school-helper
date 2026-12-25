"use strict";

const MEMBERSHIP_TIERS = ["standard", "plus", "pro"];

// Only the server-resolved role can grant administrative access. A stored
// membership value, invitation or paid pass cannot grant or override it.
function isAdminRole(role) {
  return role === "admin" || role === "co-admin";
}

// Legacy invitation evidence stays with the account even if its code is deleted.
// A verified, expiring paid entitlement overlays the legacy classification.
function membershipTier(user = {}, now = Date.now()) {
  if (isAdminRole(user.role)) return user.role;
  if (user.membershipTier === "pro") return "pro";
  if (Date.parse(user.paidMembershipExpiresAt) > now) return "plus";
  if (MEMBERSHIP_TIERS.includes(user.membershipTier)) return user.membershipTier;
  return String(user.inviteCode || "").trim() || String(user.inviteId || "").trim()
    ? "plus" : "standard";
}

function membershipBenefitsTier(user, now = Date.now()) {
  const tier = membershipTier(user, now);
  // Pro has no configured benefits yet. Honor any previously purchased Plus pass.
  if (tier === "pro") return Date.parse(user.paidMembershipExpiresAt) > now ? "plus" : "standard";
  return tier;
}

module.exports = { MEMBERSHIP_TIERS, isAdminRole, membershipTier, membershipBenefitsTier };
