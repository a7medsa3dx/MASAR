# TEAMHUB PRO — Identity and Account Cutover

Status: implementation and verification on the feature branch only. No live Supabase schema, account, or Auth user was changed.

## Login path

- Username is normalized to lowercase and is the only login identifier; employee codes are not accepted as aliases.
- The username resolves to the global `profiles` identity and its stable `auth_email` mapping.
- Both legacy `active` and global `account_status = active` are checked.
- The optional tenant-membership check uses the server-only `resolveTenantActor` helper. It rejects accounts with no active company membership and suspended/inactive companies.
- Multiple active memberships are valid and return `requires_company_selection: true`; a single membership returns its selected company ID.
- This check is controlled by `TENANT_COMPANY_MEMBERSHIPS_ENFORCED`, which defaults off. Do not enable it until the additive tenant schema is approved and applied and the frontend handles company selection.

## Employee creation

- Requires a verified Auth bearer token and an active owner/admin membership in the selected company.
- Username uniqueness is global.
- Creates the Auth identity, global profile and company membership as separate steps.
- If profile or membership creation fails, attempts to remove the partially created profile and Auth user.
- The current compatibility code still checks `profiles.employee_code` globally because the legacy frontend still reads the global profile field. Per-company employee-code reuse is not safe until the frontend cutover and approved membership constraints are complete.

## Password reset

- Requires a verified Auth bearer token and owner/admin role in the same company as the target.
- Only a target whose company membership is active and whose role is `member` can be reset through this endpoint.
- Cross-company targets and owner/admin accounts are rejected.

## Username update

- A user can update only their own global username.
- Input is trimmed and lowercased; the database unique index remains the final global uniqueness guard.
- Unique-index races return a conflict response.
- With multiple active memberships, the caller must identify the company context.

## Frontend compatibility findings

The current `index.html` callsites for `employee-login`, `admin-create-employee`, `admin-reset-employee-password`, and `employee-account-update` do not yet pass a selected `company_id`. The login handler also does not yet consume `requires_company_selection` or render a company picker.

These are known cutover blockers, not production-ready behavior. The next frontend phase must:
1. Boot the company-session bridge after Supabase Auth is established.
2. Render and handle the server-provided company selection state.
3. Include the active server-resolved `company_id` in company-scoped admin/account operations.
4. Avoid loading legacy company data until a company context is ready.
5. Keep the tenant feature flag disabled until the above behavior passes staging regression tests.

## Database dependencies — approval required

The tenant path expects the additive `companies`, `company_memberships`, and `company_workspace_settings` schema, plus global account status and stable Auth email mapping. It also requires backfill, per-company employee-code uniqueness, and tenant-aware RLS/foreign keys for operational tables.

No database migration was applied. Any proposed live schema change must be presented with SQL, affected tables/policies/indexes, backfill and rollback plan, and wait for explicit approval.


## Company picker presentation boundary

- Added a localized company-selection view model for Arabic and English.
- It exposes only the server-provided company ID, name, and role summary; it does not read local storage or infer access.
- Loading, selection-required, ready, error, and unknown states are handled explicitly. Unknown states fail closed and expose no options.
- This is a tested UI boundary, not yet wired into the legacy dashboard. The current dashboard still performs company-unscoped reads against the legacy singleton schema. Showing it after a multi-company selection would risk loading the wrong company's records. Do not enable tenant membership enforcement or route selected users into the legacy dashboard until the approved tenant schema and full data-access cutover are complete.
