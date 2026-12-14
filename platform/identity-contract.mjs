/**
 * TEAMHUB PRO identity / membership contract.
 *
 * A global identity belongs to a person; company memberships grant tenant-scoped access.
 * These pure helpers are for domain validation and tests only. They are NOT authorization.
 * Enforce every rule again in trusted server code and PostgreSQL RLS before production use.
 */

import { COMPANY_ROLES, MEMBERSHIP_STATES, normalizeGlobalUsername, validateMembership } from "./tenant-core.mjs";

export function normalizeEmployeeCode(value) {
  if (typeof value !== "string") throw new TypeError("employee code must be a string");
  const code = value.trim().normalize("NFKC").toUpperCase();
  if (!code || code.length > 64) throw new Error("employee code must contain 1-64 characters");
  return code;
}

export function validateGlobalIdentity(identity) {
  if (!identity || typeof identity !== "object" || !identity.userId) {
    throw new Error("global identity needs userId");
  }
  const username = normalizeGlobalUsername(identity.username);
  if (!["active", "suspended"].includes(identity.status)) {
    throw new Error("global identity status must be active or suspended");
  }
  return Object.freeze({ ...identity, username });
}

export function assertGlobalUsernamesUnique(identities) {
  const seen = new Set();
  for (const identity of identities) {
    const username = normalizeGlobalUsername(identity.username);
    if (seen.has(username)) throw new Error(`duplicate global username: ${username}`);
    seen.add(username);
  }
  return true;
}

export function assertMembershipPairsUnique(memberships) {
  const seen = new Set();
  for (const membership of memberships) {
    validateMembership(membership);
    const key = JSON.stringify([membership.userId, membership.companyId]);
    if (seen.has(key)) throw new Error("user already has a membership in this company");
    seen.add(key);
  }
  return true;
}

export function assertEmployeeCodesUniquePerCompany(memberships) {
  const seen = new Set();
  for (const membership of memberships) {
    if (membership.employeeCode == null || membership.employeeCode === "") continue;
    const key = JSON.stringify([
      membership.companyId,
      normalizeEmployeeCode(membership.employeeCode)
    ]);
    if (seen.has(key)) throw new Error("employee code already exists in this company");
    seen.add(key);
  }
  return true;
}

export function canUseCompany(identity, membership, companyId) {
  if (!identity || identity.status !== "active") return false;
  if (!membership || membership.userId !== identity.userId) return false;
  return membership.companyId === companyId && membership.status === "active";
}

export function canInviteRole(actorMembership, invitedRole) {
  if (!actorMembership || actorMembership.status !== "active") return false;
  if (!["owner", "admin"].includes(actorMembership.role)) return false;
  if (!COMPANY_ROLES.includes(invitedRole)) return false;
  // Admins cannot create or delegate ownership.
  if (actorMembership.role === "admin" && invitedRole === "owner") return false;
  return true;
}

export function canRemoveMembership(membership, activeOwnerCount) {
  const current = validateMembership(membership);
  if (current.status !== "active") return false;
  if (!Number.isInteger(activeOwnerCount) || activeOwnerCount < 0) {
    throw new TypeError("activeOwnerCount must be a non-negative integer");
  }
  // Preserve at least one active owner for every company.
  if (current.role === "owner" && activeOwnerCount <= 1) return false;
  return true;
}

export function describeAccessState(identity, membership, companyId) {
  if (!identity || identity.status !== "active") return "global_account_suspended";
  if (!membership || membership.userId !== identity.userId) return "no_membership";
  if (membership.companyId !== companyId) return "wrong_company";
  if (!MEMBERSHIP_STATES.includes(membership.status)) return "invalid_membership";
  if (membership.status !== "active") return `membership_${membership.status}`;
  return "active";
}
