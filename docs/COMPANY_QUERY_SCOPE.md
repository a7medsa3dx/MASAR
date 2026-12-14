# Company query scope helper

`platform/company-query-scope.mjs` provides a fail-closed helper for tenant-owned Supabase query builders. It requires a non-empty active company ID and applies an exact `company_id` equality predicate. The tenant key cannot be overridden.

## Important boundary

This helper is **not** an authorization control. A browser can be modified by its user. Every tenant-owned table still requires server-side authorization and RLS, and foreign-key/unique constraints must be tenant-aware. Do not use this helper as a reason to activate multi-company access or enable the legacy company-session flag.

Global identity resources must be handled separately and explicitly allowlisted; do not add `profiles` or other global resources to a company-scoped query mechanically. The legacy UI is not yet wired to this helper because the live schema has not been migrated and approved.
