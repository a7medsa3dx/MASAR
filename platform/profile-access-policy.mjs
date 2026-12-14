/**
 * Operational profile access policy after identity/membership separation.
 * These pure checks are specifications; production enforcement belongs in RLS.
 */
export function canReadCompanyProfile(actor, target) {
  if (!actor || !target || actor.accountStatus !== "active" ||
      actor.membershipStatus !== "active" || target.membershipStatus !== "active" ||
      actor.companyId !== target.companyId) return false;
  if (actor.userId === target.userId) return target.accountStatus === "active";
  return ["owner", "admin", "manager"].includes(actor.role);
}

export function canManageCompanyProfile(actor, target) {
  if (!actor || !target || actor.accountStatus !== "active" ||
      actor.membershipStatus !== "active" || target.accountStatus !== "active" ||
      target.membershipStatus !== "active" ||
      actor.companyId !== target.companyId || actor.userId === target.userId) return false;
  if (actor.role === "owner") return target.role !== "owner";
  if (actor.role === "admin") return target.role === "member";
  return false;
}

export function canUpdateOwnGlobalIdentity(actor, targetUserId) {
  return Boolean(actor && actor.accountStatus === "active" &&
    actor.userId === targetUserId);
}
