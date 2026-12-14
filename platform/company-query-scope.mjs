import { classifyFrontendResource } from "./frontend-resource-inventory.mjs";

/**
 * Fail-closed query helper for tenant-owned Supabase resources.
 * This is a frontend query constraint, NOT an authorization boundary.
 * Database RLS and trusted server checks must independently enforce scope.
 */
export function applyCompanyScope(query, companyId, { column = "company_id", resource = "unknown" } = {}) {
  if (!query || typeof query.eq !== "function") throw new TypeError(`Cannot scope ${resource}: query builder must expose eq()`);
  if (typeof companyId !== "string" || companyId.trim() === "") throw new TypeError(`Cannot scope ${resource}: an active company id is required`);
  if (column !== "company_id") throw new TypeError("Company scope must use the company_id column");
  return query.eq("company_id", companyId.trim());
}

/** Explicit allowlist guard for intentionally global resources; not authorization. */
export function assertGlobalResourceAccess(resource, { allowlist = [] } = {}) {
  if (!Array.isArray(allowlist) || !allowlist.includes(resource)) throw new Error(`Resource is not approved for global access: ${resource}`);
  return true;
}

/**
 * Apply the inventory ownership policy before a frontend query is executed.
 * Tenant-owned rows are always company-scoped. Global resources require an
 * explicit per-call allowlist. Legacy singletons, storage buckets and unknown
 * resources are rejected until they have dedicated access paths.
 *
 * This is defense-in-depth for query construction only; RLS/server checks remain
 * the actual security boundary. It is intentionally not wired into index.html
 * until the tenant schema and authenticated company context are ready.
 */
export function applyFrontendResourcePolicy(query, resource, companyId, { globalAllowlist = [] } = {}) {
  const ownership = classifyFrontendResource(resource);
  if (ownership === "tenant_owned") {
    return applyCompanyScope(query, companyId, { resource });
  }
  if (ownership === "global_identity" || ownership === "platform_configuration" || ownership === "shared_catalog") {
    assertGlobalResourceAccess(resource, { allowlist: globalAllowlist });
    return query;
  }
  throw new Error(`Resource cannot be queried through the generic frontend policy: ${resource} (${ownership ?? "unknown"})`);
}
