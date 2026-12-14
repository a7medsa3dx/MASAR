# TEAMHUB PRO — Security remediation register

**Scope:** read-only production inspection, remediation planning only. This document does not authorize or perform live changes.

## Confirmed production shape (2026-12-05 inspection)

- `public.profiles` is currently both the account/profile record and employee record. It has a globally unique `employee_code`, a global `username`, a legacy role check limited to `owner | employee`, and an `active` flag.
- `public.company_settings` is a singleton row (`id = true`), not a tenant-owned settings table.
- Existing business tables reference `profiles.id` directly through foreign keys. Tenant conversion therefore cannot be achieved safely by adding a company selector to the frontend alone.
- Security advisor currently reports:
  - 10 `SECURITY DEFINER` function signatures executable by `anon`.
  - 22 `SECURITY DEFINER` function signatures executable by `authenticated`.
  - leaked-password protection disabled.
  - `pg_net` extension installed in `public`.
- The findings are warnings, not proof that each function is exploitable. Function bodies, grants, callers, and intended public access must be inspected before any remediation.

## Priority order

### P0 — Authentication and authorization inventory

For each flagged function, record: full body, owner, volatility, search_path, grants to PUBLIC/anon/authenticated, auth.uid() validation, tenant ownership predicate, frontend and Edge Function callers, and whether anonymous invocation is intentional.

Do not blanket-revoke execute or convert every function to SECURITY INVOKER. Existing attendance, employee, reporting, and owner workflows may depend on these RPCs. Remediate one function at a time after call-site review and staging tests.

### P0 — Account and tenant identity separation

Target model:
- Global identity: one person, one canonical globally unique username, global account status.
- Company: independent workspace and settings.
- Membership: user_id + company_id unique pair; role and membership status scoped to that company.
- Employee code: unique within a company, not globally.
- A global suspension blocks all company contexts; a suspended membership blocks only that company.

Migration must preserve current profile IDs and every existing FK relationship. Backfill the current company and memberships before any frontend switches to tenant-aware reads. Do not remove the current global employee_code constraint until all existing records have been mapped and the replacement uniqueness rule is proven.

### P0 — Tenant isolation and data access

Every tenant-owned table needs an explicit company ownership path and matching RLS predicate. Review direct table access, views, RPCs, Edge Functions, Storage objects, and Realtime filters as one security boundary. A client-provided company_id or role is never authoritative.

### P1 — Auth hardening

Review password policy and enable leaked-password protection through the Auth configuration after checking impact on existing users and password-reset flows. This is an Auth setting change and must be separately reviewed before production application.

### P1 — Extension and schema hygiene

Review whether `pg_net` can be moved from `public` without breaking existing triggers/functions. Do not move it based only on the advisor warning.

## Required release gates

1. Complete function body + caller inventory.
2. Build migration against a production schema snapshot in isolated staging.
3. Seed synthetic company A/B records and verify zero cross-company reads/writes.
4. Test current company login, employee login, attendance, reports, sales, chat, notes, storage and push workflows.
5. Verify RLS, grants, views (`security_invoker` where applicable), and Storage/Realtime tenant boundaries.
6. Run Supabase security/performance advisors and application regression tests.
7. Produce a rollback plan and obtain explicit approval for the exact live migration and Auth changes.

## Current status

This is an inspection register. No production schema, data, grants, functions, Auth settings, Storage policies, or Realtime configuration were changed.


## Development-branch contract coverage (2026-12-05)

Added pure domain tests for tenant row ownership, parent/child tenant matching, active membership, cross-tenant password-reset denial, and conversation attachment membership. Conversation read eligibility also requires an active global account. These checks document expected server-side behavior; they do not replace RLS, Storage policies, or trusted Edge Function authorization.

The current employee account Edge Functions were source-reviewed. They still implement the legacy single-company profile model. In particular, the password-reset handler authorizes an active owner globally and selects an employee by profile ID; when tenant memberships are introduced, this must be replaced with an actor/target same-company membership check derived from trusted database records. Do not activate the new multi-company UI before that change and its integration tests exist.

No live database, Auth, Storage, Realtime, or Edge Function deployment changes were made.


## Second read-only function/grant review (2026-12-05)

Catalog review of all 44 public SECURITY DEFINER functions found:

- All 44 have an explicit `search_path` setting in `proconfig` (no missing search_path setting in this inventory).
- 10 are executable by `anon`; 22 are executable by `authenticated`.
- Four of the anon-executable signatures also inherit EXECUTE from `PUBLIC`: `can_employee_submit_daily_report(uuid,date)`, `employee_owns_customer(uuid)`, `employee_sales_contribution(date)`, and `is_active_employee()`. The remaining six show an explicit anon grant in their ACL.
- Source review of the ten anon-executable functions shows authentication/role checks at the start of their bodies (for example `auth.uid()`, `is_active_employee()`, or `is_owner()`). This reduces the apparent unauthenticated attack surface but is not a substitute for an invocation test under the anon role and review of every nested helper.

**Remediation direction:** build a signature-by-signature grant matrix. For functions confirmed to be authenticated-only, remove both inherited PUBLIC execute and explicit anon execute as applicable, then explicitly preserve required authenticated/service-role execution. Do not apply a blanket revoke: attendance RPCs, employee report checks, owner policy voting, profile updates, triggers, and RLS helper calls have different callers. Before drafting executable grant SQL, complete frontend/RPC/trigger/policy caller mapping and staging regression tests.

The function inventory and grant review were read-only. No function, grant, RLS policy, or Auth setting was changed.


## Frontend and Edge Function integration review (2026-12-05)

A source scan of `index.html` on `main` confirms the live UI invokes 10 RPCs and 6 Edge Functions. The exact list and tenant obligations are recorded in `TEAMHUB_PRO_TENANT_OWNERSHIP_MAP.md`.

### Account Edge Function findings

- `employee-login` resolves the global username to a profile, signs in with the profile's legacy employee-code-derived Auth email, verifies that the Auth UUID matches the profile UUID, and rejects profiles unless `active === true`. It is a legacy single-company login flow; it does not resolve a selected company membership.
- `admin-create-employee` verifies the bearer token with Auth and requires an active legacy owner. It creates an Auth user and profile, with a globally unique employee code. Multi-tenant creation must atomically create the company membership and enforce owner/admin role scope.
- `admin-reset-employee-password` verifies the actor token and requires an active legacy owner, but selects the target only by profile ID and legacy role. It has no same-company membership predicate. This must be fixed before any tenant-aware admin role can use it.
- `employee-account-update` verifies the bearer token, scopes the update to the caller's own profile, normalizes the username, and handles unique-index conflicts. Preserve this self-only rule after identity/membership separation.

All four functions are typed in CI and static source contracts are tested. Those tests do not exercise real Auth sessions or prove database authorization under two tenants.

### Live account-state precheck

A read-only grouped query of `public.profiles` returned one owner with `active=true` and five employees with `active=false`. Since `employee-login` explicitly rejects a profile unless `active === true`, the five employee records are currently in a state that the login function treats as suspended. The additive workspace draft preserves this state as five suspended memberships; it must not auto-activate them. Reconcile the intended employee account states before staging backfill.

### Additional boundary findings

- The current `company_settings` SELECT policy allows every authenticated user to read the singleton settings row. This is valid only under the current one-company model; a future multi-company settings table must use membership-scoped reads.
- Six views were inspected and all currently set `security_invoker=true`; each view still needs tenant-safe joins and RLS tests.
- `employee-chat-files` is private, but its current Storage read policy is based on owner or uploader-folder ownership. That does not authorize legitimate recipients by conversation membership. Do not open recipient downloads until a server/database participant check is implemented.
- Realtime currently publishes six operational tables; each subscription needs active-membership and company-scope validation.

No live employee status, Auth user, Edge Function, RPC grant, Storage policy, view, or Realtime publication was changed.


## Tenant authorization scaffold checkpoint

The development branch now contains `supabase/functions/_shared/tenant-auth.ts`, which resolves an authenticated user's global account state, active company memberships, explicit workspace selection for multi-membership users, company lifecycle status, database-loaded role, and same-company target eligibility. Deno tests cover these conditions, including suspended workspace denial and cross-company password-reset denial. The shared module passes Deno type-checking in CI.

This module is not yet wired into the existing account Edge Functions, and no staging integration has been run. It is a tested server-side contract, not active production authorization. The separate `20261205_workspace_membership_rls.sql.draft` remains a review artifact and has not been applied.


## Tenant-aware account operations on development branch

The development branch now includes a new `company-context` Edge Function that authenticates the bearer token, checks the global account status, loads active company memberships and company lifecycle state, and requires an explicit company selection when the user has multiple active memberships. It returns only the caller's available workspace summaries and the selected membership context.

The development-branch `admin-reset-employee-password` implementation now authorizes the actor through `resolveTenantActor`, requires an owner/admin role in the selected company, loads the target membership under that same company, and only resets active `member` accounts. A user with exactly one active membership can continue without sending `company_id`; a user with multiple memberships receives `COMPANY_SELECTION_REQUIRED`. The endpoint does not accept client-supplied roles.

These changes pass static source checks and Deno type-checking in the latest completed validation run before the latest documentation-only commits. They are not deployed, and the current production schema lacks the membership tables they query. The existing UI still calls the reset endpoint without a company context, which is backward-compatible only for a single active membership.


## Stable Auth email decoupling on development branch

Read-only precheck found all six current profiles have a matching `auth.users` row and a non-empty Auth email, with no duplicate Auth emails. A review-only migration draft adds `profiles.auth_email`, backfills it from `auth.users.email`, and creates a case-insensitive unique index. It deliberately does not remove or relax the global employee-code constraint.

The development-branch `employee-login` now uses the stable `auth_email` field rather than deriving Auth email from employee_code. `admin-create-employee` now generates a random synthetic Auth email and stores it separately from employee_code. Both changes require the draft migration and regression testing before they can be deployed. The existing employee-code field remains global and unique until all 60 frontend references have been moved to membership data.


## Tenant-scoped employee creation on development branch

The branch version of `admin-create-employee` now verifies the bearer token, resolves the actor's active company membership from database state, requires owner/admin role in that company, and creates both the global identity profile and a same-company active member record. It never accepts the role from the request body. It uses a random stable Auth email, not an email derived from employee code, and performs compensating cleanup if profile/membership insertion fails.

The global employee-code unique constraint on `profiles` is still retained as a compatibility guard, so employee codes cannot yet repeat across companies. Do not claim the desired company-scoped uniqueness is fully enabled until the 60 frontend employee-code call sites are migrated and a later schema cutover removes the legacy global constraint. This endpoint is branch-only and depends on the un-applied migration drafts.


## Profile RLS and self-service account update (2026-12-06)

The branch `employee-account-update` endpoint now authorizes the caller through a bearer token verified by Supabase Auth and the trusted tenant membership resolver, then updates only `profiles.username` for `authData.user.id`. It does not accept a target profile ID or role from the request. The endpoint requires explicit company selection for multi-company users.

The branch `employee-login` additionally requires global `account_status = 'active'` while retaining the legacy `active = true` gate during the transition. This is fail-closed and prevents a globally suspended account from signing in even if a membership row remains active.

A review-only profile RLS draft removes the legacy global-owner SELECT/ALL policies and permits self-read plus active same-company owner/admin reads. It intentionally adds no client write policies. This draft cannot be applied until all 31 direct profile call sites and the profile/avatar editing flows are migrated to authenticated, narrowly scoped Edge Functions. No live policies or user records were changed.


## Avatar and company-specific employee edits (2026-12-06)

- Added a self-scoped `employee-avatar-update` Edge Function. It validates the bearer token through Auth, checks both global `account_status` and legacy `active`, restricts the URL to the caller's own `company-media/profiles/<uid>/avatar.*` path, and updates only the caller's avatar URL.
- Updated development-branch owner and employee avatar save/reset UI to call the Edge Function rather than directly update `profiles` or call the legacy public RPC.
- Read-only production ACL inspection confirmed `public.set_my_avatar_url(text)` is SECURITY DEFINER and EXECUTE is currently granted to `anon` and `authenticated`. A revocation SQL draft is prepared but must not be applied until the replacement UI/function is deployed and smoke-tested.
- Added `display_name` and `job_title` to the company membership foundation draft. Added `admin-update-company-member`, which updates only those company-specific fields and the target membership's active/suspended state after same-company owner/admin authorization. It does not modify global profile identity or global account status.

Remaining frontend cutover: the owner employee-edit form still writes `profiles.full_name/job_title/active` directly and its list reads still use global profile fields. It must be moved to the membership endpoint and membership reads before profile write policies can be tightened. No live schema, policy, function, grant, or data change was made.


## SECURITY DEFINER tenant bypass audit (2026-12-06)

The live function catalog contains SECURITY DEFINER RPCs that bypass ordinary RLS. Key tenantization blockers are: global phone-based customer matching in `add_customer_to_master` and `approve_employee_sale_request`; global owner checks in customer assignment, deductions, commissions, and policy voting; global company-sales denominators and employee lists; attendance RPCs that still use singleton `company_settings`; and `list_colleagues()` returning all active employees. A complete inventory and per-function cutover plan is in `docs/TEAMHUB_PRO_RPC_TENANT_CUTOVER.md`.

A draft revokes PUBLIC/anon EXECUTE from all 10 anon-executable SECURITY DEFINER signatures while retaining authenticated EXECUTE. It has not been applied. Service-role Edge Functions and trigger functions remain separate tenant authorization gates. No production function body, grant, trigger, or cron job was changed.


## Tenant workspace settings mutation endpoint (2026-12-06)

The development branch now has `admin-update-company-settings`. It verifies the Auth bearer token, resolves the active company membership from database state, requires owner/admin in that company, applies a strict field allowlist and validation for timezone, coordinates, radius, work hours, logos, and deduction settings, and updates only the matching `company_workspace_settings.company_id` row. It checks the effective deduction state against existing values so toggling daily-report deductions on cannot leave a zero amount. The endpoint never writes the legacy singleton settings table and is not deployed.


## 2026-12-06 privileged RPC review

Read-only production catalog review found 44 SECURITY DEFINER signatures, with 10 anon-executable and 22 authenticated-executable. The ten anon-executable function bodies were reviewed and contain auth UID, active-account, or owner guards; nevertheless, anon access is not needed for these app operations. The existing draft proposes revoking `PUBLIC` and `anon` while explicitly retaining `authenticated` execution. It is not applied.

The 22 authenticated functions are documented in `docs/SECURITY_DEFINER_RPC_REVIEW.md`. Critical tenantization points include global sales denominator in `employee_sales_contribution`, global colleague listing in `list_colleagues`, global voter selection in `start_work_policy_vote`, legacy role checks through `is_owner()`, and hard-coded platform-owner identity in `is_primary_owner()`. These require company membership context, not blanket grants or client role claims.

Added pure tenant-boundary RPC specifications and tests for customer assignment, sale approval, company sales aggregation, settings, policy voting and colleague discovery. These do not prove RLS or database authorization. No production changes were made.


## Cross-company parent/child integrity gap and remediation draft

The 52-table restrictive tenant RLS draft was not sufficient on its own for users who may hold memberships in multiple companies: a user could otherwise create a company-A child row that references a company-B parent row if the database only checks the child's `company_id`. Production FK inventory found 32 operational-to-operational links, 56 operational-to-profile links and 2 operational-to-Auth-user links. The new composite-FK draft adds company identity to all 90 tenant-sensitive relationships and retains the three global application-type references. It is guarded by an expected-count assertion and is not applied.


## Reporting views and frontend tenantization

All six public views were confirmed to have `security_invoker=true`, so their base-table RLS applies. However, several view definitions group or match records without `company_id` and do not expose a company filter. A development-only SQL draft updates all six views to include company identity, group sales by company, use company-scoped task settings, constrain customer identity comparisons to the same company, and revoke anonymous view access. The draft is not applied.

The frontend baseline is now measured: 270 direct `.from()` chains, 45 distinct base tables, 5 views, 3 Storage buckets, 60 employee-code references, no company-id references, 10 literal RPC names and 6 Edge Function integrations. A CI test locks these counts so the UI migration can be tracked without silently missing legacy call sites.


## Storage tenant-boundary review (2026-12-06)

Read-only inspection found three buckets:

- `company-media`: public read, 4 legacy brand objects and 10 profile-avatar objects. Public reads are intentional. Existing `brand/*` paths have no company identifier; the new draft keeps those legacy objects readable but makes them read-only. New company logos use `companies/<company_id>/brand/<asset>`; global avatars keep `profiles/<user_id>/avatar`.
- `employee-chat-files`: private, 19 current objects, all under personal `<user_id>/wallpapers/*` paths. No current chat attachment objects were found. Personal wallpapers remain user-owned; new chat attachments use `companies/<company_id>/threads/<employee_user_id>/<uuid>/<file>`.
- `employee-signatures`: private, currently zero objects. New paths use `companies/<company_id>/employees/<user_id>/<document>`.

The current Storage policies use a restrictive active-account guard, but it grants a legacy `is_owner()` bypass. Other permissive policies also rely on global owner identity or first-folder user IDs. The new un-applied Storage draft replaces the owner bypass with a global `profiles.account_status='active'` restrictive guard and checks company membership/owner-admin roles for company assets, chat attachments and signatures. It preserves public read only for company-media.

The frontend must switch brand uploads and chat attachment paths before the new policies can be enabled. Existing wallpaper objects and avatars do not require a path migration; old brand assets remain read-only public assets. No Storage policies or objects were changed.


## Recovered deployed Edge Function sources (2026-12-06)

The deployed source for `employee-attendance` (version 17), `send-chat-push` (version 3), and `push-dispatch` (version 2) was retrieved read-only from the live project and committed to this development branch so it can be reviewed and type-checked. No function was redeployed or changed in Supabase.

### Findings

- **`employee-attendance`:** `verify_jwt=false`, but the handler manually requires a Bearer token and validates it with `auth.getUser(token)`; it then binds the profile to the authenticated user ID and requires an active employee profile. This is a valid explicit authentication pattern. It remains single-company: company settings and attendance/policy/schedule queries are global or keyed only by employee ID, with no membership/company context. Multi-tenant cutover must resolve a trusted active membership before reading settings or writing attendance/deductions.
- **`send-chat-push`:** the live function inventory reports `verify_jwt=true`; in addition, the handler validates the bearer token with Auth, requires an active sender, and verifies that the persisted message's sender ID matches the caller. The routing remains legacy: employee messages select the first active global owner, owner messages target the employee ID, and preferences/subscriptions are user-global. Once company memberships exist, recipient resolution and message lookup must prove same-company membership and use a company-aware thread/recipient relation. A caller-supplied `test=true` sends only to the caller's own subscriptions.
- **`push-dispatch`:** `verify_jwt=false`; the handler requires a server-held secret from `get_teamhub_dispatch_secret` in `x-dispatch-secret`. It uses service-role access and currently dispatches chat/task reminders without tenant membership scope. Keep this as a server-to-server endpoint, do not expose the dispatch secret to the browser, and make message/task selection and recipient subscription lookup company-aware before tenant rollout. Its current plain string secret comparison is a hardening opportunity.

The three recovered functions are now included in branch CI source-contract tests and Deno type-check steps. These checks validate the current legacy authentication behavior and intentionally document the missing tenant scope; they do not prove production RLS or authorize deployment. Their deployed versions remain unchanged.

### Live-to-repository source parity

A byte-for-byte comparison against the live deployed source found:

| Function | Deployed version | `verify_jwt` | Exact source match in this branch |
|---|---:|---:|---|
| `employee-attendance` | 17 | false | No — recovered exactly, then tenantized on branch |
| `send-chat-push` | 3 | true | No — recovered exactly, then tenantized on branch |
| `push-dispatch` | 2 | false | No — recovered exactly, then tenantized on branch |
| `admin-reset-employee-password` | 4 | false | No — branch has tenant-aware membership checks |
| `employee-account-update` | 5 | false | No — branch has trusted tenant context and stable username handling |
| `admin-create-employee` | 4 | false | No — branch has company role checks, membership employee-code checks and stable Auth email creation |
| `employee-login` | 8 | false | No — branch uses the stable `profiles.auth_email` mapping and global account status |

The four original mismatches are intentional development changes, not source-recovery failures. Since this comparison checkpoint, the three initially exact recovered sources have also been deliberately changed on the branch to add tenant checks. Do not overwrite the branch versions with the legacy deployed source, and do not deploy the branch versions until the required schema migration, membership backfill, staging Auth tests and rollback plan are approved and complete. The three original deployed sources were committed exactly for traceability before their tenant-aware branch implementations replaced them. The live inventory contains exactly these seven active functions; the branch also has a few not-yet-deployed tenant-aware endpoints.


## Tenant-aware Edge Function branch cutover (2026-12-06)

The development branch now has tenant-aware implementations for the three recovered legacy handlers:

- `employee-attendance` resolves the authenticated user's active company membership before processing. Company settings, task settings, schedules, days off, attendance reads/updates/inserts and deductions are scoped by `actor.companyId`. The legacy Friday employee-code overrides are restricted to the original `el-lithy-group` workspace so the old EMP001–EMP005 rules cannot leak into a new company.
- `send-chat-push` derives the company from the persisted message row, verifies the sender and active membership, resolves recipients only through active memberships in that same company, and rejects globally suspended/inactive recipients. Personal push preferences and subscriptions remain keyed to the user.
- `push-dispatch` validates the dispatch secret using a constant-time comparison for equal-length values, scopes each chat/task push to the row's company, verifies active company membership and global account status, and binds reminder claims to company + employee + task ID.

Added CI tests for each of these contracts. These branch handlers depend on the additive workspace/membership and operational company_id drafts, so they are **not deployable against the current production schema yet**. The live deployed versions (attendance v17, chat push v3, dispatch v2) have not been changed. CI passing only validates source contracts and TypeScript; actual staging JWT/RLS/Storage/Realtime and business-rule integration tests are still required.
