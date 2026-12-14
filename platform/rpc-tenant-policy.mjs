/**
 * Executable specifications for tenant-scoped SECURITY DEFINER RPC behavior.
 * Callers must load actor/target/company facts from trusted database state.
 * This module is not a database authorization boundary and does not replace RLS.
 */
const active = (value) => value === "active";

export function hasActiveCompanyContext(actor, companyId = actor?.companyId) {
  return Boolean(actor && actor.accountStatus === "active" &&
    active(actor.membershipStatus) && actor.companyId &&
    companyId === actor.companyId);
}

export function canManageCompanySettings(actor, companyId) {
  return hasActiveCompanyContext(actor, companyId) &&
    ["owner", "admin"].includes(actor.role);
}

export function canAggregateCompanySales(actor, companyId) {
  return hasActiveCompanyContext(actor, companyId) &&
    ["owner", "admin"].includes(actor.role);
}

export function canAssignCustomers(actor, companyId, targetMembership, customers) {
  if (!canManageCompanySettings(actor, companyId) ||
      !targetMembership || targetMembership.companyId !== companyId ||
      targetMembership.status !== "active" ||
      targetMembership.role !== "member" ||
      !Array.isArray(customers) || customers.length === 0) return false;
  return customers.every((customer) =>
    customer && customer.companyId === companyId && customer.status === "active"
  );
}

export function canApproveCompanySale(actor, companyId, request, employeeMembership, customer) {
  return canManageCompanySettings(actor, companyId) &&
    request?.companyId === companyId && request?.status === "pending" &&
    employeeMembership?.companyId === companyId &&
    employeeMembership?.status === "active" &&
    employeeMembership?.userId === request.employeeId &&
    customer?.companyId === companyId && customer?.status === "active";
}

export function canStartCompanyPolicyVote(actor, companyId, proposal, release, voterMemberships) {
  if (!canManageCompanySettings(actor, companyId) ||
      proposal?.companyId !== companyId || proposal?.status === "voting" ||
      release?.companyId !== companyId || release?.id !== proposal?.baseReleaseId ||
      release?.status !== "published" || !Array.isArray(voterMemberships)) return false;
  return voterMemberships.length > 0 &&
    voterMemberships.every((membership) =>
      membership?.companyId === companyId &&
      membership?.status === "active" &&
      membership?.role === "member"
    );
}

export function canListCompanyColleague(actor, targetMembership, targetProfile) {
  return Boolean(actor && actor.accountStatus === "active" &&
    active(actor.membershipStatus) && targetMembership &&
    targetMembership.companyId === actor.companyId &&
    targetMembership.status === "active" &&
    targetProfile?.accountStatus === "active" &&
    targetProfile?.directoryVisible === true &&
    targetProfile?.userId !== actor.userId);
}
