/**
 * Fail-closed decision for the legacy dashboard entrypoint.
 *
 * This is a pure adapter contract. It does not activate the bridge or modify
 * index.html; callers may open tenant data only after a server-resolved
 * authenticated company snapshot passes every identity consistency check.
 */
const COMPANY_ROLES = new Set(["owner", "admin", "manager", "team_leader", "member"]);

export function resolveCompanyDashboardGate(snapshot) {
  const authStatus = snapshot?.authStatus;
  if (authStatus === "unauthenticated" || authStatus === "idle" || authStatus === "stopped") {
    return Object.freeze({ decision: "login", allowed: false, companyId: null, role: null });
  }
  if (authStatus !== "authenticated") {
    return Object.freeze({ decision: "blocked", allowed: false, reason: "auth_unavailable", companyId: null, role: null });
  }

  const companyState = snapshot?.company;
  if (companyState?.status === "loading" || companyState?.status === "idle") {
    return Object.freeze({ decision: "wait", allowed: false, reason: "company_context_loading", companyId: null, role: null });
  }
  if (!companyState) {
    return Object.freeze({ decision: "blocked", allowed: false, reason: "company_context_unavailable", companyId: null, role: null });
  }
  if (companyState.status === "selection_required") {
    return Object.freeze({ decision: "select_company", allowed: false, reason: "company_selection_required", companyId: null, role: null });
  }
  if (companyState.status !== "ready" || !companyState.active) {
    return Object.freeze({ decision: "blocked", allowed: false, reason: companyState.reason || "company_context_unavailable", companyId: null, role: null });
  }

  const active = companyState.active;
  const actor = active.actor;
  const company = active.company;
  if (active.ok !== true ||
      typeof snapshot.userId !== "string" || !snapshot.userId ||
      actor?.user_id !== snapshot.userId ||
      typeof actor?.company_id !== "string" || !actor.company_id ||
      actor.company_id !== company?.id ||
      typeof actor?.role !== "string" || !COMPANY_ROLES.has(actor.role)) {
    return Object.freeze({ decision: "blocked", allowed: false, reason: "company_context_identity_mismatch", companyId: null, role: null });
  }

  return Object.freeze({
    decision: "open_dashboard",
    allowed: true,
    companyId: company.id,
    role: actor.role
  });
}
