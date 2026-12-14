/**
 * Tenant-boundary contract for parent/child rows and privileged employee actions.
 * Pure domain assertions only: production authorization must be enforced by RLS and
 * trusted Edge Functions using database-loaded memberships, never client-supplied roles.
 */
function activeActor(context) {
  return Boolean(context?.identity?.status === "active" &&
    context?.membership?.userId === context.identity.userId &&
    context.membership?.status === "active" &&
    context.membership?.companyId);
}

export function canReadTenantRow(context, row) {
  return Boolean(activeActor(context) && row?.companyId === context.membership.companyId);
}

export function canWriteTenantRow(context, row) {
  return Boolean(canReadTenantRow(context, row) &&
    (!row.createdBy || row.createdBy === context.identity.userId));
}

export function canLinkTenantRows(context, parent, child) {
  if (!activeActor(context) || !parent || !child) return false;
  const companyId = context.membership.companyId;
  return parent.companyId === companyId &&
    child.companyId === companyId &&
    parent.companyId === child.companyId;
}

export function canManageTenantMember(context, targetMembership) {
  if (!activeActor(context) || !targetMembership) return false;
  const actor = context.membership;
  if (targetMembership.companyId !== actor.companyId ||
      targetMembership.userId === actor.userId ||
      !["owner", "admin"].includes(actor.role) ||
      targetMembership.status === "left") return false;
  if (targetMembership.role === "owner" && actor.role !== "owner") return false;
  return true;
}

export function canResetTenantEmployeePassword(context, targetMembership) {
  return Boolean(canManageTenantMember(context, targetMembership) &&
    targetMembership.role === "member" &&
    targetMembership.status === "active");
}

export function canAccessTenantStorageObject(context, object) {
  if (!canReadTenantRow(context, object)) return false;
  if (object.conversationId) {
    return Array.isArray(object.conversationMemberIds) &&
      object.conversationMemberIds.includes(context.identity.userId);
  }
  return true;
}
