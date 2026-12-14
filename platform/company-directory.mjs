/**
 * Safe, same-company employee directory projection.
 *
 * This is a data-shaping contract for a future authenticated server endpoint.
 * It does not authorize database reads; callers must resolve the actor from
 * auth.getUser() and enforce company membership before supplying these rows.
 */
const freeze = value => Object.freeze(value);
const cleanText = (value, max = 120) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

export function buildCompanyDirectory({
  actor,
  company,
  memberships,
  profilesById,
} = {}) {
  if (!actor || actor.accountStatus !== "active" ||
      actor.membershipStatus !== "active" ||
      typeof actor.userId !== "string" || !actor.userId ||
      typeof actor.companyId !== "string" || !actor.companyId) {
    return freeze({ ok: false, reason: "active_actor_required", employees: freeze([]) });
  }
  if (!company || company.id !== actor.companyId || company.status !== "active") {
    return freeze({ ok: false, reason: "active_company_required", employees: freeze([]) });
  }
  if (!Array.isArray(memberships) || !profilesById ||
      typeof profilesById !== "object" || Array.isArray(profilesById)) {
    return freeze({ ok: false, reason: "directory_source_invalid", employees: freeze([]) });
  }

  const seen = new Set();
  const employees = [];
  for (const membership of memberships) {
    if (!membership || membership.company_id !== actor.companyId ||
        membership.status !== "active" ||
        membership.employee_directory_consent !== true ||
        typeof membership.user_id !== "string" || !membership.user_id ||
        seen.has(membership.user_id)) continue;
    seen.add(membership.user_id);

    const profile = profilesById[membership.user_id];
    if (!profile || profile.id !== membership.user_id ||
        profile.active !== true || profile.account_status !== "active") continue;

    employees.push(freeze({
      user_id: membership.user_id,
      username: cleanText(profile.username, 30),
      display_name: cleanText(membership.display_name) ?? cleanText(profile.full_name),
      avatar_url: cleanText(profile.avatar_url, 2048),
      employee_code: cleanText(membership.employee_code, 32),
      job_title: cleanText(membership.job_title, 100),
      role: ["owner", "admin", "manager", "member"].includes(membership.role)
        ? membership.role : "member",
    }));
  }

  employees.sort((a, b) =>
    (a.display_name ?? a.username ?? "").localeCompare(b.display_name ?? b.username ?? ""));
  return freeze({
    ok: true,
    company_id: actor.companyId,
    employees: freeze(employees),
  });
}
