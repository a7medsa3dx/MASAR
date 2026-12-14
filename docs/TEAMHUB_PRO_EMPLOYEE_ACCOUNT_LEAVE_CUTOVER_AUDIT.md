# TEAMHUB PRO — Employee account and leave cutover audit

Date: 2026-12-10  
Branch: `feat/teamhub-pro-social-expansion`  
Status: implementation audit; all tenant cutovers remain gated and unapplied.

## Current implementation

### Employee roster and account list

- The operational employee roster and the separate employee account/leave list both use the selected-company admin roster when `CompanyContextProvider` is enabled.
- The enabled path fails closed; it does not fall back to a global `profiles` query after a tenant roster error.
- The legacy global profile query remains only while the provider is hard-disabled.
- Added a shared fail-closed employee-choice loader and migrated the smart-message, employment-terms, day-off request, and day-off history selectors to the selected-company roster when tenant context is enabled. These selectors do not fall back to global profiles after a tenant roster error.
- Other operational/reporting selectors and employee-ID-based operational reads still need a full inventory and tenant-bound migration; this change does not claim the entire frontend cutover is complete.
- The six legacy employment-terms entry points now call a shared fail-closed guard before any legacy table/profile access. If the company-context provider is enabled, the workflow stops with an explanatory error instead of issuing unscoped queries or writes. This is a safety barrier only; it does not replace the required tenant-aware Edge Function migration.
- Added `company-employment-terms`, a disabled-by-default, tenant-authorized Edge Function for reads, manager draft save/publish/delete, and employee self-service acknowledgement/response. It authenticates with `auth.getUser`, resolves the actor's active company membership, verifies the target is an active `member` in that same company, permits self-read or manager/admin access, and requires a shared active team for Team Leader access. Terms, acknowledgements, and responses are filtered by both `company_id` and `employee_id`; request JSON is bounded to 4 KiB. A source-contract test covers these boundaries. Added `platform/company-employment-terms-client.mjs` to call the read endpoint using the selected company snapshot, validate the returned company ID and response shape, and fail closed on disabled/unauthorized context; focused client tests cover these behaviors. The browser's latest-version, manager-response, and history read views now call the company-scoped client whenever the Company Context Provider is enabled; legacy direct reads remain only on the provider-disabled path. Acknowledgement signature links are generated server-side only after the same tenant authorization checks, expire after five minutes, and the raw storage path is not returned to the browser. Draft save, publish, and delete now route through the same tenant-authorized Edge Function when tenant context is enabled. The unapplied SQL draft now includes the atomic employee-action RPC and unique acknowledgement/response indexes. The employee contract view, acceptance signature record, and objection/rejection submissions also use that endpoint in the enabled path: employees can act only on their own currently published agreement, signature uploads use server-issued single-object upload tokens under their own employee/agreement folder, uploaded paths are re-verified before acknowledgement, signer names must match the authenticated employee profile, and an acknowledgement and a response are mutually exclusive through a transaction-locked lifecycle RPC, with unique per-agreement indexes as a second guard. Draft version allocation delegates to `save_company_employment_terms_draft`, which serializes saves per company/employee with a transaction-scoped advisory lock and a company/employee/version unique index. That RPC exists only in `supabase/drafts/20261210_employment_terms_atomic_draft_rpc.sql.draft`; it has not been applied. Until the migration is installed and validated in Staging, save requests fail closed with a migration-not-ready response. Publish/delete use company + employee + draft-status conditional updates/deletes and return conflict responses if the draft changes.
- The dashboard employee cache (`A.employees`) now reuses the same shared selector instead of maintaining a second independent legacy `profiles` roster query. This removes a duplicate roster implementation and inherits the selector's fail-closed tenant behavior; it does not migrate the remaining employee-ID-based operational reads.
- The selected-employee administration picker used by password-reset and dashboard-preview controls now uses that same shared roster selector; it no longer maintains a second copy of the global `profiles` list query. This scopes the available target choices, while server-side target validation and tenant RLS remain mandatory for every action and data read.
- Password reset and employee creation independently validate the selected company on the server.

### Administrator password reset

- The browser request includes `company_id` only when the company-context provider is enabled and the snapshot grants `open_dashboard` to an `owner` or `admin`.
- `admin-reset-employee-password` is gated by `TENANT_MEMBER_ADMIN_ENABLED`, resolves the actor using the supplied company, verifies the target membership belongs to that company, and limits the target role to `member`.
- The Edge Function has not been deployed and the feature gate remains disabled.

### Employee creation

- The browser request includes the selected `company_id` only when tenant context is enabled; the UI checks the active owner/admin gate and the Edge Function independently resolves the authenticated actor and selected company.
- The Edge Function requires an authenticated bearer token, an active company membership, and the `owner` or `admin` role.
- It validates employee code, username and password server-side. Username uniqueness is global through `profiles.username`.
- It creates the Auth identity, global profile, and company membership. If profile or membership insertion fails, it attempts to remove the partially created profile and Auth identity.
- **Known compatibility limitation:** employee code is currently checked in both `profiles` and the selected company's `company_memberships`. The global profile check is deliberately retained because legacy operational code still reads `profiles.employee_code`. Therefore employee codes are not yet reusable across different companies. Do not remove this check until all legacy reads and constraints are migrated and verified.
- Added a source-contract test covering the feature gate, authenticated company resolution, role authorization, uniqueness checks, rollback branches, and company-bound membership insertion. This is not a substitute for live two-company integration tests.

### Leave settings

- When tenant context is enabled, reads and writes use the `company-member-leave-settings` Edge Function and carry both `company_id` and `employee_id`.
- The endpoint authenticates the bearer token, resolves the selected company from the authenticated actor's active membership, restricts access to owner/admin, and verifies the target is a member of that same company.
- Writes use the planned composite conflict key `company_id,employee_id`; the required schema has not been applied.

### Username and self-service account update

- The browser request includes selected `company_id` when tenant context is enabled.
- The endpoint is gated by `TENANT_USERNAME_UPDATE_ENABLED` and resolves company context server-side; multi-company users must select the target company explicitly.
- Self-service password changes use Supabase Auth directly and are separate from administrator password reset.

## Remaining prerequisites before enabling member administration

1. Complete a full review of every selected-employee action (password reset, dashboard preview, leave history and related controls) to ensure the selected company and target membership remain aligned.
2. Finish the employment-terms cutover before enabling tenant context: validate and apply the atomic draft RPC migration in isolated Staging; verify the actual legacy table schema and constraints; add runtime/two-company integration coverage; and confirm all mutation role rules. The read endpoint returns five-minute signature URLs only to authorized viewers. Tenant-enabled browser read and mutation views use the Edge Function, but save remains unavailable until the RPC migration is installed. The browser no longer reads `profiles.job_title` in the enabled save path; the Edge Function retrieves it only after same-company active membership authorization.
3. Replace the global employee-code compatibility dependency only after every operational read and database constraint has been migrated; then prove duplicate codes are allowed across companies but rejected within one company.
4. Add executable integration tests for Auth/profile/membership rollback, global username collisions, same-company duplicate employee codes, cross-company duplicate employee codes, cross-company target rejection, suspended memberships, and multi-company administrators.
5. Review the leave-settings composite key and RLS prerequisites, then run two-company isolation tests against a non-production staging schema.
6. Keep all feature gates disabled until the above tests pass.

## Safety state

- Company-context bootstrap remains hard-disabled in the frontend.
- Member-administration, username-update, and leave-settings Edge Function gates remain disabled.
- No SQL draft was applied, no live table or record was changed, no Edge Function was deployed, and PR #9 was not merged.

### Owner/admin workspace staff panel

The tenant bootstrap mounts a staff panel in the manager home only
when `TEAMHUB_COMPANY_STAFF_ROSTER_ENABLED === true`. The browser requests the
company roster only after the user opens the panel, binds the request to the
verified Auth session and workspace, and clears the old list on workspace
change, sign-out, role loss or closing the panel. It does not call the
legacy global profile query. A separate, default-off
`TEAMHUB_COMPANY_STAFF_EDITOR_ENABLED` flag shows the workspace name, job
title and membership status editor. It requires explicit confirmation and
sends the exact version from the admin roster. A changed row has to be
reloaded before saving; neither password changes nor global account status
are exposed in the panel. Administrators can see
active and suspended company memberships; global account status is governed
separately by the existing roster endpoint.

Keep the frontend flag and the existing member-management service flag off in
production. The local browser fixture is not evidence for hosted staging.

### Offsite check-in button

The tenant-only button is off by default
(`TEAMHUB_COMPANY_OFFSITE_ATTENDANCE_ENABLED`). When enabled for an isolated
test build, the read-only attendance status endpoint supplies permission for
the authenticated employee, selected company and current Cairo work date. The
button is hidden on context change until the new status is confirmed; the
actual offsite write independently rechecks the same server rules. The
two-company synthetic browser fixture covers the whole offsite shift
(check-in, break start/end, checkout) without location coordinates.

### Manager daily attendance

The tenant home has a separate read-only daily report controlled by
`TEAMHUB_COMPANY_MANAGER_ATTENDANCE_ENABLED` (off by default).
The report combines only the selected company's employee roster, attendance
and approved leave rows for the selected day. It rejects mismatched row data
and clears results when the date, company, role or account changes. "No
record" does not classify an employee as absent. The report does not load
location history or open the legacy global attendance panel.

### Employee account creation lifecycle

The existing employee-creation service remains disabled by default. It checks
the same company administrator twice: before collision checks and again just
before creating the Auth account. If saving the profile or company
membership fails, it attempts to delete only the new profile and Auth
identity. If either cleanup fails, it reports an unconfirmed result, not a
safe automatic retry. The success receipt contains the new employee ID and
company ID, never credentials.

The local Deno fixture executes the actual endpoint and Supabase SDK against
loopback Auth and PostgREST responses. It covers role and company checks,
username/code conflicts, both compensation paths, and failure to confirm
cleanup. It does not replace hosted Auth, constraints or staging verification.

The owner/admin staff panel has a separate frontend opt-in,
`TEAMHUB_COMPANY_STAFF_CREATE_ENABLED`, for creating a new username-based
employee account. The manager confirms the company and account identity
without displaying the password in the confirmation. The password field is
cleared on confirmation, cancellation, change of workspace and close. A
mismatched/missing receipt prompts review, never an automatic retry. Keep
both frontend and service flags off until isolated hosted tests pass.

### Repeatable local staff readiness pass

Run `node scripts/check-staff-rollout-local.mjs` with these four absolute
local dependency paths: `TEAMHUB_CHROMIUM` (executable),
`TEAMHUB_PLAYWRIGHT_MODULE`, `TEAMHUB_BROWSER_SUPABASE_SDK` (UMD browser
bundle), and `TEAMHUB_PGLITE_MODULE`. The runner starts the preview and
employee fixtures, the manager edit/create, attendance and leave components,
and the tenant SQL fixtures. It also rechecks notebook recovery while switching
companies, sign-in restoration and exact workspace selection, and accepting an
invitation without re-submitting it if the dashboard needs a retry. It rejects missing dependencies, does not
forward credentials/hosted environment settings to any check, and does not
deploy a build. It reports local verification only. Before approving release,
run the real two-company Auth, RLS, invitation and Storage scenarios on a
separate confirmed project with synthetic accounts.

### Initial employee daily report (no linked customers)

The new Edge entrypoint is off unless
`TENANT_EMPLOYEE_INITIAL_REPORT_ENABLED` is explicitly configured. It derives
the employee from verified Auth, not request fields. The SQL transaction
validates active membership, the exact Cairo date and currently open company
campaign, and uses an insert-only uniqueness boundary. Reports that require
linked customers are rejected instead of writing an incomplete report; edits,
deductions and deferrals remain separate. The new RPC has no execution
grants, including service role, in the draft. A future isolated staging
procedure must verify prerequisites and explicitly approve enabling the
service; the local fixture grants service execution only in disposable SQL.

The employee's Reports tab has a separately default-off initial submission
form (`TEAMHUB_COMPANY_EMPLOYEE_INITIAL_REPORT_ENABLED`). It pins the company,
employee session, campaign and Cairo date, computes total messages from the
three supported categories, and confirms exact scope before sending. It only
offers a new report when no report is recorded for that day. A doubtful or
conflicting receipt clears the form until the employee refreshes. Later
edits and reports with linked customers remain disabled in this form.

### Initial reports with linked customers (SQL draft)

The linked-customer transaction records the initial report, its exact
customer rows and those customers' application amounts together. One customer
entry is required for each counted customer, and an invalid entry rolls back
the entire report. A catalog row is never treated as tenant-authorized just
because it exists: a private company/application allowlist and an active
catalog entry are both required. The draft provides no execution or table
grants. Do not fill the allowlist from live data or automatically authorize
the global catalog. Confirm current customer/application column types,
constraints and triggers on isolated staging before adding the separate
Edge/browser path. No customer linking by name, date alone, or global lookup.

The report Edge service accepts the linked mode only behind an additional
`TENANT_EMPLOYEE_LINKED_REPORT_ENABLED` switch. Its catalog reads only active
explicitly approved entries for the current company and employee; the
response contains identifier and name only. Report receipts contain no
customer information. Both catalog and linked submission SQL functions
remain without execution grants. Browser wiring is a separate step.

The initial report form has a second, default-off frontend flag
`TEAMHUB_COMPANY_EMPLOYEE_LINKED_REPORT_ENABLED`. The catalog response must
match the selected company and the current employee/session. Rows and
catalog are erased on company change or closing the form. The count in
«معاهم» is derived from the actual customer rows; the confirm dialog shows
counts, not contact details. A missing catalog never falls back to the
global catalog. The synthetic staff rollout fixture exercises both company
catalogs and the refresh step after an unconfirmed attempt.

### Same-day report edit (SQL draft)

The draft updates only counts outside the linked-customer group and the
report notes. It verifies the original company, campaign, report, employee
and current Cairo date. It rejects an expired explicit deadline, exemption
or unresolved legacy-only deferral, and does not enable edits of prior
days. The revision changes on every accepted UPDATE, including changes
outside the new path; a no-op does not fire normal update triggers. The
draft checks the exact customer links without modifying them and exposes
no browser or service grant. An isolated implementation must verify
deployed deadline rules and ordinary update triggers before expansion.

The same-day edit Edge endpoint has an independent default-off flag,
`TENANT_EMPLOYEE_SAME_DAY_REPORT_EDIT_ENABLED`. Preflight returns only a
current employee's matching editable report version, counts and notes:
no customer identities, another employee ID or manager settings. The
update rechecks scope and revision in SQL; a stale/ambiguous result requires
a fresh load. Both SQL adapters have no grants in the draft. The browser
form remains a separate step.

The report screen can open the same-day editor only with its separate
`TEAMHUB_COMPANY_EMPLOYEE_SAME_DAY_EDIT_ENABLED` frontend flag. It confirms
that the preflight matches the existing history row, retains the immutable
linked customer count, and rechecks the signed-in employee and workspace
before accepting a write receipt. Old or unconfirmed edits clear the form
until refreshed. The customer editor and previously submitted dates are
not available while editing an existing report.

### Direct employee customer registration

The unapplied draft creates a company-scoped contact and its approved
application amounts in one transaction without a source report or campaign.
An exact retry returns the same scoped receipt; a changed payload using the
same key conflicts. A deliberate new registration using a fresh key is not
silently merged, even for a previously used contact. No global master
customer is searched or changed. The private receipt contains only a
digest and scoped identifiers; service and browser execution grants remain
revoked. Select the approved company catalog and verify live column types
and triggers on isolated staging before enabling the separate service/UI.

### Recheck before asking for release approval

1. **Branch parity and local regression.** Record the exact development SHA
   and GitHub workflow result. Run `node scripts/check-staff-rollout-local.mjs`
   with the four absolute local paths above. Its Chromium runs never use live
   employee data. It now also covers report CSV, customer execution filters,
   manager sale-request refresh, the employee account and agreement summary,
   and assigned projects. Local success does not enable any flag.
2. **Repeat actual Auth, PostgREST and Storage tests on that same SHA.** The
   Windows disposable-stack report on Codex's
   [verification branch](https://github.com/a7medsa3dx/TeamHub-Pro/commit/f4fe07aa8ca142fa72659828a5cfa8d4a6b396c8)
   documents an older revision (`a32f65d` plus its fixture kit). Reproduce on the
   release candidate with two synthetic workspaces and exact scoped actors.
   Verify current/denied login and workspace switching, retained and cleared
   sessions, wrong-company rows and writes rejected, private media retry
   without duplicate objects, authorized download and denied direct access.
   Do not substitute the production backend or reuse fixture-only grants.
3. **Verify each enabled workflow and leave unchecked gates off.** Validate
   employee attendance and leave limits, manager approvals, first/same-day
   report submission and replay, existing and first-company invites, and the
   social consent/privacy/blocked-account boundaries actually enabled. Check
   signup and project-read prerequisites separately. Public previews must use
   explicitly isolated server configuration; never open the raw development
   page as a live integration test.
4. **Keep sale mutations out of cutover until the schema is known.** The
   read-only [Codex preflight](https://github.com/a7medsa3dx/TeamHub-Pro/commit/21b653357c04b813769e5d58ca585f7038dc723b)
   is evidence of a check, not implementation of approval or commission.
   Missing routines and write-hook prerequisites are detailed in
   [the sale request checklist](TEAMHUB_SALE_REQUEST_WRITE_STAGING.md).
   Do not infer atomicity from UI behavior or existing calculated totals.
5. **Approval is a separate step.** Record remaining blockers, flag state
   and rollback for the reviewed branch; do not merge, deploy, or touch the
   live employee project without explicit approval.
