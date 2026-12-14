/**
 * Builds a safe read-model that separates global identity from company employment.
 * Inputs must come from the authenticated profile read and server-resolved company session.
 * This is a frontend projection contract, not an authorization boundary.
 */
const freeze = value => Object.freeze(value);

export function buildCompanyEmployeeProjection({ globalProfile, companySession } = {}) {
  if (!globalProfile || typeof globalProfile.id !== "string" || !globalProfile.id.trim()) {
    return freeze({ ok: false, reason: "global_identity_unavailable" });
  }

  if (companySession?.status !== "ready" || !companySession.active) {
    return freeze({
      ok: false,
      reason: companySession?.status === "selection_required"
        ? "company_selection_required"
        : "active_company_unavailable"
    });
  }

  const { actor, company } = companySession.active;
  if (!actor || !company ||
      typeof actor.user_id !== "string" ||
      typeof actor.company_id !== "string" ||
      actor.user_id !== globalProfile.id ||
      actor.company_id !== company.id) {
    return freeze({ ok: false, reason: "identity_company_mismatch" });
  }

  const membershipCode = typeof company.employee_code === "string"
    ? company.employee_code
    : typeof actor.employee_code === "string" ? actor.employee_code : null;

  if (typeof actor.employee_code === "string" &&
      typeof company.employee_code === "string" &&
      actor.employee_code !== company.employee_code) {
    return freeze({ ok: false, reason: "membership_projection_mismatch" });
  }

  return freeze({
    ok: true,
    identity: freeze({
      id: globalProfile.id,
      username: typeof globalProfile.username === "string" ? globalProfile.username : null,
      full_name: typeof globalProfile.full_name === "string" ? globalProfile.full_name : null,
      avatar_url: typeof globalProfile.avatar_url === "string" ? globalProfile.avatar_url : null
    }),
    employment: freeze({
      company_id: company.id,
      company_name: company.name,
      role: actor.role,
      employee_code: membershipCode,
      display_name: typeof company.display_name === "string" ? company.display_name : null,
      job_title: typeof company.job_title === "string" ? company.job_title : null
    })
  });
}
