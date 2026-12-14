/**
 * Client-side adapter for the server-authoritative company-context Edge Function.
 * This module deliberately does not read memberships or roles from browser storage.
 * The caller supplies the authenticated Supabase invoke function; server checks remain authoritative.
 */

const freeze = value => Object.freeze(value);
const COMPANY_ROLES = new Set(["owner", "admin", "manager", "team_leader", "member"]);

function normalizeCompanySummary(company) {
  if (!company || typeof company !== "object" ||
      typeof company.id !== "string" || !company.id.trim() ||
      typeof company.name !== "string" || !company.name.trim() ||
      typeof company.role !== "string" || !COMPANY_ROLES.has(company.role)) {
    return null;
  }
  return freeze({
    id: company.id,
    name: company.name,
    slug: typeof company.slug === "string" ? company.slug : null,
    role: company.role,
    employee_code: typeof company.employee_code === "string" ? company.employee_code : null,
    display_name: typeof company.display_name === "string" ? company.display_name : null,
    job_title: typeof company.job_title === "string" ? company.job_title : null
  });
}

export function normalizeCompanyContextResponse(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return freeze({ ok: false, reason: "invalid_response" });
  }

  if (data.code === "COMPANY_SELECTION_REQUIRED" &&
      data.requires_company_selection === true &&
      Array.isArray(data.companies)) {
    const companies = data.companies.map(normalizeCompanySummary);
    if (companies.some(company => !company)) {
      return freeze({ ok: false, reason: "invalid_company_list" });
    }
    const ids = companies.map(company => company.id);
    if (new Set(ids).size !== ids.length || companies.length < 2) {
      return freeze({ ok: false, reason: "invalid_company_list" });
    }
    return freeze({
      ok: false,
      reason: "company_selection_required",
      companies: freeze(companies)
    });
  }

  if (data.success !== true || !data.actor || !data.company ||
      typeof data.actor.user_id !== "string" ||
      typeof data.actor.company_id !== "string" ||
      typeof data.actor.role !== "string") {
    return freeze({
      ok: false,
      reason: typeof data.code === "string" ? normalizeFailureCode(data.code) : "invalid_response"
    });
  }

  const company = normalizeCompanySummary({ ...data.company, role: data.actor.role });
  if (!company || company.id !== data.actor.company_id) {
    return freeze({ ok: false, reason: "company_context_mismatch" });
  }

  const available = Array.isArray(data.available_companies)
    ? data.available_companies.map(normalizeCompanySummary)
    : [];
  if (available.some(item => !item) ||
      new Set(available.map(item => item.id)).size !== available.length ||
      !available.some(item => item.id === company.id)) {
    return freeze({ ok: false, reason: "invalid_available_companies" });
  }

  return freeze({
    ok: true,
    actor: freeze({
      user_id: data.actor.user_id,
      company_id: data.actor.company_id,
      role: data.actor.role,
      employee_code: typeof data.actor.employee_code === "string" ? data.actor.employee_code : null
    }),
    company,
    available_companies: freeze(available),
    company_settings: data.company_settings && typeof data.company_settings === "object"
      ? freeze({ ...data.company_settings })
      : null
  });
}

/**
 * Calls the server endpoint and normalizes its response.
 * invoke must be the authenticated client function invocation, never a service-role client.
 */
function normalizeFailureCode(code) {
  const known = {
    AUTH_REQUIRED: "auth_required",
    ACCOUNT_INACTIVE: "account_inactive",
    NO_ACTIVE_MEMBERSHIP: "no_active_membership",
    COMPANY_SELECTION_REQUIRED: "company_selection_required",
    COMPANY_ACCESS_DENIED: "company_access_denied",
    COMPANY_SETTINGS_NOT_READY: "company_settings_not_ready",
    COMPANY_MEMBERSHIP_CONFLICT: "company_membership_conflict"
  };
  if (typeof code !== "string" || !code.trim()) return "company_context_request_failed";
  return known[code.trim()] || code;
}

/**
 * Supabase Functions may expose a non-2xx body on error.context, not data.
 * A 409 invitation to select a company is valid control flow, but a non-2xx
 * body can never authorize a company or an actor.
 */
export async function requestCompanyContext(invoke, companyId = null) {
  if (typeof invoke !== "function") throw new TypeError("invoke must be a function");
  const options = { body: companyId == null ? {} : { company_id: companyId } };
  const result = await invoke("company-context", options);
  let data = result?.data;
  const response = result?.error?.context;
  if (!data && typeof response?.clone === "function") {
    try { data = await response.clone().json(); } catch (_) { /* Keep transport failure. */ }
  }

  if ((!result?.error || !response || response.status === 409) &&
      data?.code === "COMPANY_SELECTION_REQUIRED" &&
      data.requires_company_selection === true) {
    return normalizeCompanyContextResponse(data);
  }

  if (result?.error) {
    return freeze({
      ok: false,
      reason: normalizeFailureCode(data?.code || result.error.code),
      error: result.error
    });
  }
  return normalizeCompanyContextResponse(data);
}
