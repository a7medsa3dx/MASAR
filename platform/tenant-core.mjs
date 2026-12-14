/**
 * TEAMHUB PRO tenant-domain primitives.
 * Pure validation helpers for the platform layer; NOT an authorization boundary.
 * Every permission must be re-checked by PostgreSQL RLS / trusted Edge Functions.
 */
export const COMPANY_ROLES = Object.freeze(["owner", "admin", "manager", "team_leader", "member"]);
export const MEMBERSHIP_STATES = Object.freeze(["invited", "active", "suspended", "left"]);

export function normalizeGlobalUsername(value) {
  if (typeof value !== "string") throw new TypeError("username must be a string");
  const username = value.trim().normalize("NFKC").toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) {
    throw new Error("username must be 3-30 characters using letters, numbers, dot, underscore or hyphen");
  }
  return username;
}

export function validateMembership(membership) {
  if (!membership || typeof membership !== "object") throw new TypeError("membership is required");
  if (!membership.userId || !membership.companyId) throw new Error("membership needs userId and companyId");
  if (!COMPANY_ROLES.includes(membership.role)) throw new Error("unsupported company role");
  if (!MEMBERSHIP_STATES.includes(membership.status)) throw new Error("unsupported membership status");
  return Object.freeze({ ...membership });
}

export function isActiveMember(membership, companyId) {
  return Boolean(membership &&
    membership.companyId === companyId &&
    membership.status === "active");
}

export function canManageMembers(actorMembership, targetMembership) {
  if (!actorMembership || !targetMembership) return false;
  if (actorMembership.companyId !== targetMembership.companyId) return false;
  if (actorMembership.status !== "active" || targetMembership.status === "left") return false;
  if (!["owner", "admin"].includes(actorMembership.role)) return false;
  // Only an owner can alter another owner's membership.
  if (targetMembership.role === "owner" && actorMembership.role !== "owner") return false;
  return true;
}

export function canAccessCompanyResource(membership, resourceCompanyId) {
  return isActiveMember(membership, resourceCompanyId);
}

export function transitionMembership(membership, nextStatus, actorMembership) {
  const current = validateMembership(membership);
  if (!canManageMembers(actorMembership, current)) throw new Error("actor cannot manage this membership");
  const allowed = {
    invited: ["active", "left"],
    active: ["suspended", "left"],
    suspended: ["active", "left"],
    left: []
  };
  if (!allowed[current.status].includes(nextStatus)) {
    throw new Error(`invalid membership transition: ${current.status} -> ${nextStatus}`);
  }
  return Object.freeze({ ...current, status: nextStatus });
}
