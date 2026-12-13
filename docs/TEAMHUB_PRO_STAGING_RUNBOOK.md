# TEAMHUB PRO — Staging & Safe Release Runbook

> Status: preparation only. This document does not create a Supabase branch, run SQL, change Auth settings, deploy Edge Functions, or modify production data.

## 1. Current environment inventory

- Supabase production project: `xksqddhhnrpmutkxjjaj` (El-lithy Group).
- Supabase development branches: none currently exist.
- Git working branch for the release candidate: `naghm/continuous-development`.
- Production branch: `main`.
- The repository is a mostly single-file PWA (`index.html`) with Supabase Edge Functions under `supabase/functions/`.
- The existing quality workflow runs static JavaScript validation and Edge Function type checks. Production browser smoke tests are restricted to `main`.

**Do not use the production project as a staging target.** A staging project/branch must be explicitly identified and verified before any migration or write operation.

## Local candidate evidence (no deployment)

First verify the current remote `main` and development commit SHAs. In a clean,
non-shallow checkout of the exact development candidate, with the local
browser and PGlite paths set as documented for the staff rollout runner:

```sh
node scripts/check-expansion-candidate-local.mjs BASE_SHA CANDIDATE_SHA > /tmp/teamhub-local-evidence.json
```

This runs inline, preview, all checked-in Node suites and the synthetic staff
rollout suite. Staff rehearsals include the opt-in employee sale
preflight, team-leader attendance, and the separate personal-account
browser journey (onboarding, finance previews and company interest).
These browser flows use synthetic backend responses.

Set `TEAMHUB_TEST_EXPANSION_NATIVE=1` to require the disposable
PostgreSQL/Auth/PostgREST suite in the same pinned run. Set the absolute
local paths for embedded PostgreSQL, pg, PostgREST, GoTrue, the Supabase
SDK and jpeg-js from
[the native fixture guide](TEAMHUB_NATIVE_OPERATIONAL_ACCEPTANCE.md).
The native suite makes real local Auth and database calls for signup,
CV, invitations, finance, employee operations and team-leader access.
Without that option, native status is `not_requested`, never a pass.
The staff and native suites cannot use a remote DB URL supplied in the
environment. The JSON separately records hosted Auth/RLS/Storage and
sale-writer schema/behavior as not verified.

A green parent suite is not sufficient evidence. The candidate record requires
the exact separate local proofs for employee and manager attendance, calendar
read gateways, and read-only report and attendance preflights. A missing or
duplicated required proof fails the requested rehearsal; unrequested native
checks stay `not_requested`. These checks never approve a cutover or enable
company-side password changes for independent personal accounts.

The runner refuses mismatched or dirty checkouts, missing/diverged
baselines, and incomplete Git history. It creates no Git refs and does not
contact a Supabase project. The baseline must be verified separately; the
runner performs no fetch. Its JSON is only local evidence, never approval
to merge or deploy, and does not verify the isolated staging gates below.

## 2. Staging prerequisites

Before the first database migration:

1. Create/identify a dedicated Supabase development branch or separate staging project.
2. Confirm its project ref is not `xksqddhhnrpmutkxjjaj`.
3. Confirm billing/compute implications before creating a Supabase branch; branch creation may incur charges.
4. Use synthetic test identities and synthetic customer/sales data only. Do not copy production personal data into staging.
5. Configure staging-only secrets for Auth, Edge Functions, push, and storage. Never reuse production service-role keys or dispatch secrets.
6. Build a dedicated preview artifact, not a raw checkout or an ordinary
   branch preview. The production HTML includes the live backend by design.
   Do not change production Cloudflare Pages variables.

### Generate a preview without a production fallback

Use a dedicated staging Pages origin (for example, `teamhub-staging.pages.dev`)
and the browser publishable key for the separately verified staging project.
Set the three environment variables below; do not paste any service-role or
server secret. The output directory must be new and outside the checkout.

```sh
export TEAMHUB_PREVIEW_ORIGIN="https://teamhub-staging.pages.dev"
export TEAMHUB_STAGING_SUPABASE_ORIGIN="https://<verified-staging-ref>.supabase.co"
export TEAMHUB_STAGING_SUPABASE_PUBLISHABLE_KEY="<staging-browser-publishable-key>"
node scripts/build-staging-preview.mjs /tmp/teamhub-preview-artifact
```

This command writes files only; it does not upload or deploy. The generated
preview has an explicit origin check, a browser connection policy limited
to the configured backend, and no manifest or service worker. Use an unused
origin/browser profile; a previously installed service worker is not a
safe staging test surface. Keep Auth redirects restricted to the dedicated
preview, and never use employee credentials or production data here.

### Isolated manager sale approval preview

Build the ordinary preview first: review and approval are **off by default**.
For a separate preview candidate, opt into the scoped manager Sales and V2
request queue, then opt into approval separately:

```sh
export TEAMHUB_VERIFIED_STAGING_SUPABASE_REF="<verified-nonproduction-project-ref>"
export TEAMHUB_PREVIEW_MANAGER_SALE_REVIEW_ENABLED=true
export TEAMHUB_PREVIEW_MANAGER_SALE_APPROVAL_ENABLED=true
node scripts/build-staging-preview.mjs /tmp/teamhub-manager-sale-preview
```

Use these with the same isolated origin, backend and browser-key variables
above. The review profile includes the existing reject control; it does not
enable employee sale-submission writes. Approval without the review profile
fails the build. The output starts neither a deployment nor any SQL or Auth
configuration. It contains no service-role credential, and the flags do not
grant server access.

The review function still requires the exact paired staging origin, confirmed
Auth and its existing MFA policy; the server needs both
`TENANT_COMPANY_SALE_REQUEST_REVIEW_ENABLED` and
`TENANT_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED` for approval.
The draft SQL adapter is ungranted; do not treat successful packaging as a
working hosted flow. Verify the compatible schema and operational lock impact
with synthetic existing customers, then separately review the minimal access
needed for the staged smoke before enabling either write action.

For local browser verification, set `TEAMHUB_PLAYWRIGHT_MODULE` to a local
`playwright-core/index.mjs`, `TEAMHUB_BROWSER_SUPABASE_SDK` to the installed
SDK’s `dist/umd/supabase.js`, and optionally `TEAMHUB_CHROMIUM` to the
Chromium binary. Run `node scripts/check-staging-preview-browser.mjs`.
It serves a synthetic backend on loopback and blocks all external requests.
The smoke proves browser request routing and origin/CSP guards; it does
not verify real sign-in, RLS, Storage, Edge, Realtime, or hosted staging.

For a narrow sign-in and company-choice compatibility check on the exact
generated staging artifact, use the local browser dependencies above:

```sh
for profile in iphone android desktop; do
  for locale in ar en; do
    TEAMHUB_TEST_DEVICE_PROFILE="$profile" TEAMHUB_TEST_DEVICE_LOCALE="$locale" \
      node scripts/check-company-employee-reports-browser.mjs
  done
done
```

The iPhone-style profile requires locally installed Playwright WebKit; the
Android-style and desktop profiles use local Chromium. This checks saved
language and direction, visible on-screen controls, mobile button size and
choosing the authorized company using synthetic Auth on loopback. It is not a
physical device test or hosted Staging proof.

With the same local browser dependencies, run
`node scripts/check-company-employee-reports-browser.mjs` to exercise the
actual employee login form, Supabase SDK, company context provider and
report tab against synthetic Auth/Edge/Data API responses. The harness
enables company mode and the separate
`TEAMHUB_EMPLOYEE_REPORT_COMPANY_SELECTOR_ENABLED` browser flag in served
loopback HTML only. It chooses each company through the real report-tab
buttons and checks HTTP 409 selection, exact company and employee filters,
and that a late response cannot replace the report after a switch. Sign-out
removes the chooser and clears the report. The same smoke also enables
`TEAMHUB_EMPLOYEE_COMPANY_CUSTOMERS_ENABLED` only in the loopback fixture,
then switches companies in the real customer tab and confirms the list is
read-only and restricted to the signed-in employee and selected workspace.
In enabled company context, this tab never falls back to legacy unscoped
customer or assignment entry points. With
`TEAMHUB_EMPLOYEE_PENDING_ASSIGNMENTS_ENABLED`, opening the assignment
section uses the read-only `20261211_company_employee_pending_assignments.sql.draft`
RPC. It checks the active authenticated employee and workspace, today's task
setting and pending state. It returns only the current employee's minimal
contact fields and does not show an assignment badge. The separate
`TEAMHUB_COMPANY_EMPLOYEE_ASSIGNMENT_RESPONSE_ENABLED` browser flag and
`TENANT_EMPLOYEE_ASSIGNMENT_RESPONSE_ENABLED` Edge flag are default off;
the local runner tests them with synthetic responses only. The unpublished
`20261211_company_employee_assignment_initial_response.sql.draft` prepares
a first-response transaction. It checks the effective task setting and the
pending assignment, assignee and customer within the same company, updates
only the result and employee note, and grants no execution to API roles.
A conflict or unconfirmed write refreshes only the scoped pending list without
retrying the write. Verify the real result type, customer links and update
triggers and retire the unscoped legacy write before exposing this route. Other legacy
sections remain subject to separate review. This test
does not enable the product's company mode or validate hosted Auth/RLS.

For the direct registration trial, the local rollout runner enables
`TEAMHUB_TEST_EMPLOYEE_DIRECT_CUSTOMER=1` in the Chromium fixture only. The
browser UI has its own default-off
`TEAMHUB_COMPANY_EMPLOYEE_DIRECT_CUSTOMER_ENABLED` gate and the independent
Edge gate is `TENANT_EMPLOYEE_DIRECT_CUSTOMER_ENABLED`. The customer tab
requests the current company's approved apps. A missing or mismatched catalog
does not use legacy apps. An unconfirmed save offers an exact request replay
for the same verified workspace; a conflict requires reviewing history first.
No real Auth, Edge invocation, current production history or SQL grant is
verified by the browser fixture. See the direct customer function README for
the staged Edge contract.

The separate employee monthly sales read draft derives the employee from
Auth, constrains both sales and the employee target to the exact company
and selected month, and returns decimal text and counts, not transaction
rows. It does not return commission, other employees or company targets.
Disabled or absent employee targets are not replaced with a global value.
The Today panel is gated by the default-off
`TEAMHUB_COMPANY_EMPLOYEE_MONTHLY_SALES_ENABLED` browser flag. The local
rollout fixture tests this flag without enabling the draft execute grants.
Before activation, verify the date and numeric column types, the tenant
keys, privileges, and the two-company Auth checks on isolated staging.


The invitation link opens the app at `/invite`. The page removes the
one-time token from the address, holds it in memory for that page only,
and requires sign-in with the invited verified account and an explicit
Accept click. Refreshing loses the in-memory token; reopen the original link
if needed. Acceptance refreshes server-verified company choices before
offering to open the company. It does not create a new Auth account.
Accounts with no existing workspace can use a separate, temporary Auth
client on the invite page when the first-company browser flag
(`TEAMHUB_FIRST_COMPANY_INVITE_SIGNIN_ENABLED`) is explicitly enabled.
It never sets the normal sign-in session. MFA-required accounts are not
permitted to complete with a password alone. The Edge/SQL path still defaults
off with no new grant. Normal login remains required after acceptance.
The UI is default off behind `TEAMHUB_COMPANY_INVITE_LINKS_ENABLED`, separate
from `TENANT_INVITATIONS_ENABLED`. Before rollout, verify the rewrite,
referrer and no-store headers, and acceptance on isolated hosting.

The manager staff roster can issue a member-only invitation link when both
`TEAMHUB_COMPANY_STAFF_INVITATION_ENABLED` and `TEAMHUB_COMPANY_INVITE_LINKS_ENABLED`
are enabled. The independent server gate still applies. The inviter must be
the active owner or admin of the displayed workspace, confirm the recipient
email and workspace, and share the resulting link manually. It never sends
mail or creates an Auth account. The server must accept `create_staff_link`
and be configured to emit links to the same app origin; older deployments
will reject this action without a write. Check both issuance and acceptance
with synthetic identities on an isolated deployment before rollout. Do not
repeat an unconfirmed issue request: a pending invitation may already exist.

### Reviewed employee notebook, sale history, and post photos

- The notebook's read-only Today card is gated by
  `TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED`. It reads the current worker's
  exact company only, never falls back to shared/legacy records, and closes
  on workspace, screen or session changes. Verify the existing notes
  `company_id` backfill and per-company RLS before turning it on.
- Sale request history is separate from totals. It lists the signed-in
  employee's pending, recorded and rejected statuses only.
  `TEAMHUB_EMPLOYEE_SALE_REQUEST_HISTORY_ENABLED` stays off; no API execute
  grant is included in the SQL draft.
- Photo upload plus display in the editor is off by default. Retest
  approved private image download and the denied viewer with a real staging
  bucket; the loopback Edge test uses a synthetic Storage substitute.
  A preview Pages origin requires an explicitly matching, nonproduction
  runtime backend. A malformed PNG needs a replacement file, while an
  unconfirmed response can be retried with its original request ID.

The separate leader roster draft authorizes exactly an active
`team_leader` with an explicit active lead assignment in that company.
It provides assigned team names/counts and minimal member names for the
chosen team, without HR fields, sales, messages or cross-team visibility.
No execution grant is included. The isolated roster dashboard is off unless
`TEAMHUB_COMPANY_TEAM_LEADER_DASHBOARD_ENABLED` is explicitly enabled.
It does not mount the employee or administrator shell. Verify real team
membership and role lifecycle in isolated staging before exposing it.

Platform oversight remains separate from tenant dashboards. The registry
client is default off, does not trust a tenant role or JWT metadata, and
projects only company lifecycle metadata. The existing Edge endpoint
rechecks the active account and platform registry grant before returning
a page; it does not expose employee or tenant records. Verify suspended
platform grants, ordinary company owners and credential/session changes
with synthetic users on the isolated backend. The explicit
`/platform-registry` route defaults off behind
`TEAMHUB_PLATFORM_REGISTRY_ENABLED`, uses its own in-memory Auth session,
and has no tenant dashboard, membership requirement or company write
controls. Password sign-in does not bypass an enrolled second factor.

## 3. Baseline and recovery checkpoint

Record before each migration batch:

- Staging project ref and region.
- Current migration list and latest migration version.
- Schema-only backup/export and a verified restore point.
- Edge Function names and deployed versions.
- Auth URL configuration and redirect allow-list.
- Storage bucket names, privacy, and policy inventory.
- Realtime publication membership.
- Current Git commit SHA and deployment URL.

A backup is not considered verified until a restore has been tested in an isolated database. Keep the previous application build available for rollback.

## 4. Synthetic tenant fixture

Create two isolated test companies in staging only:

| Fixture | Company | Owner | Employees |
|---|---|---|---|
| Tenant A | Example North | owner-a | employee-a1, employee-a2 |
| Tenant B | Example South | owner-b | employee-b1 |

Also create:
- One authenticated user with no company membership.
- One suspended membership in each tenant.
- One platform moderator identity, only if the moderator role is implemented.
- Customers, assignments, attendance, reports, notes, tasks, sales, and chat records whose foreign keys remain within their own tenant.

Use reserved test email domains and generated IDs. Never use real employee names, phone numbers, customer data, or production credentials.

## 5. Migration execution protocol

Migrations must be small, ordered, idempotent where practical, and independently reversible.

For each batch:

1. Review SQL and its rollback plan.
2. Confirm the target project ref is staging.
3. Capture the baseline checkpoint.
4. Apply the migration to staging only.
5. Run schema, RLS, RPC, Edge Function, and browser tests.
6. Verify both positive access and cross-tenant denial.
7. Record migration version, test output, and commit SHA.
8. Stop immediately on unexpected row counts, policy errors, data drift, or failed rollback.

Never run a production migration automatically from a feature-branch workflow.

## 6. Required security test matrix

| Actor | Own tenant | Other tenant | No membership | Suspended membership |
|---|---|---|---|---|
| Anonymous | Public data only | Public data only | No private access | No private access |
| Employee | Allowed by permission | Denied | Denied | Denied |
| Company owner/admin | Own company only | Denied | Denied | Denied |
| Platform moderator | Explicit moderation scope only | Explicit moderation scope only | No implicit access | No implicit access |

Test every table, view, RPC, Edge Function, Storage bucket, Realtime channel, and push path. Include:
- SELECT/INSERT/UPDATE/DELETE with both allowed and forbidden tenant IDs.
- Forged `company_id`, `employee_id`, `parent_id`, sender, and recipient values.
- Cross-tenant foreign-key combinations.
- Username normalization, case-insensitive uniqueness, and whitespace normalization.
- Username collision attempts under concurrent requests.
- Employee-code uniqueness within a company.
- Search/discovery, follow/connect/block/report, and direct-message authorization.
- Storage object listing, upload, download, and signed URL leakage.
- Realtime subscription filters and push recipient derivation.
- Edge Function authorization when the caller is inactive, suspended, or belongs to another company.

A UI filter is never accepted as an authorization control; the database and server functions must enforce tenant boundaries.

## 7. Regression and release gates

Do not proceed to production until all gates pass:

- Existing single-company TEAMHUB workflows continue to work.
- Login, password reset, username update, and account suspension are tested.
- Attendance, schedules, leave, reports, deductions, sales, commissions, targets, customer assignment, notes, tasks, and chat pass regression tests.
- Arabic/English, RTL/LTR, mobile/desktop, dark/light, and PWA offline/update behavior pass.
- No uncaught browser errors or horizontal overflow.
- All tenant-isolation tests pass with zero cross-tenant reads or writes.
- Security-definer functions, views, grants, and RLS policies have explicit reviewed scopes.
- A tested rollback restores both schema and application compatibility.
- Production backup and release window are confirmed.

## 8. Rollback strategy

- **Application-only failure:** revert the preview deployment to the previous known-good build.
- **Additive schema failure:** apply the reviewed down migration only after confirming no dependent writes rely on the new objects.
- **Backfill failure:** stop writers for the affected staging feature, restore the checkpoint, and rerun after fixing the mapping.
- **RLS/function regression:** restore the prior policy/function definition from the recorded migration; verify with the full access matrix.
- **Production incident:** do not improvise a destructive rollback. Stop rollout, preserve logs, and use the approved production recovery plan.

Prefer expand → backfill → verify → switch reads/writes → contract. Destructive column/table removal is a separate release after a compatibility window.

## 9. Production change approval boundary

Production database changes, including DDL, data backfills, RLS policies, grants, functions, Auth configuration, Storage policies, and Realtime publication changes, require the owner's explicit approval after the exact change and impact are presented. Approval to continue general development is not approval to mutate the live database.

Production deployment or merge to `main` is a separate release action and must not be inferred from staging approval.


## 10. Verified production tenant baseline (read-only, 2026-12-05)

The current production inventory was rechecked without writes:

- 58 public base tables, 0 columns named `company_id`, `tenant_id`, or `organization_id`.
- 192 public RLS policies and 94 foreign-key constraints.
- 44 public `SECURITY DEFINER` functions in the current catalog inventory.
- `profiles` still contains global account and employee fields, with legacy roles `owner | employee` and a global employee-code unique constraint.
- `company_settings` remains a singleton row; current workspace display name is WANEES, Alexandria, Egypt.
- Existing migration history ends with `20261205061036_enforce_global_unique_usernames`.
- The current profile RLS includes owner-wide profile access, self-profile access, and an active-account guard. Company settings are readable by every authenticated user under the existing policy.

The Security Advisor currently reports warnings including 10 SECURITY DEFINER signatures executable by `anon`, 22 executable by `authenticated`, leaked-password protection disabled, and `pg_net` in `public`. These require function-body/caller review; do not blanket-revoke or move extensions.

## 11. Phase-1 additive migration draft

A review-only draft exists at `supabase/drafts/20261205_workspace_membership_foundation.sql.draft`. It proposes:

1. Add a `companies` registry and a `company_memberships` table.
2. Add a separate global `profiles.account_status` while retaining legacy `profiles.active` for compatibility.
3. Backfill the existing singleton workspace and the six existing profiles, preserving every profile UUID and current operational foreign key.
4. Map legacy `owner` to company owner and legacy `employee` to company member; map the legacy active/inactive flag to global `account_status`, while preserving the company membership as active.
5. Enforce employee-code uniqueness within a company while deliberately retaining the existing global unique constraint until a later verified cutover.
6. Enable RLS on the new tables with no policies, so API access fails closed until the policy phase is separately reviewed.

The file is deliberately suffixed `.sql.draft`; it is not in the Supabase migration history and has not been applied. The draft must first be tested against a disposable schema clone, then revised for exact slug/backfill mapping, RLS helper design, and rollback before any staging application. No production or staging writes have been made.

The first additive phase intentionally does **not** add tenant IDs to all 58 operational tables. That is a separate, table-by-table expansion after ownership mapping for every foreign-key chain, view, RPC, Edge Function, Storage object, and Realtime publication is documented. Do not turn on multi-company reads until that work is complete.


### Backfill status reconciliation required

A read-only grouped query found six profiles: one legacy owner with `active = true` and five legacy employees with `active = false`. The draft intentionally maps the five inactive employees to global `account_status = 'suspended'` and the owner to `account_status = 'active'`, while preserving all six company membership rows as active. Global suspension and company membership are separate states. This is a data-preservation rule, not a claim that the five employees should remain suspended. Before any staging migration, reconcile the intended account states with the product owner and verify why all five employee rows are currently inactive. Do not silently flip them to active during migration.


### RLS and server resolver draft

A second review-only SQL artifact exists at `supabase/drafts/20261205_workspace_membership_rls.sql.draft`. It defines private SECURITY DEFINER membership predicates with an empty search_path and row_security=off, grants execution only to authenticated users, allows only membership-scoped reads of companies/memberships, and deliberately omits client-side membership write policies. This is a design draft; its function ownership, schema privileges, behavior under PostgREST, and RLS bypass assumptions must be verified in staging.

The server-side resolver scaffold is `supabase/functions/_shared/tenant-auth.ts`. It is Deno-tested and type-checked, but not yet imported by the legacy account Edge Functions. Do not treat the scaffold as active authorization until those functions are migrated and integration-tested.


## 12. Phase-2 operational tenant drafts (read-only design checkpoint, 2026-12-06)

The following review-only artifacts were added after the complete table/FK/RLS/function inventory:

1. `supabase/drafts/20261206_operational_company_id_backfill.sql.draft` — adds `company_id`, FK, and index to the 52 company-owned operational tables; copies the singleton company/attendance/daily-report settings into `company_workspace_settings`; retains old singleton tables. On PostgreSQL 11+, it adds the constant legacy default with the new column, so the first pass does not issue row UPDATEs or fire ordinary UPDATE hooks. The draft refuses a partial or drifted existing column. It retains a temporary default for old single-company inserts. Remove these defaults before enabling multiple memberships. Review DDL event triggers and lock duration, and rehearse backup/restore and the exact catalog before any hosted application.
2. `supabase/drafts/20261205_workspace_membership_rls.sql.draft` — grants authenticated users read-only access to companies, memberships, and workspace settings through private membership predicates. It must run after the workspace foundation and operational settings backfill.
3. `supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft` — adds restrictive `FOR ALL` tenant guards to all 52 operational tables. Because these are restrictive, they AND with legacy permissive owner/employee policies. It must run only after every company_id backfill is verified.
4. `supabase/drafts/20261206_profiles_tenant_rls.sql.draft` — replaces global-owner profile access with self and same-company staff reads and revokes direct client profile writes. It must wait until every legitimate profile edit is handled by a trusted endpoint; the manager employee-edit UI still needs cutover.
5. `supabase/drafts/20261206_company_scoped_colleague_rpc.sql.draft` and `20261206_company_scoped_sales_contribution_rpc.sql.draft` — replace global colleague/sales functions with selected-company behavior and single-membership compatibility wrappers.
6. `supabase/drafts/20261206_revoke_anon_definer_rpc.sql.draft` — revokes PUBLIC/anon EXECUTE from the 10 anon-executable SECURITY DEFINER signatures while retaining authenticated access. It is a separate security approval.
7. `supabase/drafts/20261206_revoke_legacy_avatar_rpc.sql.draft` — revokes authenticated access to the legacy avatar RPC only after the new avatar Edge Function/UI has been deployed and smoke-tested.

The branch now includes tenant-aware account, avatar, employee-membership, and company-settings Edge Functions, plus a company creation endpoint disabled by default unless `TENANT_COMPANY_CREATION_ENABLED=true`. These functions depend on the drafts above and are not deployed.

## 13. Staging execution order and release gates

The checkout can print the limited, hash-checked test inventory without
connecting to any database:

```sh
node scripts/check-staging-sql-inventory.mjs
```

The atomic first-wave fixture consumes the exact foundation and backfill
drafts from this inventory, in that order. The four legacy/scoped writer keys
have a **separate** rehearsal. Auth mapping, RLS, legacy-key retirement and the
existing-customer approval chain remain separately reviewed drafts, not a
combined execution bundle. The inventory is not an authorization, does not
produce executable SQL, and does not verify any hosted schema.

Do not apply all drafts as one migration. On a disposable staging clone, use this order:

1. Snapshot/restore checkpoint; verify the exact existing schema and the six legacy account states.
2. Apply workspace foundation + stable Auth email mapping; validate one legacy company, six profiles, and all Auth email mappings.
3. Apply company_id/settings backfill; validate all 52 tables have zero null company_id values, all company FKs validate, row counts remain unchanged, and company settings values match the singleton source.
4. Apply workspace RLS helper/read policies; test owner, member, manager, suspended account, suspended membership, and forged company ID.
5. Apply restrictive operational tenant guards; run the two-company matrix for SELECT/INSERT/UPDATE/DELETE and cross-company parent-child references.
6. Apply profile RLS only after manager edits and all self-service profile/avatar paths use trusted endpoints.
7. Apply company-scoped RPC replacements; test every direct caller and trigger side effect with two companies, including duplicate customer phones in separate companies.
8. Revoke anon SECURITY DEFINER execution and legacy avatar RPC grants as separate reviewed changes.
9. Only after all tests pass, deploy the new Edge Functions and tenant-aware UI to staging, run end-to-end PWA tests, then present the exact production migration/deploy plan for explicit approval.

**Hard stop:** no company creation, multi-company membership invitation, or second active company membership may be enabled until operational RLS, every SECURITY DEFINER RPC/trigger, service-role Edge Function, Storage path, Realtime subscription, and frontend read/write is tenant-aware. The company-create endpoint is feature-gated for this reason.

No staging database branch has been created and no staging or production SQL has been applied. Creating a Supabase branch may incur cost; do not create one without confirming pricing and receiving approval.


## Tenant cutover execution order — 2026-12-06 drafts

The following artifacts are a dependency-ordered review set. None has been applied to production.

1. **Staging prerequisite:** provision an isolated Supabase staging project or restore a database snapshot into an approved staging environment. Record cost/plan limits and a verified restore point. Do not create a paid branch or project without explicit approval.
2. **Global identity:** apply the stable Auth email mapping draft, then deploy/test the login and employee-account creation/update functions against the staging schema. Preserve global username uniqueness.
3. **Workspace foundation:** create companies and memberships, backfill the existing company and all profiles without changing profile IDs or legacy FKs, then apply fail-closed workspace RLS and verify owner/admin/manager/member visibility.
4. **Operational tenant keys:** backfill company_id into all 52 company-owned tables and create company workspace settings. Stop if any row cannot be mapped unambiguously to the existing workspace.
5. **Relational integrity:** add and validate the 90 composite company-keyed FKs. The migration intentionally fails if the source catalog differs from the reviewed 90-link inventory or if any cross-company parent/child row exists.
6. **Tenant uniqueness:** replace single-company unique constraints/indexes with company-scoped equivalents. Keep global username uniqueness and retain the legacy global profile employee-code constraint until all 60 employee-code UI reads are migrated.
7. **Profile and operational RLS:** replace global owner-wide profile access with same-company profile access; apply restrictive company guards to all operational tables; run actor A/tenant A vs tenant B tests, including an actor who belongs to both companies.
8. **Privileged RPCs and views:** remove unnecessary anonymous execution from guarded SECURITY DEFINER functions; convert all 22 authenticated SECURITY DEFINER functions to trusted company membership context; replace all six reporting/customer views with the company-aware security-invoker versions.
9. **Storage and Edge Functions:** migrate company brand uploads to `companies/<company_id>/brand`; retain global profile avatars and personal wallpapers; move any new chat attachments and signatures into company-prefixed paths; then enable the company-aware Storage policies. Deploy tenant-aware Edge Functions only after schema and RLS checks pass.
10. **Frontend cutover:** add the active-company selector/context adapter, update all 270 production `.from()` chains (268 on the development branch), 9 branch RPC calls, 7 branch Edge Function calls, five view queries, all upsert conflict targets, and 60 employee-code references. Update Storage upload paths in the same release.
11. **Two-company regression:** run owner/admin/manager/member scenarios across two synthetic companies, including duplicate employee codes across companies, globally unique usernames, same-user multiple memberships, parent-child forged IDs, RLS reads/writes, RPCs, views, Storage signed URLs, Realtime and push routing.
12. **Production release:** only after explicit approval, schedule a maintenance window, take a fresh backup, apply migrations in order, deploy Edge Functions, deploy frontend, smoke-test the legacy workspace, then create a second company and verify isolation. Roll back by restoring the backup and previous frontend/functions if any gate fails.

### Current validation boundary

CI validates JavaScript/domain contracts, migration-draft structure and Edge Function TypeScript. The separate **Synthetic SQL fixtures** job runs the SQL covered by the in-memory PostgreSQL suites below. It does **not** execute the complete migration chain, prove RLS with real JWTs, validate the 90 composite FKs against actual schema/data shapes, or exercise hosted Storage and Edge Functions. Those require an isolated staging database and authenticated A/B fixtures. Production remains unchanged.


## Deployed Edge Function source reconciliation

Before tenant cutover, the currently deployed source must be version-controlled and reviewed. The development branch now contains the exact source retrieved read-only for `employee-attendance` v17, `send-chat-push` v3 and `push-dispatch` v2. CI checks their existing Auth/secret contracts and type-checks all three. Their current deployed versions are unchanged. During staging integration, resolve each caller to a trusted active company membership and scope settings, attendance, messages, reminders, recipient selection, preferences and subscriptions to that company. Do not deploy the recovered legacy versions as a tenant-ready implementation.


### Edge Function tenant cutover branch status

The branch now includes company-scoped versions of `employee-attendance`, `send-chat-push`, and `push-dispatch`, with CI source-contract tests and Deno type checks. They resolve trusted membership, validate recipient membership/global account state, and include company_id in operational reads/writes/notification routing. The legacy Friday attendance overrides are limited to the original workspace. These versions must remain undeployed until the membership foundation and company_id backfill have been applied and validated in isolated staging; the currently deployed functions are unchanged.

### Local SQL smoke (no hosted project)

Run the same synthetic suites used by the CI job from the repository root:

```sh
deps="$(mktemp -d)"
npm install --cache "$deps/npm-cache" --prefix "$deps" --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.15
TEAMHUB_PGLITE_MODULE="$deps/node_modules/@electric-sql/pglite/dist/index.js" \
  node scripts/check-teamhub-sql-local.mjs
```

Each suite gets its own in-memory PostgreSQL database. The runner reports each
failure and returns nonzero if any suite fails. It accepts no database URL and
passes no credentials to the child suites. Individual suites remain runnable
with the same local module override:

| Suite in `scripts/` | Coverage with synthetic fixtures |
| --- | --- |
| `check-workspace-drafts-local.mjs` | Legacy profile backfill fixture; workspace/membership/settings visibility; team list and active assignment counts |
| `check-company-customer-catalog-local.mjs` | Catalog and completed sales aggregates; sale review queue; team notes and custom departments/field definitions |
| `check-company-monthly-targets-local.mjs` | Private manager target upsert, scoped month and roles, and target views |
| `check-company-report-controls-local.mjs` | Deferral/exemption draft RPCs: tenant and actor checks, Cairo dates, and idempotent writes and removal |
| `check-company-report-customers-local.mjs` | Exact report/customer links, linked manager alerts, campaign report counts, employee report context and private first submit |
| `check-company-sales-months-local.mjs` | Scoped monthly sales/targets, including months missing one type of row |
| `check-profile-text-posts-local.mjs` | Private-by-default text posts; owner access; public profile opt-in; bilateral blocks; no anonymous access or browser writes |

The fixtures use a minimal synthetic legacy schema and simulate identity. Passing
is pre-Staging evidence, not a release gate: full operational backfill and
compatibility, signed-in Supabase Auth/Data API, deployed Edge Functions,
Storage, Realtime and browser end-to-end checks remain outstanding.

### Workspace choice during sign-in

With the gated tenant entry and a synthetic account in two companies,
suspend just one membership after the login chooser loads and before
selecting it. Confirm the denied workspace never opens. The other
workspace must not open automatically: explicitly select it and confirm
the server checks it again. Separately suspend the test account and
confirm no choices or dashboard remain available.

### Employee attendance history

Keep `TEAMHUB_COMPANY_EMPLOYEE_ATTENDANCE_HISTORY_ENABLED` off outside
isolated Staging. Verify the existing signed-in employee attendance
SELECT permissions with two synthetic companies, including an active
member who switches between them. Review adjacent Cairo months and two
pages of a month: days are exclusive between pages, with in, out and
break times formatted in Cairo. Confirm no location, coordinates, or
other employee rows are fetched, and no prior rows survive a workspace,
account, period or sign-in change.

### Manager attendance CSV

Keep `TEAMHUB_COMPANY_ATTENDANCE_EXPORT_ENABLED` off outside isolated
Staging. With the manager attendance report enabled, verify that a
fresh export includes all pages for just the selected company and day,
Cairo times, and previously recorded attendance for now-suspended
employees. Verify a permission change, workspace switch or date
change before the fresh read finishes produces no file. The export
uses only the existing attendance/leave projection and manager roster.

### Report-control staging checks

For isolated Staging only, review `20261211_company_report_control_mutations.sql.draft`
after workspace roles, operational tenant columns and constraints. Verify
the actual table defaults, tenant foreign keys, grants, write policies,
and reporting deadlines/penalty behavior. Compare the legacy direct path,
which this draft does not change; retire or constrain that path before
multi-company activation. The draft adds a row revision maintained on each
write. With two approved test administrators, verify a cancellation from
a stale list leaves the newer record intact, even after restoring the
same deadline or recreating the exemption. Verify a fresh cancellation
affects only the exact company, employee, date and revision, and does not
delete a report or rewrite a recorded penalty. Verify that existing
create/deferral calls still work without a revision argument and that
authenticated reports can read revisions only through their existing
access rules.
Keep the company-mode UI read-only until these checks pass. The separate
`TEAMHUB_COMPANY_REPORT_CANCEL_ENABLED` switch stays off by default, and
must not be enabled against production or older SQL without the revision
guard.

### Exact report-to-customer links

In isolated Staging only, after the tenant-aware views, review
`20261211_company_report_linked_customers.sql.draft`. Test with
`scripts/check-company-report-customers-local.mjs` using the pinned PGlite
setup above. Records must have an explicit matching report ID, company,
employee, date and campaign (including two null campaign IDs).
Validate whether existing report writers generate all these fields.
Do not guess links for older or partially populated rows. Confirm
authorization and visibility against the real Data API before enabling
the company mode; the fixture check alone does not verify production
schemas, operational triggers or API integration.

### Employee report submission prerequisites

`20261211_company_employee_report_write_context.sql.draft` is internal and
does not authorize or implement writes. It resolves the authenticated member,
company, existing report and original campaign, current open campaign,
reporting requirement, explicit exemption and deferral fields. The local
report/customer smoke script tests this context with two synthetic companies.

`20261211_company_employee_report_initial_submit.sql.draft` prepares the
private, first-insert transaction for current Cairo-day reports with **no**
linked customers. It locks the active company/member/profile and the exact
open campaign, derives the actor from Auth, refuses stale date/campaign
and duplicate submissions, and leaves ordinary INSERT triggers intact.
No browser, public API or service grant is added. It does not change
deadlines, exemptions or deductions and cannot update existing reports.
A nonzero “with them” count is rejected until report/customer/application
writes can be made atomic. Before exposing even this bounded path, validate
the real triggers, campaign fields and tenant constraints in isolated Staging.

Before testing either employee report writer, prepare the company module
settings draft. For non-legacy companies, first submission (including linked
customers) and same-day edits require an explicitly enabled Reports row for
the selected company. A missing or disabled row denies writes; Sales and
Campaigns do not substitute for Reports. Both paths lock the settings row
through the transaction. The separately authorized existing-report read still
works, and only the exact legacy workspace retains previous behavior. This
does not grant API permissions, enable flags, or change a company setting.

The separate `20261213_reviewed_company_reports_module.sql.draft` reuses
the existing Reports row. It disables the earlier generic setter only for
Reports, adds a private reviewed transaction and records each real state
change in a private audit table. Missing and explicitly disabled are distinct
review states. Compare the exact timestamp without dropping microseconds; a
stale review needs a new read. This is not an API and grants no execution.
Verify the exact deployed writer and table hooks before exposing any paired
gateway. Do not use the older Reports setter or enable either employee flag
as part of testing the owner setting.

The paired `company-reports-setting` Edge handler requires the verified
staging project and origin plus its own default-off server flag. Only the
verified owner/admin can read the exact Reports setting or save a reviewed
change. The service adapters ship without grants; use a disposable local
service-role grant only for the fixture. Preserve the unrounded timestamp
and treat a conflict as a request to review again, not as permission to
auto-retry.

The My companies Reports editor also requires the separate default-off
`TEAMHUB_PERSONAL_WORKSPACE_REPORTS_SETTING_ENABLED` preview setting.
It must not open review controls without an authorized read of the
selected company. Confirm the exact old and new state, then verify the
save via readback. An ambiguous or stale save requires explicit refresh
before re-review; never issue a second write automatically.

The private `20261213_company_employee_report_day.sql.draft` is a
read-only, ungranted resolver for an exact verified active employee.
It uses that company's exact configured named timezone, retaining Cairo
only for the known legacy company. This does not change any consumer.
Before wiring it, reconcile first submission (including linked customers),
same-day edit and preflight, campaign eligibility and statistics, report
history, manager defaults, exemption/deferral dates, notifications and
deductions. A future operational path must use a trusted server instant,
not a date or zone suggested by the browser, and preserve all recorded
historical dates without backfilling or reclassifying them.

The ungranted calendar adapter and paired, default-off
`company-employee-report-calendar` Edge handler form a read-only
connection test. The only request field is the selected company ID. The
server derives the instant from PostgreSQL, verifies the employee in that
company, and returns just the company/date/timezone. It is not wired to
the report form or any writer. Leave hosted grants and
`TENANT_EMPLOYEE_REPORT_CALENDAR_ENABLED` off pending separate verification.

Before a coordinated Reports timezone handoff, use
`supabase/checks/company_report_calendar_preflight.sql` only in isolated
Staging. Start a read-only transaction with independently verified
unfiltered visibility and bind the company ID, its exact configured zone,
and the intended as-of instant. The snapshot compares Cairo and local date,
lists aggregate overlap/duplicate counts, compares eligible campaigns, and
counts exemptions and deferrals on either day. It omits employee and customer
details and excludes the legacy company. A clear snapshot only means those
limited checks did not find a conflict at that instant. It does not validate
live data, all consumers, schedules, or permission to switch.

Do not use an exemption or an elapsed deadline as an inferred submission
lock. The legacy UI describes those rules in terms of deductions; the
deployed SQL trigger policy is not present in this checkout. Before wiring
writes, recover the current insert/update trigger definitions and edit
window, verify deadline and deferral handling against tenant schedules, and
validate atomic storage of the report and its customer/application rows
against isolated Staging. Company-mode employee reports remain read-only.


### Personal text posts

`20261211_profile_text_posts_foundation.sql.draft` is separate from the
company notebook and follows the workspace profile and global privacy/block
drafts. Posts default to private and are visible to their active author.
A post marked public is visible to other signed-in active users only while
the author is active, discoverable, has a public profile, and neither side
has blocked the other. There is no anonymous read or direct client write.
The drafts are unapplied. The actual social shell contains a separate
signed-in own-posts panel for reading and explicitly saving private drafts.
It remains off unless both global social and `TEAMHUB_PROFILE_TEXT_POSTS_ENABLED`
are enabled, and the service retains its default-off server gate
`TENANT_PROFILE_TEXT_POSTS_ENABLED`. The own-posts panel only offers publishing
if the separate default-off browser flag `TEAMHUB_PROFILE_TEXT_POST_PUBLICATION_ENABLED`
is enabled; publishing requires an explicit row-level confirmation explaining
the audience. Already-public posts can be made private in the base panel even
with that browser flag off. A different member's profile preview offers a
read-only, paginated text-post panel requiring the independent browser flag
`TEAMHUB_PUBLIC_PROFILE_TEXT_POSTS_ENABLED` and the server flag
`TENANT_PUBLIC_PROFILE_TEXT_POSTS_ENABLED` in addition to the base server gate.
It uses the viewer's signed-in RLS context, queries one profile and public
posts only, and returns the same empty result for hidden, inactive, blocked,
or missing profiles. Media and custom audiences are not included.
The disabled-by-default `profile-text-posts` Edge Function can list the
signed-in person's own posts under RLS and call the service-only
`20261211_create_private_profile_text_post.sql.draft` function to create a
private text post. The database rechecks active account state in the write
transaction. After reviewing the foundation, the service-only
`20261211_set_profile_text_post_visibility.sql.draft` can support an explicit
owner-only visibility change. Public publishing also requires the separate
default-off `TENANT_PROFILE_TEXT_POST_PUBLICATION_ENABLED` flag and a currently
public, discoverable profile at the time of the change. Switching back to
private remains allowed when the publication flag is off or the profile
is no longer public. These operations never accept a caller-supplied actor.

The service-only `20261211_profile_text_post_reactions.sql.draft` is additive
after the post and privacy drafts. With the base/public-reading gates and
`TENANT_PROFILE_TEXT_POST_REACTIONS_ENABLED` (also off by default), the Edge
service can return four aggregate counts and the signed-in viewer’s own
selection, or set/remove that selection on an eligible public post. It
returns no reactor identities. The real profile preview only exposes controls
if `TEAMHUB_PROFILE_TEXT_POST_REACTIONS_ENABLED` is enabled separately in
the browser. It loads a post's counts on explicit expansion, never on the
initial list request, and makes replacement or removal explicit.

The unapplied `20261211_edit_profile_text_post.sql.draft` and the independent
`TENANT_PROFILE_TEXT_POST_EDITING_ENABLED` service gate support an owner-only
edit state and text save. An edit checks the prior body revision and audience
and never changes that audience. Editing already-public text also requires
publication to be enabled and the author's public, discoverable profile to
remain eligible. Ordinary post reads do not depend on this draft. My Posts
has an inline editor under the separate default-off browser flag
`TEAMHUB_PROFILE_TEXT_POST_EDITING_ENABLED`. It retrieves the current
revision only on edit click, retains input on failed save, and requires
explicit review/reload before a retry. Close and sign-out clear the editor.

For soft removal, use the refreshed drafts as one dependency set in isolated
Staging: foundation (adds the removal marker and restrictive SELECT guard),
create-private/visibility/reactions/edit, then
`20261211_remove_profile_text_post.sql.draft`. If a test environment used an
older draft, refresh the foundation and the visibility, reaction and edit
functions before applying removal. Verify both direct reads and service
paths exclude removed posts before enabling
`TENANT_PROFILE_TEXT_POST_REMOVAL_ENABLED`. Removal needs explicit owner
revision and audience confirmation; it retains the row and is not permanent
data erasure. My Posts shows a two-step removal confirmation only when the
independent browser flag `TEAMHUB_PROFILE_TEXT_POST_REMOVAL_ENABLED` is
enabled. It shows the latest exact post and its audience before confirmation;
stale or unconfirmed removal is never retried automatically.

The `20261211_profile_text_post_comments.sql.draft` keeps comment rows in
a private schema. The default-off Edge service requires
`TENANT_PROFILE_TEXT_POST_COMMENTS_ENABLED` and public post reading. It
exposes only bounded pages or an explicit text submission, uses the
authenticated actor, checks the parent visibility and bilateral blocks,
and returns only text, time, row identifiers and the eligible public
username. Comment authors must keep an active, public discoverable profile
for their comment to appear. The profile preview exposes a lazy per-post
comments panel only when `TEAMHUB_PROFILE_TEXT_POST_COMMENTS_ENABLED` is
explicitly enabled. It shows the audience before a user submits, renders
literal text, and requires refresh after an uncertain save. There is no
direct database grant to the browser. Test effective privacy, rate limiting, and
moderation separately before release.

After refreshing the comment foundation with its removed-row filter,
`20261211_remove_own_profile_text_post_comment.sql.draft` adds service-only
own comment history and soft removal. Both routes require a verified active
actor and `TENANT_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED` but do not
depend on continuing eligibility of the public thread. Own history does not
return any parent post content or other accounts' comments. The exact
comment and post pair is required for removal. Post ownership alone does
not grant moderation. The signed-in **My Comments** panel uses the independent
`TEAMHUB_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED` browser flag. It is not
tied to public post preview; it displays only the user's own comment text
with a separate removal confirmation and clears on close or account change.

Before activation, verify actual signed-in profile visibility, feature gate
behavior, write validation and moderation in isolated Staging. Do not import
employee notes, customer records, or other internal operational data as
social posts.


### Private employee ratings

`20261211_company_private_employee_ratings.sql.draft` keeps ratings in a
private schema, tied to the same-company memberships of reviewer and
employee. The default-off `company-employee-ratings` Edge Function
(`TENANT_PRIVATE_EMPLOYEE_RATINGS_ENABLED`) allows only an authorized
owner/admin/manager to rate an active member of their selected company.
The selected company and authenticated actor are independently checked.
The employee can read their own received ratings; reviewer access is limited
to their own written ratings while authorized in that company. This first
draft uses a 1–5 score and optional 1,000-character feedback, and an exact
request ID prevents duplicate writes. There is no public-profile or
publication path. The employee Account tab has a lazy read-only received
ratings panel under the independent browser flag
`TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_ENABLED`. It clears on tab, company, or
account changes and sends no browser-selected employee identity. Before
activation, validate membership
retention, role scope, real Auth/RLS and staging use with synthetic accounts. In the
isolated ratings function, explicitly configure the staging app origin via
`TEAMHUB_STAGING_PREVIEW_ORIGIN`; wildcard origins are not allowed.

The separate `TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_AUTHORING_ENABLED` browser
flag adds an explicit private rating form to employee management. The form
is restricted to owner/admin for now because it reuses their trusted roster.
Although the server can authorize the manager role, the browser does not
substitute the global directory or a legacy roster for that role. The
review step shows exact employee, company, score and feedback, and an
explicit uncertain-save retry reuses the same request ID.


The optional public badge remains draft-only:
`20261211_employee_rating_public_badge_policy.sql.draft` separates company
permission (default denied) from the employee's explicit choice of one of
their own received ratings. The score is the only possible read result.
It carries no company, note, reviewer, or internal rating ID. Reads
recheck active records, public profile eligibility and either direction of
blocking. Revocation, company permission changes, or loss of company
membership/profile eligibility do not silently re-publish on restoration.
Review the trigger effects and privacy policy in isolated Staging before
adding any service route or UI. Never enable publishing by default.

### Optional public employee rating badge (default off)

The rating Edge service requires `TENANT_PRIVATE_EMPLOYEE_RATINGS_ENABLED`
for every operation. In isolated staging only, also use
`TENANT_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED` to allow an owner/admin to
permit badges for their company and an employee to explicitly select one of
their own ratings. `TENANT_EMPLOYEE_RATING_BADGE_READ_ENABLED` separately
controls lookup by exact public profile. Neither flag updates the interface,
grants company permission, or publishes any rating by itself. With the base
service active, employees can withdraw consent and authorized owners/admins
can turn permission off even while both badge flags are paused.

Use synthetic accounts to verify: no badge before both consents; a signed-in
viewer sees only the number, with no private feedback or linked identifiers;
a blocked viewer sees the same empty result as for an unavailable badge; and
withdrawal, company permission cycling, or a privacy change does not restore
an earlier consent. Do not deploy these flags or apply the draft on production
as part of this check.

The employee's private ratings panel requires the existing
`TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_ENABLED` client flag. Its per-rating share
button requires the additional default-off
`TEAMHUB_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED` client flag. In the
isolated browser fixture, test with and without the latter: canceling the
confirmation must send nothing, confirming sends only the selected company
and rating, and account-wide withdrawal remains available in either case.
The confirmation is not proof of current public visibility; the public
profile display is a separate surface.

Company owners/admins can inspect the current permission in Employees only
with the separately default-off `TEAMHUB_COMPANY_RATING_BADGE_SETTINGS_ENABLED`
client flag. Allowing requires the publication flags on client and service.
Turning it off remains available if publication is paused, as long as the
settings panel and base ratings service are available. Verify an owner/admin
in two synthetic companies reads each policy independently and managers or
members cannot see or change it. Turning on company permission is never
employee consent.

The public profile browser display has its own default-off
`TEAMHUB_PUBLIC_PROFILE_RATING_BADGE_ENABLED` flag. It requests one exact
profile only when explicitly opened by a signed-in viewer; it does not
request or show scores in search results. Confirm a score-only badge for an
eligible profile and no badge for unavailable, private, blocked or revoked
profiles. Close or switch the profile, or sign out, while a lookup is
pending, and confirm no late badge appears. Test before enabling any flag.

### Profile post image foundation (no upload or public URL yet)

Only in an isolated staging project, provision a private
`teamhub-profile-post-images` bucket through the Storage API or dashboard
with JPEG, PNG and WebP enabled and a 5 MiB per-object limit. Do not expose
the bucket publicly or issue signed URLs; the SQL draft checks configuration
and blocks direct browser access, even alongside older broad policies. It
does not apply changes itself. Four ordered image slots per existing private
post are available to the future trusted service. Custom and company-only
audiences are not implemented by this draft.

Before enabling an upload service, validate dimensions and decode/re-encode
allowed image bytes without original metadata, write a new UUID path without
upsert, and remove orphaned objects through the Storage API after failed
finalization. Recheck current audience for each authenticated binary download;
do not send storage paths or signable URLs to clients. In addition to SQL
fixtures, verify actual staging uploads, downloads, cleanup, and access
revocation. This draft does not add an image-only composer or enable any live
feature.

The read-only `profile-post-images` Edge function remains off unless
`TENANT_PROFILE_POST_IMAGE_READ_ENABLED` is explicitly configured in
isolated staging. Verify authenticated list and download against the
previous Storage/SQL setup; verify direct object access stays denied.
Only the selected post/image may be resolved. Changing visibility,
blocking the viewer or removing the post before delivery must deny it.
The Edge function streams with an exact byte cap, checks the type
signature, rechecks access before returning bytes and does not cache
or return storage links. Upload validation and object cleanup must be
verified separately before release.

The upload normalizer is initially PNG-only, separate from any network
or Storage operation. It accepts non-interlaced, 8-bit grayscale and
truecolor PNGs (with optional transparency), at most 5 MiB, 2,048 pixels
per side and 2 million pixels total. It rejects animation and unsupported
encodings, checks the bounded compressed scanlines before decoding, and
re-encodes from pixels, stripping original metadata and invisible RGB.
JPEG/WebP normalization and the authenticated upload path are not yet
enabled.

The follow-on unapplied upload reservation draft revokes the older direct
attach RPC. The trusted uploader must reserve the exact private post,
slot, normalized byte length and SHA-256 first. Allocate no more than
four slots per post and eight new reservations per minute per author.
Use the reserved server image ID and write without overwrite. Always
verify the actual stored bytes through a bounded read and re-hash them
before finalization, including an already-existing object on an exact retry.
No attachment is visible until finalization succeeds; exact retries reuse
the same object. Never delete an object on an ambiguous or concurrent
failure. Reclamation needs a separate protected workflow; it is not part
of this draft.

For attendance cutover, the browser smoke also checks the employee's real
check-in button after signing into a synthetic account with two companies.
It confirms scoped preflight reads and requests, rejects success from the
wrong workspace, clears a past success after switching, and drops a delayed
result while keeping the new company's buttons usable. The fixture never
writes to hosted Supabase. Still verify real Auth, location/shift policies,
company switches and session invalidation in isolated staging.

On the employee Today tab, upcoming leave in enabled company context reads
only the signed-in employee's records in the selected company from the
current Cairo day onward. The card shows dates and types, not free-text
reasons, and clears on workspace change, tab exit, manager preview or sign-out.
The loopback fixture verifies two companies and a delayed old response.
This is a display of approved leave only, not an employee leave request
or a manager approval write path; verify real authenticated RLS in staging.

### Employee leave request queue (draft only)

The private queue is independent of any optional legacy `leave_requests`
table and does not move, replace, or read old request history. Only a
trusted future Edge endpoint can submit for the verified active member's
exact company. The effective `leave_requests_enabled` setting defaults
closed for new requests. Each pending request is one
Cairo date (today through 365 days ahead) for annual or weekly leave;
public holidays remain an administrative operation. Retries must carry the
same request key and exact date/type/note. Only a receipt and minimal own
history are returned. Pending requests neither create approved days off nor
consume balances. A later review workflow must enforce the company's
approval roles, remaining allowances, and date conflicts in a transaction.

The draft `company-employee-leave-requests` Edge endpoint accepts only
the signed-in employee's submit and own list actions. The independent
`TENANT_EMPLOYEE_LEAVE_REQUESTS_ENABLED` server flag is off by default.
For isolated tests, exercise two companies with different employee
settings, a disabled account, an exact duplicate, and a conflict.
No approval action, note in the history response, or UI is exposed
by this service.

The Today tab's separate leave request panel stays off unless
`TEAMHUB_EMPLOYEE_LEAVE_REQUESTS_ENABLED` is enabled in the browser and
the existing company context is active. It reviews the exact workspace,
date, type and note before submission. A user-confirmed retry after a
missing receipt reuses the identical request key. The loopback browser
fixture tests disabled and enabled modes, an ambiguous first receipt,
a single pending entry, and clearing the old workspace on switch/sign-out.
The approved leave calendar is unchanged by a pending submission.

The follow-on review draft adds the same-company owner/admin pending queue
and an exact-request rejection with reviewer and timestamp retained inside
the private queue. It does not expose notes in the queue or modify
approved leave. Approval is not a change of request status alone: before
exposing it, reconcile the existing administrative day-off writer with one
transaction that enforces approved-day uniqueness, the current employee
allowance and consecutive-days rule in the same company. Do not enable
overlapping writers that can bypass or race the allowance check.

The separate approval transaction draft is not callable by the Edge service.
It locks the exact company membership, validates current per-employee
monthly weekly-day-off, annual and consecutive-day limits, and atomically
records the approved day and request receipt. A failed receipt write rolls
back the calendar row. Before that approval is granted or enabled, route
the existing tenant manual add/cancel operations through the same locked
boundary and verify they cannot bypass balances or leave stale receipts.
Do not use the tenant draft against production or enable one writer alone.

The follow-on manual calendar draft routes tenant manual additions and
cancellations through the same staff lock and policy checks as request
approval. Batch additions are all-or-nothing; cancellation of a linked
day also withdraws the request and retains the original reviewer alongside
the cancellation audit. The draft denies direct browser calendar writes
while retaining read policies. Verify both RPCs with the matching new
tenant function in isolated staging before enabling any write flag.
Request approval remains ungranted until its separately gated review service.

The separate `company-leave-request-review` function is default off
(`TENANT_LEAVE_REQUEST_REVIEW_ENABLED`). Approval also needs the separate
`TENANT_LEAVE_REQUEST_APPROVAL_ENABLED` flag, the follow-on staged grant
draft, and the matching unified manual calendar writers deployed to that
isolated project. Exercise two synthetic companies, the exact reviewed
employee/date/type, an allowance conflict, and same-request retries.
The endpoint itself does not expose private notes or add a manager UI.

The admin leave review panel is default off with the client
`TEAMHUB_COMPANY_LEAVE_REVIEW_ENABLED` flag. The Approve action additionally
requires `TEAMHUB_COMPANY_LEAVE_APPROVAL_ENABLED`; this does not bypass the
two server-side flags. The panel merges only the current company roster
with its pending list, displays the exact employee, date and type at
confirmation, and clears results on workspace or account change. The
synthetic Chromium component smoke verifies these controls and a delayed
decision. Hosted staging is still required for end-to-end approval.

In enabled company mode, employee/admin dashboard entry waits for the
server-resolved workspace before loading the legacy profile or opening a
dashboard. If the account belongs to multiple companies, selection appears
at sign-in, not inside the employee dashboard. An authoritative suspension
or loss of global company access closes the protected session and clears the
matching local sign-in; it does not change the user's server account or any
other session. The loopback full-app smoke covers denied credentials,
suspended login, reactivation, no protected panels before selection, and
revocation after successful sign-in. This does not prove deployment-wide
revocation latency (a server recheck is required) or real Auth/RLS behavior.

In tenant mode the shell uses the verified workspace role, not the
global legacy profile role. An owner of the original system who is only
a member of another company sees the member shell. The scoped baseline
keeps only reviewed shell routes (owner/admin Home and Leave; member
Today, Reports, Customers and Account surfaces) and does not boot legacy
unscoped settings, chat or deductions.
Manager/team-leader shell routes are not yet enabled. A workspace role
change closes the previous UI; a same-role switch updates the scoped
employee code. This is a fail-closed development step, not final feature
cutover or proof of hosted authorization.

### Employee login and staff Edge browser origins

On an **isolated hosted staging project only**, the staff and leave entrypoints
accept the one configured Pages staging origin when the explicitly expected
`TEAMHUB_STAGING_SUPABASE_ORIGIN` exactly matches that deployment's
`SUPABASE_URL`. Set `TEAMHUB_STAGING_PREVIEW_ORIGIN` to the exact Pages origin
used by the builder; do not include a path, trailing slash, or wildcard.
A missing/mismatched backend or the production backend never enables the
additional origin. Existing production site origins are unchanged, and adding
CORS configuration does not enable any employee feature gates.

Before a rollout, verify an OPTIONS response for the exact preview origin,
absence of an allow-origin header for an unrelated origin, and a synthetic
login followed by company selection on isolated staging. The local tests are
not evidence that hosted secrets, Auth, or data policies are configured.

### Invitation link destination

The invitation service issues links for isolated hosted staging only when the
same exact Pages/Supabase origin pair is configured. Omit `TEAMHUB_APP_URL`
on staging or set it to the same preview origin. A missing pair or conflicting
app destination returns `INVITATION_APP_ORIGIN_UNAVAILABLE` before any writes;
it never falls back to the live employee site. Loopback tests must set an
explicit loopback app origin. Production still defaults to the primary live
app; an override must be one of the two existing live app origins. This changes
where a newly created link points, not the default-off invitation gate.

### Manager Sales & Targets (read-only)

`TEAMHUB_COMPANY_MANAGER_SALES_ENABLED` is off by default. Test only in the
isolated preview with a verified owner/admin and two synthetic companies.
Confirm that the month, employee sales history, and sale request status views
follow the selected company and clear during workspace checks, after leaving
the page, and when access is denied. The synthetic Chromium test covers these
transitions but does not verify real view permissions. Confirm the
backing views (monthly company/employee sales performance, sales history,
and the request queue as distinct read surfaces) against the isolated
database before enabling the route. Keep legacy edits, commissions and
sale-request decisions out of this route.

### Pending staff invitations

The manager Staff surface can list pending, unexpired, non-team employee
invitations when both the default-off browser
`TEAMHUB_COMPANY_PENDING_STAFF_INVITATIONS_ENABLED` and server
`TENANT_PENDING_STAFF_INVITATIONS_ENABLED` flags are explicitly enabled
in a disposable preview (in addition to the existing roster and invitation
service gates). The server validates the authenticated owner/admin and exact
company, returns recipient email and expiration only, and pages by expiry
and invitation ID. It never returns a token, hash or reusable link.
Verify a second synthetic workspace, denied membership, expiry and bounds
before enabling. Viewing this list does not resend or revoke invitations.

### Cancel a pending staff invitation

This is a separate opt-in from the list. Before enabling it in disposable
staging, review the `20261212_revoke_pending_staff_invitation.sql.draft`
and explicitly grant only the isolated Edge service access to that RPC;
the draft denies execution to all API roles by default. Enable
`TENANT_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED` and
`TEAMHUB_COMPANY_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED` only in the
isolated fixtures along with the list flags. Verify that an accepted,
expired, other-company or role/team invitation is unchanged; test an
accept/cancel race; verify that a missing receipt triggers one list refresh
and no repeated mutation. An opaque invitation row ID may appear only
when cancellation is enabled. A reusable invitation token never appears.


### Legacy identity compatibility baseline (2026-12-12)

Read-only production catalog and aggregate checks confirmed six existing profiles, six distinct normalized Auth emails, and zero missing Auth email mappings. All six existing profiles have employee codes. The legacy `profiles.employee_code` and `profiles.role` columns are NOT NULL. The `companies`, `company_memberships`, and `company_workspace_settings` tables were absent from the public catalog. These checks establish prerequisites only, not migration acceptance. Before enabling independent registration, test the actual legacy constraints and profile creation path on an isolated schema, preserve existing Auth UUIDs and usernames, and verify independent accounts have no company membership or operational access. Do not relax production constraints or enable registration until the full staging acceptance and restore gates pass. No production writes were performed.

### Closed company commission periods (draft)

The commission draft can freeze a completed month in the company's configured
time zone. Closing requires the company owner, an enabled sales and commission
module, and an explicit commission policy. A tenant/month has one saved report,
an actor and a timestamp. The internal snapshot isn't a ledger write and doesn't
change existing sales, payments or contracts. Later edits do not recalculate
the closed report, and backdated policy versions that affect it are refused.
Disabling commissions hides the amounts without deleting them. Do not
grant the closing function to API roles as part of normal staging rollout.
The native PostgreSQL fixture grants execute only inside its disposable
database and tests two simultaneous close requests. Reopening/adjustments,
review UI, retention and production activation require their own reviewed design.

### Company-configured achievement tiers (draft)

A company can keep sales only, use targets without commissions, or choose an
explicit flat or achievement-tier policy. Tiers use the highest configured
threshold reached against an enabled, positive employee target; they never
round achievement up for qualification. The winning rate applies to the total
scoped sales, independent of legacy sale-type labels. A missing target does
not pay a tier; a valid target below every threshold earns zero. Policies are
versioned by month, may not replace an existing version or reach a closed
period, and do not create a default policy for new companies. The draft
configuration function has no API execution grant; grant only inside a
disposable fixture until a separate hosted rollout is reviewed. Rates by
sale type or department and the configuration UI remain separate work.

### Neutral workspace creation baseline

The atomic company bootstrap starts an independent account as owner of
the new company only, without changing its global profile or an existing
company's records. It sets no location, logos or deductions and enables no
operations modules. UTC and placeholder hours meet the current schema and
don't represent approved attendance settings. Before onboarding activation,
ensure attendance stays off until the owner explicitly chooses and tests its
settings, and profile/role data come only from the verified new membership.
Company creation remains off pending a combined isolated test. Run
`scripts/check-company-neutral-bootstrap-local.mjs` with the isolated SQL
suite to check these boundaries against synthetic accounts.

### Closed commission corrections (draft only)

The recorded sale has no tenant-defined type ID in the current commission contract;
do not assign different rates by matching human-readable legacy labels. For new
flat or tiered plans only, an authorized owner can later record a signed correction
with an explicit reason and a unique request ID. This is an append-only audited
entry: the original closed snapshot stays intact and the monthly report reflects
the net correction. Retrying the exact request produces the same receipt; changed
details or a correction making the total negative are rejected. No API role has
execution or direct ledger access in the draft. No legacy-company policy, payment,
or automatic recalculation changes.

### Employee monthly sales opt-in

Apply the staged `20261212_company_enabled_modules.sql.draft` before
`20261211_company_employee_monthly_sales.sql.draft`; the latter checks its
dependency explicitly. The member-only employee read first verifies actor
and company scope, then requires Sales enabled for that company. Targets and
achievement stay hidden when company Targets is off, even if a previous
individual target row exists. Commissions are independent and never returned
by this read. Existing sales type labels and legacy routes do not change.
The draft still grants no API role access to this read path; test and approve
the isolated activation and legacy company flags before any cutover.

### Employee leave submissions

Apply the company enabled modules draft before the employee leave requests draft.
On the staged service route, new requests require the company's Leaves flag and
the employee's existing permission. Attendance is independent. The company flag
row stays locked through the insert. An exact authorized retry returns the
already recorded receipt after Leaves is turned off; history is still readable,
and denied members cannot read either. The server distinguishes a disabled
company module from a generic permission error. Existing service grants and
legacy routes are unchanged; keep the Edge rollout flag off pending acceptance.
