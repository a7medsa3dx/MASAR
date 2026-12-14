# TEAMHUB PRO — Legacy Frontend Tenant Cutover

Status: inventory and query-policy groundwork only. The production frontend is **not** tenant-enabled by this document.

## Safety gate

- Do not add `company_id` filters to the live legacy frontend until the tenant schema, active-company resolver, RLS policies, and Edge Function contracts have been verified together.
- Do not enable the company-session bridge in `index.html` while any tenant-owned resource is still queried without a validated company context.
- `applyFrontendResourcePolicy()` is a fail-closed query-construction helper. It is not authorization. RLS and trusted server-side checks must independently enforce tenant membership.
- Global identity (`profiles`) must not be treated as globally readable employee data. Access must be explicitly approved per call and backed by membership-aware policies.
- `company_settings` remains a legacy singleton and must be migrated to company-owned workspace settings before multi-company cutover.
- Storage buckets require dedicated path and policy design; they are not supported by the generic table query policy.

## Verified legacy callsite inventory

The current branch inventory records **260 table calls across 53 distinct resources, 9 RPC calls, and 14 Edge Function invocations** in `index.html` (guarded by `tests/frontend-resource-inventory.test.mjs` and `tests/frontend-tenant-cutover-gate.test.mjs`). Earlier snapshots recorded 268 table calls; that historical count is superseded. Counts are code inventory only; they do not indicate tenant readiness.

### People, attendance, and leave

| Resource | Observed callsites | Required migration treatment |
|---|---:|---|
| `attendance` | 7 | Tenant scope every query and mutation; retain employee/date filters; validate attendance Edge Function company membership server-side |
| `employee_days_off` | 8 | Tenant scope list, insert, delete, and employee self-service reads; preserve employee ownership checks |
| `employee_work_schedules` | observed in attendance flows | Tenant-owned schedule rows; verify manager vs employee read permissions |
| `profiles` | 20 | Global identity only; employee directory and manager lists must be joined/filtered through active company memberships and role policy |

### Reports, sales, and customer records

| Resource | Observed callsites | Required migration treatment |
|---|---:|---|
| `daily_reports` | 8 | Tenant scope all list/detail/insert/update paths; enforce report ownership and manager scope server-side |
| `sales_transactions` | 7 | Tenant scope all reads/writes; verify employee ownership and manager permission |
| `employee_customers` | 16 | Tenant scope every query, mutation, merge, and deduplication workflow; customer identity conflict resolution must never cross tenant boundaries |
| `monthly_company_sales_performance`, `monthly_employee_sales_performance`, targets | multiple | Company aggregates must be tenant-keyed; employee aggregates must be constrained by membership |
| `campaign_summary`, `ad_campaigns` | multiple | Campaign records and report linkage must remain inside the active company |

### Communications and alerts

| Resource | Observed callsites | Required migration treatment |
|---|---:|---|
| `manager_alerts` | 5 | Tenant scope list, unread count, read-all, and per-alert updates; verify recipient/manager authorization |
| `employee_chat_messages`, reactions, preferences | inventory mapped | Tenant scope and validate both sender and recipient membership before read/write |
| `employee_daily_notes`, audience, replies, reactions | inventory mapped | Tenant scope; preserve public/private audience rules without exposing another tenant's people |

## Query-scope policy implemented

`platform/company-query-scope.mjs` now exposes `applyFrontendResourcePolicy(query, resource, companyId, options)`:

1. Resources classified as `tenant_owned` require a non-empty company ID and receive an exact `company_id` equality filter.
2. `profiles`, `app_settings`, and `application_types` require an exact per-call global allowlist entry.
3. `company_settings`, storage buckets, and unknown resources are rejected by the generic policy.
4. The helper is intentionally not wired into `index.html` yet.

Automated tests cover tenant scoping, missing company context, explicit global allowlisting, and rejection of legacy singleton/storage/unknown resources.

## Cutover order

1. Verify the tenant schema and RLS contracts in an isolated test environment without changing production.
2. Complete the active-company session contract and prove it is stable through login, refresh, token renewal, and multi-membership selection.
3. Migrate identity/directory queries using membership joins and explicit profile visibility rules.
4. Migrate attendance and leave reads/writes together with server-side Edge Function authorization.
5. Migrate daily reports, sales, targets, campaigns, and employee customers.
6. Migrate alerts, chat, notes, and push subscriptions, including recipient membership validation.
7. Migrate storage paths/policies and replace the legacy company settings singleton.
8. Run cross-tenant negative tests for every resource and mutation, then enable the bridge behind a controlled rollout flag.

## Not done / blocked intentionally

- No live Supabase schema or data was changed.
- No production Edge Function was deployed.
- No query in `index.html` was rewritten to assume `company_id` exists.
- No tenant bridge was activated.
- No PR merge or production deployment was performed.

## Attendance and leave cutover audit (7 December 2026)

A focused static audit of `index.html` found these direct legacy callsites:

| Resource | Call sites | Current state |
|---|---:|---|
| `attendance` | 7 | Direct reads are not filtered by `company_id` |
| `employee_days_off` | 8 | Direct reads, inserts, and deletes are not tenant-scoped |
| `employee_leave_settings` | 4 | Reads and upserts use employee ID only |
| `employee_deductions` | 1 | Direct history read is not tenant-scoped |
| `employee_work_schedules` | 1 | Direct schedule read uses employee ID only |
| `attendance_deduction_settings` | 1 | Legacy singleton read |
| `daily_report_deduction_settings` | 1 | Legacy singleton read |

The operational migration draft already adds `company_id` and restrictive membership guards for `attendance`, `employee_days_off`, `employee_leave_settings`, `employee_deductions`, and `employee_work_schedules`. The two deduction-settings tables are deliberately not in the operational table loop: their values are copied into `company_workspace_settings` from the old singleton rows.

**Cutover blocker:** the legacy frontend still reads those singleton settings directly and its attendance/leave calls have no active-company filter. Therefore, applying only the database drafts would not complete the frontend migration. The attendance Edge Function has a separate tenant-aware implementation and tests, but the remaining direct leave and settings operations must be moved to company-scoped server paths or updated only after the verified schema and session context exist.

A new offline test, `tests/frontend-attendance-leave-cutover.test.mjs`, locks these callsite counts and verifies the relevant migration/RLS draft coverage. It intentionally prevents this area from being marked cutover-complete while the old frontend calls remain unscoped.

## Sales, reporting, and customer cutover audit (7 December 2026)

A focused static audit records these legacy frontend callsites:

| Resource | Call sites | Migration state |
|---|---:|---|
| `daily_reports` | 8 | Tenant-owned table with draft backfill/RLS; legacy frontend still lacks company filters |
| `sales_transactions` | 7 | Tenant-owned table with draft backfill/RLS; legacy frontend still lacks company filters |
| `employee_customers` | 16 | Tenant-owned table with draft backfill/RLS; legacy frontend still lacks company filters |
| `ad_campaigns` | 8 | Tenant-owned table with draft backfill/RLS; legacy frontend still lacks company filters |
| `employee_sale_requests` | 9 | Tenant-owned table with draft backfill/RLS; all UI paths still require server-side membership checks |
| `customer_assignments` | 7 | Tenant-owned table with draft backfill/RLS |
| `customer_identity_conflicts` | 1 | Tenant-owned table with draft backfill/RLS |
| `customer_sale_executions` | 1 | Tenant-owned table with draft backfill/RLS |

The aggregate views `monthly_company_sales_performance`, `monthly_employee_sales_performance`, and `campaign_summary` are defined as `security_invoker = true` and preserve company-keyed joins. They are views over tenant-owned data, so their safety still depends on the underlying RLS policies and trusted helper-function authorization.

**Cutover blocker:** the direct legacy frontend calls remain unscoped. The existence of company-keyed views and draft RLS does not make those browser callsites tenant-safe by itself. The new offline test `tests/frontend-sales-report-cutover.test.mjs` locks callsite counts, verifies the base-table migration/guard coverage, and checks invoker-security/company-key behavior in the view drafts.

## Communications and notifications cutover audit (7 December 2026)

The communications inventory now locks the current legacy frontend callsite counts:

| Resource | Call sites | Migration state |
|---|---:|---|
| `manager_alerts` | 6 | Tenant-owned; frontend calls remain unscoped |
| `employee_chat_preferences` | 4 | Tenant-owned; preferences must be company-specific |
| `employee_chat_messages` | 7 | Tenant-owned; sender and recipient must be active members of the same company |
| `employee_chat_reactions` | 4 | Tenant-owned; reaction access follows the parent message company |
| `employee_daily_notes` | 7 | Tenant-owned; note visibility and audience remain within the company |
| `employee_note_audience` | 2 | Tenant-owned; explicit audience must be company-scoped |
| `employee_note_reactions` | 10 | Tenant-owned; reaction access follows the parent note company |
| `employee_note_replies` | 3 | Tenant-owned; reply access follows the parent note company |
| `employee_push_subscriptions` | 3 | Tenant-owned; subscriptions are separated by company and user |
| `employee_smart_messages` | 4 | Tenant-owned; delivery and acknowledgement remain within the company |
| `employee_smart_message_deliveries` | 8 | Tenant-owned; recipient membership is validated in the originating company |

The operational company-ID backfill draft and restrictive RLS draft cover these resources. The new offline test `tests/frontend-communications-cutover.test.mjs` locks the callsite counts, verifies migration coverage, and confirms that the legacy frontend is still not marked tenant-ready.

**Push isolation correction:** both `send-chat-push` and `push-dispatch` now filter notification preferences and push subscriptions by both `company_id` and `user_id`. Stale-subscription cleanup is also constrained to the same company. This prevents a person who belongs to multiple companies from having subscriptions or notification preferences from one company reused by another company's message or task.

**Cutover blocker:** the current `index.html` still has no `company_id` context and its direct communications/alerts/notes queries remain legacy callsites. The Edge Function correction does not make those browser operations tenant-safe. The company-session bridge remains disabled until the frontend reads and writes are migrated with verified company context and server-side authorization.


### Communications parent/child integrity check (7 December 2026)

A follow-up review confirmed that the communications resources are also present in the composite-FK draft inventory: chat messages and reactions, notes and their audience/reactions/replies, smart messages and deliveries, chat preferences, push subscriptions, and manager alerts. The migration draft derives same-company composite foreign keys from the live catalog snapshot and links employee/profile references through `company_memberships(company_id, user_id)`. This complements the restrictive membership RLS guards: a child row in one company cannot point to a parent or employee identity in another company, even when the same person has multiple memberships.

The migration remains draft-only. The expanded `tenant-operational-migration-inventory` test now locks this communications table coverage and the two company-aware FK construction paths. The legacy `index.html` queries are still not tenant-scoped and remain blocked from cutover.


## Global profile identity frontend cutover audit (7 December 2026)

The legacy `index.html` currently contains 29 direct `profiles` query callsites and one direct profile update callsite. These are not safe to globally enable under the new identity model: profile rows represent global identity, while employee details and staff visibility must be derived from the selected active company membership. The existing profile RLS draft intentionally revokes direct browser-side profile writes; the remaining legacy employee-management update must be rewired to the existing tenant-authorized `admin-update-company-member` Edge Function before that draft can be applied.

The new `tests/frontend-profile-identity-cutover.test.mjs` locks the current 29-read/1-write inventory, verifies that the legacy frontend has not gained a fake `company_id` scope, and prevents the global discovery and privacy-settings endpoints from being treated as integrated until the UI is deliberately migrated. Global discovery and profile privacy remain server-backed drafts/modules, not active features in the existing app.

**Cutover blocker:** do not apply the profile RLS draft or enable global discovery from the legacy frontend until all 29 profile reads have been classified as self-identity, selected-company member projection, or trusted global discovery, and the single employee-management profile update has been rewired to the existing `admin-update-company-member` Edge Function with an explicit active company context. That function already verifies the actor's owner/admin role and updates the selected company's membership projection rather than global identity fields; the legacy UI call is not wired to it yet.


### Company directory pagination and scale correction (7 December 2026)

The authenticated `company-employee-directory` endpoint previously fetched at most 500 active, consented memberships. That was an unintended fixed ceiling inconsistent with the no-employee-cap requirement. It now reads deterministic pages of 500 using `company_id`, active membership status, and explicit directory consent filters, continuing until the final short page. Active global profile lookups are then split into batches of at most 500 IDs, avoiding a single oversized PostgREST `IN` query. Any membership or profile batch error fails the request closed. No database schema or production data was changed.

The new `tests/validate-company-employee-directory.test.mjs` verifies pagination, tenant scoping, consent, active identity filtering, and removal of the fixed 500-row limit.


### Company roles and account password policy (7 December 2026)

The shared server-side tenant role contract and the additive membership-schema draft now recognize `team_leader` as a distinct membership role. Recognition is not a grant of company-wide authority: `requireTenantRole` remains explicit-allowlist only, and a team leader does not inherit owner/admin/manager privileges. Team-scoped management actions remain disabled until a trusted team assignment model and same-team authorization checks are implemented. Existing employee password creation and reset paths now call the same server-side validator requiring at least eight characters, one uppercase English letter, and one digit.

The role resolver test confirms that an active team leader can resolve as that role but cannot pass owner/admin/manager authorization checks or the employee password-reset guard. The workspace migration remains a draft; no live membership constraint was altered.


### Company teams and least-privilege team authorization (7 December 2026)

A new unapplied schema draft, `supabase/drafts/20261207_company_teams_foundation.sql.draft`, defines company-owned teams and explicit team assignments. Composite foreign keys bind every team and assignment to the same company and to an existing company membership. Assignments must match the membership role (`team_leader` or `member`), each team can have at most one active team leader, and duplicate assignments are rejected. Both tables enable RLS and intentionally define no policies yet.

The shared server authorization module now includes `canManageCompanyMember` and `canManageTeamMember`. Owner/admin can manage lower-privilege company roles; manager can manage team leaders and members; team leaders can manage only ordinary active members sharing a team ID supplied by trusted database lookups. Self-management, cross-company targets, peer leaders, and elevated targets are denied. These are authorization contracts only: no team-management Edge Function or frontend flow is activated until team assignment reads, write endpoints, and RLS policies are implemented and tested.

The draft depends on the workspace membership draft and adds a composite unique key to support its role-aware foreign key. Neither draft has been applied to Supabase.

### Least-privilege team visibility correction (7 December 2026)

A security review found that the initial team read policy exposed every active team and assignment to every active company member. The team RLS draft now uses security-definer, row-security-off visibility predicates with an empty search path:

- Owner, admin, and manager roles can read active teams and active assignments across their own company only.
- Team leaders and ordinary members can read a team and its active roster only when they have an active assignment to that same team.
- A member can read their own active assignment even if they are not authorized to browse another team's roster.
- Cross-company visibility remains blocked by the active-company membership predicate.
- Browser-side writes remain revoked; team mutations stay behind the feature-gated server endpoint.

The offline RLS contract test now checks these role/team visibility boundaries and helper grants. This remains a draft contract, not a substitute for cross-tenant integration tests on an isolated staging database. No live schema was changed.

## Company creation and owner lifecycle safety

- `company-create` remains feature-gated by `TENANT_COMPANY_CREATION_ENABLED`; it does not activate workspace creation until the schema and frontend cutover are approved.
- Company creation now delegates all three writes (company row, initial active owner membership, and company workspace settings) to one transactional RPC draft, avoiding partial workspaces and best-effort cleanup.
- The RPC is a `SECURITY DEFINER` function with an empty search path, fully qualified table references, and execute permission revoked from `PUBLIC`, `anon`, and `authenticated`; only `service_role` may call it. The Edge Function first validates the bearer token with Supabase Auth and checks the global account is active.
- A separate trigger draft serializes owner changes on the company row and prevents deleting, suspending, demoting, or transferring the final active owner.
- Both SQL files are DRAFT ONLY. Neither was applied to Supabase, and no Edge Function was deployed.
- Static contract tests are included in CI. Actual transactional, trigger-concurrency, RLS, and rollback behavior still requires an approved staging database before production use.

## Company invitations and role assignment safety

- The shared tenant authorization module now exposes `canInviteCompanyMember` with a strict role matrix: owner may invite admin/manager/team_leader/member; admin may invite manager/team_leader/member; manager may invite team_leader/member; team_leader may invite member only into a team ID loaded from trusted active assignments.
- `owner` and platform-level `super_admin` are never valid invitation roles. The tenant actor resolver continues to reject unsupported roles, including `super_admin`.
- Added a draft `company_invitations` table with company-scoped pending-email uniqueness, hashed-token storage, expiry, accepted/revoked/expired lifecycle states, optional same-company team assignment, and no browser grants or policies.
- Static CI contracts cover the role matrix and invitation schema. This is not yet a functioning invitation workflow: no invite email, token verification/acceptance endpoint, or UI has been connected.
- SQL remains DRAFT ONLY and has not been applied to Supabase. The next implementation phase must add authenticated server-side create/revoke/accept endpoints and test token replay, expiry, email ownership, account linking, and atomic membership activation in staging.

## Invitation lifecycle implementation (feature-gated)

- Added `company-invitations` Edge Function with create, revoke, and accept actions. It authenticates every request with Supabase Auth and resolves company actors server-side.
- Invitation creation generates a cryptographically random 256-bit token, stores only its SHA-256 hash, and returns a one-time HTTPS invite URL to the authorized inviter for sharing. No email provider or paid service was added; automated email delivery remains a separate integration.
- Acceptance requires a signed-in account with a confirmed email matching the invitation, and delegates token lookup, expiry/replay checks, company/account status checks, membership creation, optional team assignment, and invitation consumption to one transactional service-role RPC draft.
- Revocation is scoped to the actor's selected company and pending invitations. Team leaders can only create/revoke member invitations for their own trusted active teams.
- `TENANT_INVITATIONS_ENABLED` defaults to disabled. The endpoint cannot function until the invitation schema and acceptance RPC drafts are reviewed and applied to an approved staging database.
- Static lifecycle tests and Deno type-check are wired into CI. Actual database locking, atomic rollback, and token replay behavior still require staging integration tests.
- Both SQL drafts remain DRAFT ONLY. No live Supabase changes, Edge Function deployment, or production activation occurred.

## Global account suspension consistency

- Tenant authorization now requires both legacy `profiles.active = true` and the platform-wide `profiles.account_status = 'active'`.
- This prevents a stale active company membership from authorizing an account that the existing employee-management path has suspended using the legacy `active` flag.
- The authenticated company-context endpoint applies the same check before listing memberships, and the shared resolver repeats it before establishing the selected company actor.
- Regression coverage verifies that `active = false` denies access even when `account_status = 'active'` and the company membership itself is still active.
- This is a defensive compatibility check during migration; after all legacy account-status writes are migrated, the global account status should have one authoritative source.

### Active company switching safety

- Company selection immediately enters a loading state and clears the previously active company before the new context request is resolved.
- A failed selection leaves no active company context; the previous company's role/settings must not remain usable.
- Concurrent selection requests are revision-guarded: only the latest selection may publish an active company. Late responses from earlier selections are ignored.
- These contracts are covered by `tests/company-session-controller.test.mjs`. The frontend bridge remains gated until the tenant schema, RLS and all legacy data callsites are ready for the reviewed cutover.

### Company-session error handling and auth startup races

- The company-session controller clears the previously active company immediately when a new company context request starts. A failed or stale selection cannot leave the prior tenant active.
- The latest company-selection request wins; late responses from earlier selections are ignored.
- During runtime startup, an Auth state event takes precedence over a stale getSession() result. This includes sign-in/account-switch and sign-out races.
- Ambiguous duplicate active memberships return COMPANY_MEMBERSHIP_CONFLICT and are normalized to a stable client error code. The picker provides localized Arabic/English guidance rather than guessing a role or company.
- Suspended accounts and companies whose workspace settings are not ready receive distinct localized guidance. These are presentation states only; server authorization remains authoritative.
- Tests cover controller switching, stale request ordering, Auth startup races, membership-conflict normalization, and localized error states. These checks do not replace live staging integration tests.

### Company member administration feature gate

- The company member update Edge Function now returns 403 with MEMBER_MANAGEMENT_NOT_ENABLED unless TENANT_MEMBER_MANAGEMENT_ENABLED is explicitly set to true.
- This prevents accidental activation of service-role membership writes before the company membership schema, RLS, frontend context, and staging checks are approved.
- The static contract test verifies the gate. It does not enable the function or change any live environment setting.

### Global profile privacy write guard

- The profile privacy endpoint now requires both `profiles.active = true` and `profiles.account_status = 'active'` for self-service privacy updates.
- This aligns privacy writes with the global account suspension contract used by company-context and avatar updates. A disabled account cannot continue changing discovery or connection visibility preferences through the service-role endpoint.
- The endpoint remains a global-identity operation; it does not accept or write a company ID. Tenant-specific permissions remain enforced by company-scoped endpoints.
- The contract test asserts both active-state predicates. No live database or deployed function was changed.

### Company workspace settings write gate

- The owner/admin settings Edge Function now rejects writes unless TENANT_COMPANY_SETTINGS_ENABLED is explicitly true.
- The gate runs before request parsing and before creating Auth or service-role clients. This keeps the new company_workspace_settings write path dormant until the approved tenant schema and frontend cutover are ready.
- A static test checks the gate order, owner/admin role restriction, and company_id scoping; CI runs this test.
- The feature flag is not enabled in any live environment by this change.

### Global avatar write contract

- Avatar changes remain a global self-profile operation and are restricted to the authenticated user's own profile row.
- The endpoint requires both global account flags to be active and validates that the HTTPS image URL belongs to the current Supabase project's public company-media path for that same user.
- A dedicated static contract test is included in the quality workflow. This does not alter Storage policies or enable a new live write path.

### Global social actions honor both account suspension flags

- Global user discovery now requires the viewer and every returned candidate to have both `active = true` and `account_status = 'active'`, for username and display-name searches alike.
- Connection requests validate both flags for the requester and recipient. Accepting a pending connection rechecks both parties so an account suspended after the request cannot complete the transition.
- Blocking/unblocking requires an active actor; inactive or suspended targets are treated as unavailable.
- Static endpoint tests cover these checks. These remain global identity/relationship operations and do not grant access to company-owned operational records.

### Employee creation and password-reset activation gate

- Both employee creation and company-scoped employee password reset now require TENANT_MEMBER_ADMIN_ENABLED to be explicitly true.
- The gate executes before request parsing, Auth client creation, or service-role client creation. It keeps privileged member lifecycle operations disabled until tenant schema, RLS, and frontend cutover are ready together.
- A shared static test checks both endpoints and runs in the quality workflow. No production environment flag was changed.

### Company directory global suspension filter

- Company directory profile pages now require both `profiles.active = true` and `profiles.account_status = 'active'`, in addition to the selected company's active membership and explicit directory consent.
- Disabled global identities are excluded even if a stale active membership or consent row remains.
- Both directory contract tests assert the dual account-state filter and safe profile projection. This is code-only and does not change live data.


### Directory projection defense-in-depth

- The pure company-directory projection independently requires both `profiles.active = true` and `profiles.account_status = 'active'`; it does not rely solely on the Edge Function query filters.
- Regression coverage includes a stale-active `account_status` paired with `active = false`, which must never appear in the directory.
- This is a code/test-only guard. It does not modify live Supabase data or enable the directory endpoint in the legacy frontend.


### Employee directory consent write gate

- The `employee-directory-consent` Edge Function now returns `DIRECTORY_CONSENT_NOT_ENABLED` unless `TENANT_DIRECTORY_CONSENT_ENABLED=true`.
- The gate executes before Supabase clients are created, so the endpoint cannot perform membership writes before the tenant schema/RLS and staging cutover are approved.
- Static regression coverage is included in `tests/validate-employee-directory-consent.test.mjs` and the quality workflow.
- This is code-only; no live database setting or migration was changed.


### Global social mutation default-off gates

- The `connection-request`, `user-block`, and `profile-privacy-settings` Edge Functions now require `TENANT_CONNECTION_REQUESTS_ENABLED`, `TENANT_USER_BLOCKS_ENABLED`, and `TENANT_PROFILE_PRIVACY_ENABLED` respectively to be explicitly set to `true`.
- Each gate runs immediately after the POST-method check and before parsing the request or creating Supabase Auth/service-role clients. All three operations therefore remain dormant by default until the tenant schema, privacy/RLS rules, and frontend cutover have been approved together.
- Existing static endpoint tests now assert the default-off gate, stable error code, and gate ordering; those tests were already part of the quality workflow. Deno type-check coverage for all three endpoints is also present.
- No production environment flags were enabled, no live Supabase schema or data was changed, and no Edge Function was deployed.


### Global discovery, company directory, and avatar cutover gates

- `global-user-discovery` requires `TENANT_GLOBAL_DISCOVERY_ENABLED=true`; `company-employee-directory` requires `TENANT_COMPANY_DIRECTORY_ENABLED=true`; and `employee-avatar-update` requires `TENANT_PROFILE_AVATAR_ENABLED=true`. All remain disabled by default until their supporting tenant/privacy schema and frontend integration are approved.
- The gates run immediately after the POST method check and before Supabase clients are created.
- Global discovery now applies both `active=true` and `account_status=active` to both username and full-name candidate queries. This closes a gap where full-name matching did not filter the legacy active flag; it also removes a duplicated active filter from username matching.
- Existing endpoint tests now cover these gates and the active-status requirement on both search paths. The quality workflow already runs the affected endpoint validation tests and Deno type checks.
- No production flags were enabled, no live Supabase schema/data was modified, and no Edge Function was deployed.


### Company settings permission consistency

- The pure company-context permission policy now allows both `owner` and `admin` to manage company workspace settings, matching the authenticated `admin-update-company-settings` Edge Function role check.
- Managers and members remain denied. A regression test covers owner/admin/manager/member outcomes.
- This aligns the client-side policy contract with the server authorization contract; the server remains the actual security boundary.


### Global username update cutover gate

- The updated `employee-account-update` endpoint now requires `TENANT_USERNAME_UPDATE_ENABLED=true` before parsing input or creating Supabase clients. It remains disabled by default until global identity uniqueness and tenant membership cutover are ready.
- Username collision lookup remains global against `profiles.username`, not company-scoped, preserving the platform-wide username uniqueness requirement.
- A dedicated static test covers the default-off gate, its ordering, and the global collision lookup. The quality workflow runs that test and type-checks the endpoint.
- This intentionally prevents the tenant-aware replacement from being deployed as an active write path before the approved identity/schema cutover. No production flag or live data/schema was changed.


### Fail-closed dashboard entry contract

- Added `platform/company-dashboard-gate.mjs` as a pure adapter between the authenticated company-session snapshot and the legacy dashboard entry decision.
- The dashboard can be opened only when the server-resolved active context is ready and its actor user ID matches the authenticated session user ID, its company ID matches the returned company, and a role is present. Loading, multi-company selection, suspended/error states, unknown states, and identity/company mismatches all deny dashboard access.
- Added regression tests for login, loading, selection, error, unknown, mismatched user/company, and missing role states; GitHub quality workflow runs them.
- This is deliberately not wired into `index.html` yet. The legacy frontend cutover gate remains in place until the operational company_id/RLS migrations are approved and verified in staging. No live database changes or deployments were made.


- Follow-up regression fix: a missing/null company context is now classified as unavailable and blocked immediately, rather than being mistaken for a loading state. Only explicit `idle` or `loading` states return `wait`. A dedicated test covers the null-context case.


### Company picker presentation hardening

- The company picker view model now displays localized role labels for owner, admin, manager, team leader, and member while preserving the original server role value separately.
- Duplicate company IDs and unsupported membership roles fail closed: no company choices are rendered from an ambiguous or unknown authorization summary.
- Invalid/incomplete company summaries are never treated as an authorization source. The server-side company-context endpoint remains authoritative for every selection.
- Regression tests cover Arabic/English role labels, duplicate IDs, unknown roles, and ensuring extra server fields are not exposed in the picker projection.
- This remains presentation-only preparation; the legacy frontend is not wired to the picker, and no Supabase schema, live data, flags, or deployments were changed.


### Server-response role allowlist

- The client normalization boundary now accepts only the supported company roles: owner, admin, manager, team_leader, and member.
- A platform-level super_admin role or any unknown role cannot be normalized as a company membership, including in active-company responses and multi-company selection lists.
- Regression tests cover both selected-company and active-context payloads. Server-side authorization remains authoritative; this client check is an additional fail-closed consistency guard.


### Auth runtime stop and tenant snapshot cleanup

- Stopping the authenticated company-session runtime now clears the in-memory company context and available-company list before disposing the controller.
- The reset invalidates pending company-context responses, preventing a late response from restoring a previous tenant snapshot after the runtime has stopped.
- A regression test verifies that stop leaves the runtime in the stopped auth state with no active company and an empty company list.
- This is a client-side lifecycle hardening change only; it does not activate the legacy frontend bridge, modify live Supabase schema/data, enable feature flags, or deploy Edge Functions.


### Authenticated identity binding for company-context responses

- The browser runtime captures the authenticated user ID at the start of each company-context request.
- A successful response is rejected unless its server-resolved actor user ID matches that captured identity.
- This complements controller revision invalidation during account switches: stale responses cannot publish, and a mismatched successful response cannot establish a session for another identity.
- Regression coverage verifies that a mismatched actor response leaves the company session blocked with no active tenant.
- This remains an isolated runtime contract; the legacy index.html is not wired to the bridge and no live database or deployment changes were made.

## Legacy shell bootstrap checkpoint (10 December 2026)

The legacy `index.html` now lazily imports `platform/company-context-provider.mjs` after the existing application markup and exposes the disabled facade as `window.teamHubCompanyContextProvider`. It requests the initial snapshot and emits `teamhub:company-context-change` so later UI work can subscribe without replacing the legacy shell.

This is deliberately an integration seam, not tenant activation:

- The provider is constructed with the literal `enabled: false`; no Auth listener, company-context Edge Function request, company selector, or tenant data query is activated.
- Existing `window.db` and legacy `APP.profile` behavior remain untouched.
- A failed lazy import or snapshot initialization is logged and does not block the existing app.
- `tests/frontend-tenant-cutover-gate.test.mjs` verifies the lazy import, hard-disabled configuration, initial snapshot call, and event contract.
- The latest verified GitHub Actions push and pull-request runs for the integration checkpoint completed successfully. This validates repository checks only; it is not a browser end-to-end test or a live RLS proof.

The next safe integration step is to add a real company-context consumer to one isolated UI surface only after the staging schema and authenticated resolver are available. Do not use this facade to scope legacy table calls while `company_id` is absent from the live schema.


### Company member admin browser client contract (10 December 2026)

- Added `platform/company-member-admin-client.mjs` as the only planned browser client for the existing `admin-update-company-member` endpoint.
- It derives `company_id` exclusively from the authenticated provider's `gate.companyId`; it does not accept a caller-supplied company ID, and requires an allowed dashboard gate plus owner/admin role.
- Invalid context, unsupported roles, malformed member data, endpoint errors, and disabled server feature gates fail closed. There is no fallback to a direct `profiles` update.
- Added tests for successful payload projection, disabled/missing context, role denial, invalid inputs, and server-side feature-gate rejection; the quality workflow runs this test.
- **Not wired into the legacy employee edit form yet.** The form's employee list still reads global `profiles` fields and its refresh path expects the old profile projection. Switching only the write would make the screen inconsistent (membership status/name would be updated while the old profile list remains unchanged). The read projection and write endpoint must be migrated together before this client is connected to the UI.
- No Supabase schema/data, production function deployment, feature flag, or production frontend behavior was changed.


### Separate owner/admin employee roster read path (10 December 2026)

- Added `platform/company-member-admin-roster.mjs` and `supabase/functions/company-member-admin-directory/index.ts` for the private company administration roster.
- This path is intentionally separate from the public/colleague directory: it includes active and company-suspended ordinary members, does not require employee directory consent, and still excludes globally disabled accounts.
- The endpoint requires an authenticated actor resolved by `resolveTenantActor`, an active company, and owner/admin role. It derives the company from the verified membership, paginates membership/profile reads, and is gated by `TENANT_MEMBER_MANAGEMENT_ENABLED`.
- Added `platform/company-member-admin-directory-client.mjs` to call the endpoint using only the provider's trusted dashboard gate, plus unit/contract tests for the projection, authorization, disabled flag, and response company binding.
- The endpoint and browser client are **not yet wired into the legacy employee screen**. The legacy screen still depends on its old `profiles` roster and downstream employee shape; UI integration remains blocked until every roster consumer is adapted together.
- No live Supabase schema/data, feature flag, Edge Function deployment, or production UI was changed. The new path remains disabled by default.


### Gated operational employee roster and edit integration (10 December 2026)

- Added `platform/company-member-admin-roster-adapter.mjs` to map the tenant administration roster into the existing operational employee shape (`id`, `full_name`, `employee_code`, `job_title`, `avatar_url`, `active`).
- Updated the legacy `loadEmployees()` path in `index.html`: when the company context provider is explicitly enabled, it loads the roster through `company-member-admin-directory` and adapts it for existing reports/task/employee selectors. When the provider is disabled, the original profile query remains unchanged.
- Updated the operational employee edit save path: enabled company context routes writes through `updateCompanyMemberProfile()` and the tenant-scoped `admin-update-company-member` endpoint; disabled context retains the old profile write. If the tenant route is enabled but unavailable or unauthorized, the operation fails closed and does not fall back to a global profile write.
- Added adapter and frontend cutover regression tests to the quality workflow.
- This does **not** complete every legacy employee administration surface. The separate `loadEmployeeList()` account-management screen still reads `profiles` and invokes the legacy password-reset / leave-settings paths; those require their own tenant-aware contracts before cutover. Do not enable the company context or member-management flag until those remaining paths and the live schema/RLS prerequisites are reviewed.
- The provider remains hard-disabled in the legacy shell; no production UI behavior changes. No Supabase schema/data, Edge Function deployment, or feature flag was changed.


- Bootstrap race hardening: `index.html` now exposes `window.teamHubCompanyContextProviderReady`; the operational roster loader and edit-save path await it before deciding which data/write path is allowed. Bootstrap remains explicitly disabled. If an enabled tenant bootstrap fails, the awaited failure prevents falling back to the legacy global profile path; when the current disabled bootstrap fails, the legacy app can still use its original path.


- Password-reset context hardening: when the company context is enabled, the legacy employee account screen now awaits the bootstrap, verifies the trusted owner/admin dashboard gate, and sends that selected `company_id` to `admin-reset-employee-password`. This is required for administrators who belong to multiple companies; the server still resolves and authorizes the membership independently. Disabled context retains the legacy request body.

### Profile privacy in the account's social panel

The actual legacy app bridge has a separate opt-in for the signed-in user's
privacy form. It needs the global social client gate, the profile privacy
client gate (`TEAMHUB_PROFILE_PRIVACY_ENABLED`), and the existing server
gate `TENANT_PROFILE_PRIVACY_ENABLED`. None is enabled here.

Opening the panel sends only `{action: "read"}` to the existing endpoint.
The server identifies the current active account from its authenticated token.
Save is explicit and limited to discoverability, headline, profile visibility,
and who can send connection requests. A failed read never loads editable
defaults; sign-out and identity switches clear the panel. No other account
data, company membership, or social posts are changed.

Before activation, exercise current settings, failed reads, save, sign-out/
account switches, search and profile visibility with synthetic signed-in
accounts on isolated Staging. This panel is not a posts, reactions, or
private-first ratings implementation.
