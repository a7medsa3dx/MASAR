/**
 * Admin-only employee roster projection. Unlike the public colleague directory,
 * this includes suspended company memberships and does not depend on profile
 * directory consent. Global account suspension still excludes login-disabled users.
 */
import { companyMemberRevision } from "./company-member-revision.mjs";

const freeze = value => Object.freeze(value);
const clean = (value, max = 120) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

export function buildCompanyMemberAdminRoster({ actor, company, memberships, profilesById } = {}) {
  if (!actor || actor.accountStatus !== "active" || actor.membershipStatus !== "active" ||
      !["owner", "admin"].includes(actor.role) || !actor.userId || !actor.companyId) {
    return freeze({ ok: false, reason: "authorized_company_admin_required", employees: freeze([]) });
  }
  if (!company || company.id !== actor.companyId || company.status !== "active") {
    return freeze({ ok: false, reason: "active_company_required", employees: freeze([]) });
  }
  if (!Array.isArray(memberships) || !profilesById || typeof profilesById !== "object" || Array.isArray(profilesById)) {
    return freeze({ ok: false, reason: "roster_source_invalid", employees: freeze([]) });
  }
  const seen = new Set(), employees = [];
  for (const membership of memberships) {
    if (!membership || membership.company_id !== actor.companyId || membership.role !== "member" ||
        !["active", "suspended"].includes(membership.status) || typeof membership.user_id !== "string" ||
        !membership.user_id || seen.has(membership.user_id)) continue;
    seen.add(membership.user_id);
    const profile = profilesById[membership.user_id];
    if (!profile || profile.id !== membership.user_id || profile.active !== true || profile.account_status !== "active") continue;
    employees.push(freeze({
      id: membership.user_id,
      full_name: clean(membership.display_name) ?? clean(profile.full_name),
      username: clean(profile.username, 30),
      avatar_url: clean(profile.avatar_url, 2048),
      employee_code: clean(membership.employee_code, 32),
      job_title: clean(membership.job_title, 100),
      active: membership.status === "active",
      revision: companyMemberRevision(membership.updated_at),
    }));
  }
  employees.sort((a,b)=>(a.full_name ?? a.username ?? "").localeCompare(b.full_name ?? b.username ?? ""));
  return freeze({ ok: true, company_id: actor.companyId, employees: freeze(employees) });
}
