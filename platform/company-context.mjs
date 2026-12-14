/**
 * Resolve a user's active company context without trusting client-supplied roles.
 * This is a domain helper only; server-side code must load memberships from trusted storage
 * and enforce the same checks on every request.
 */
import { validateGlobalIdentity, assertMembershipPairsUnique } from "./identity-contract.mjs";
import { validateMembership } from "./tenant-core.mjs";

export function resolveCompanyContext(identityInput, membershipsInput, requestedCompanyId = null) {
  const identity = validateGlobalIdentity(identityInput);
  if (identity.status !== "active") {
    return Object.freeze({ ok: false, reason: "global_account_suspended" });
  }
  if (!Array.isArray(membershipsInput)) {
    throw new TypeError("memberships must be an array");
  }
  const memberships = membershipsInput.map(validateMembership);
  assertMembershipPairsUnique(memberships);

  const active = memberships.filter(m =>
    m.userId === identity.userId && m.status === "active"
  );
  if (requestedCompanyId != null) {
    const selected = active.find(m => m.companyId === requestedCompanyId);
    if (!selected) return Object.freeze({ ok: false, reason: "no_active_membership_for_company" });
    return Object.freeze({ ok: true, identity, membership: selected, companyId: selected.companyId });
  }
  if (active.length === 0) return Object.freeze({ ok: false, reason: "no_active_membership" });
  if (active.length > 1) {
    return Object.freeze({
      ok: false,
      reason: "company_selection_required",
      availableCompanyIds: Object.freeze(active.map(m => m.companyId))
    });
  }
  const [membership] = active;
  return Object.freeze({ ok: true, identity, membership, companyId: membership.companyId });
}

export function assertContextOwnsResource(context, resourceCompanyId) {
  return Boolean(context?.ok && context.companyId === resourceCompanyId &&
    context.membership?.companyId === resourceCompanyId &&
    context.membership?.status === "active");
}

export function canPerformCompanyAction(context, action) {
  if (!context?.ok || context.membership?.status !== "active") return false;
  const role = context.membership.role;
  const rules = {
    "company.read": ["owner", "admin", "manager", "member"],
    "members.read": ["owner", "admin", "manager"],
    "members.manage": ["owner", "admin"],
    "company.settings.manage": ["owner", "admin"],
    "billing.manage": ["owner"],
    "content.create": ["owner", "admin", "manager", "member"]
  };
  return Array.isArray(rules[action]) && rules[action].includes(role);
}
