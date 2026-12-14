# TEAMHUB PRO — Tenant ownership and integration map

**Status:** read-only inventory + design map. No live schema, RLS, Storage, Realtime, or frontend changes are performed by this document.

## Verified integration surface (2026-12-05)

A source scan of the production-branch `index.html` found:

- 45 distinct direct table references (unique `.from(...)` names after excluding views and Storage bucket names).
- 6 view references: `campaign_summary`, `master_app_summary`, `master_customer_employee_apps`, `monthly_company_sales_performance`, `monthly_employee_sales_performance`, `owner_customer_overview`.
- 2 Storage bucket references in the frontend: `company-media`, `employee-chat-files`. The `employee-signatures` bucket is also present in production but not among those direct `.from(...)` references.
- 10 RPC names called from the frontend: `add_customer_to_master`, `admin_add_employee_deduction`, `approve_employee_sale_request`, `employee_sales_contribution`, `list_colleagues`, `mark_employee_deduction_notification_seen`, `notify_missing_checkout`, `set_deduction_policy_settings`, `set_employee_task_setting`, `set_my_avatar_url`.
- 6 Edge Functions invoked directly: `admin-create-employee`, `admin-reset-employee-password`, `employee-account-update`, `employee-attendance`, `employee-login`, `send-chat-push`. Production also has a deployed `push-dispatch` function used by scheduled dispatch.

The database inventory contains 58 public base tables, 6 public views, 94 foreign-key constraints, 192 public RLS policies, and no existing tenant-key columns. This is why a company switcher alone cannot provide isolation.

## Proposed ownership model

- `profiles`: global identity only over time (auth UUID and globally unique username, global account state, personal profile/consent). Preserve all existing profile UUIDs and Auth foreign keys.
- `companies`: one row per workspace, with lifecycle and public company-page metadata.
- `company_memberships`: one row per user/company pair; company-scoped role, status, employee code, join/leave history. Employee code uniqueness is scoped to company. Global username uniqueness remains on `profiles`.
- Operational rows: explicit `company_id` or a composite tenant-safe parent FK, plus RLS using the actor's server-verified active membership. A caller-provided company ID is only a requested context, never proof of access.
- Cross-company connections and messaging: separate platform-level relationship/conversation tables, with explicit participant rows and reciprocal block checks. Do not reuse company chat tables as global DMs.
- Public discovery: a narrow allowlisted projection only. Do not expose employee code, customer data, sales, attendance, reports, internal notes, pay, or chat through public profile/company pages.

## Existing base tables — provisional ownership groups

The following is a first-pass classification based on table names, FK graph, and current frontend use. It is a review map, not permission to add tenant keys without examining every column, trigger, RPC, and parent relationship.

### Identity and workspace configuration
- `profiles` — global identity root; migrate role/employee code to membership gradually.
- `company_settings` — current singleton; preserve as legacy during compatibility window, then move settings into workspace-scoped settings.
- `app_settings`, `application_types` — candidate platform catalogs or tenant-overridable configuration; product decision required before classification.
- `attendance_deduction_settings`, `daily_report_deduction_settings` — likely workspace policy configuration; verify singleton/owner semantics and audit history.
- `employee_leave_settings` — employee-specific settings, tenant inherited through employee membership.

### Workforce and attendance
- `attendance`, `work_schedules`, `employee_work_schedules`, `employee_days_off`, `leave_requests`, `leaves`, `employee_deductions`, `employee_deduction_notifications`, `manager_alerts`.
- `employee_task_settings`, `employee_task_settings_audit`, `employee_employment_terms`, `employee_employment_acknowledgements`, `employee_employment_responses`.
- These rows are company-owned even where the direct FK is only `employee_id` or `created_by`; membership ownership must be checked for every actor and target.

### Sales, customers, and reports
- `ad_campaigns`, `daily_reports`, `daily_report_deferrals`, `daily_report_exemptions`, `daily_report_customer_apps`, `daily_report_customers`.
- `employee_customers`, `employee_customer_apps`, `master_customers`, `master_customer_apps`, `customer_assignments`, `customer_identity_conflicts`.
- `sales_transactions`, `monthly_company_targets`, `monthly_employee_targets`, `employee_sale_requests`, `customer_sale_executions`.
- Customer identity and deduplication need an explicit company boundary. Phone/WhatsApp matches must never merge customer records across companies by default.

### Communication and collaboration
- `employee_chat_messages`, `employee_chat_preferences`, `employee_chat_reactions`, `employee_push_subscriptions`.
- `employee_daily_notes`, `employee_note_audience`, `employee_note_reactions`, `employee_note_replies`.
- `employee_smart_messages`, `employee_smart_message_deliveries`.
- Company chat remains tenant-scoped. Cross-company DMs need new conversation + participant tables, attachment membership validation, block enforcement, and push-recipient derivation from participants.

### Custom records and policy governance
- `custom_sections`, `custom_fields`, `custom_records`.
- `work_policy_articles`, `work_policy_releases`, `work_policy_proposals`, `work_policy_vote_rounds`, `work_policy_round_members`, `work_policy_votes`, `work_policy_acknowledgements`.
- Custom sections/fields and policy publications are likely company-scoped; votes and acknowledgements inherit company ownership from their parent release/round. Composite FKs or trigger validation must prevent cross-company parent/child links.

## Views that must be revalidated after tenant conversion

All six inspected public views currently have `security_invoker=true`, which is a useful baseline. It does not itself create tenant filtering. Their source queries must be checked after company ownership is introduced:

- `campaign_summary` and `master_app_summary` — owner-filtered summaries.
- `master_customer_employee_apps` — joins customer/app/employee records; every join must stay inside one company.
- `monthly_company_sales_performance` and `monthly_employee_sales_performance` — aggregate sales and targets; current definitions aggregate across the whole existing company context and must become company-aware.
- `owner_customer_overview` — exposes employee/customer information to the owner; must be tenant-bound.

## RPC caller and tenant obligations

- `list_colleagues`: currently a company colleague lookup. Must become membership-scoped; never global across workspaces.
- `employee_sales_contribution`: company denominator and employee numerator must be scoped to the same resolved company.
- `add_customer_to_master`, `approve_employee_sale_request`, `admin_add_employee_deduction`, `set_deduction_policy_settings`, `set_employee_task_setting`: privileged target rows must be resolved through same-company membership, not a profile ID alone.
- `mark_employee_deduction_notification_seen`, `notify_missing_checkout`, `set_my_avatar_url`: retain self-only semantics and enforce active global account + active membership as appropriate.

## Storage and Realtime findings

Read-only production inspection found these buckets:
- `company-media`: public read; current upload/update/delete rules allow owner or the employee's own profile folder. Public content must remain limited to intentionally public company branding/profile media.
- `employee-chat-files`: private; current read/insert/delete policy is based on owner or the uploader's first path segment matching `auth.uid()`. This is not enough for shared chat attachments: recipients in the same conversation cannot be authorized solely from uploader ownership. Before enabling recipient downloads, replace this with a server/database check that the requester is an active conversation participant and tenant/relationship policy permits the conversation.
- `employee-signatures`: private; current upload/read is user-folder scoped with owner read. Keep private and do not use signed URL leakage as an access model.

Realtime publication currently includes `customer_sale_executions`, `employee_chat_messages`, `employee_daily_notes`, `employee_note_reactions`, `employee_note_replies`, and `employee_sale_requests`. Each subscription and row policy must be tested for company scope and active membership. Push dispatch must independently resolve recipients; client filters are not authorization.

## Required next implementation sequence

1. Finalize this ownership map by inspecting every table's complete FK graph, triggers, views, policies, RPC bodies, and frontend call sites.
2. Test the additive `companies` + `company_memberships` draft on a disposable schema clone. Reconcile the current legacy employee `active=false` statuses before accepting the backfill output.
3. Add trusted membership resolver and company-scoped admin Edge Function contracts; never trust client-supplied roles or membership IDs.
4. Add company ownership to operational tables in dependency batches, preserving legacy IDs and all existing FK semantics.
5. Implement and test RLS, views, RPCs, Storage, Realtime, and push isolation with two synthetic tenants.
6. Add new platform relationship/conversation/discovery tables only after tenant isolation is proven.
7. Integrate frontend reads/writes behind a compatibility adapter and feature flags; retain current single-company behavior until all regression gates pass.

No production database or application code has been changed by this map.


## Identity and frontend cutover blockers discovered by source scan

The current `index.html` contains 60 references to `employee_code`, zero references to `company_id`, and only two direct references to the singleton `company_settings` table. The UI therefore still assumes one global employee code and one company context. Do not remove the global profile employee-code constraint or switch frontend reads until these call sites are migrated to a resolved membership context.

The current `employee-login` Edge Function also derives each Auth email from the legacy `employee_code` (with a special owner email). This makes employee code part of the login identity plumbing even though the desired product model makes employee code company-scoped. Before dropping the global employee-code constraint, add a stable global `profiles.auth_email` (or equivalent identity mapping) backfilled from `auth.users.email`, update login and account-creation/reset flows to use that stable Auth identity, then migrate the UI's 60 employee-code reads to company membership data. Only after those steps and regression tests may the legacy `profiles.employee_code` be made nullable and its global unique constraint removed.

The current Phase-1 draft deliberately retains the global employee-code constraint. Its company-scoped membership unique index is preparatory, not proof that duplicate employee codes across companies are already supported.


## Profile RLS cutover blocker

The live `profiles` table currently has these exact policies:

- `Owner manages profiles` — ALL, using `is_owner()` for both USING and WITH CHECK.
- `Read own profile or owner reads all` — SELECT, using `id = auth.uid() OR is_owner()`.
- `active_account_required` — ALL, using the legacy active-employee or owner helper.

These are single-company policies. Keeping them unchanged after introducing memberships would let a global legacy owner predicate continue to see or manage profiles outside the selected company. A future profile-policy migration must replace owner-wide access with the same-company policy contract in `platform/profile-access-policy.mjs`, and preserve global suspension checks.

The frontend has 31 direct `profiles` table call sites, including profile reads and direct updates. Before tightening profile RLS, move owner employee edits and self avatar/identity updates to trusted Edge Functions (or a carefully column-scoped write design). Do not merely replace the SELECT policy while leaving the broad ALL policy in place. The new pure profile-access policy tests are specifications only; no profile RLS policy was changed.


## Foreign-key graph details (rechecked 2026-12-05)

The full catalog count is 94 foreign-key constraints across 52 child tables. 56 of those constraints reference `profiles`, spanning 41 child tables. There are three composite foreign keys that must be preserved during tenant conversion:

- `employee_chat_messages(reply_to, employee_id)` → `employee_chat_messages(id, employee_id)` — prevents a reply from crossing employee chat threads.
- `employee_employment_acknowledgements(terms_id, employee_id)` → `employee_employment_terms(id, employee_id)` — binds an acknowledgement to the exact employee's terms.
- `employee_employment_responses(terms_id, employee_id)` → `employee_employment_terms(id, employee_id)` — binds a response to the exact employee's terms.

The tenant migration must retain these same-parent/same-employee guarantees and add company identity to the relevant composite keys or equivalent validated constraints. Adding `company_id` only to leaf tables would not be sufficient: parent/child customer, campaign, daily-report, sales-execution, chat, notes, employment-terms, and work-policy chains must all prove a common company boundary.


## Profile RLS draft and remaining frontend dependency (2026-12-06)

A new draft at `supabase/drafts/20261206_profiles_tenant_rls.sql.draft` removes the three known legacy profile policies and permits:

- A signed-in user to read their own profile only while global `account_status = 'active'`.
- An active owner/admin to read profiles whose active membership belongs to a company where that actor has owner/admin membership.
- No direct client INSERT, UPDATE, or DELETE on `profiles`; profile mutations must use trusted, narrowly scoped endpoints.

The existing `employee-account-update` branch endpoint now uses the tenant resolver and self-scopes username writes to the authenticated user's profile ID. The endpoint is compatible with one active membership without an explicit company ID and requires company selection for multiple memberships. `employee-login` now also checks the global account status in addition to the legacy active flag.

The RLS draft is intentionally not deployable as a complete cutover yet: the current frontend still performs direct profile reads and writes, and not all legitimate profile-edit operations have dedicated server endpoints. In particular, avatar updates and manager edits of employee profile fields must be inventoried and migrated before the draft can be applied.


## Membership-specific employee fields and remaining profile writes

The membership foundation draft now carries `display_name` and `job_title` as company-specific employment attributes, backfilled from the legacy global profile fields. New employee creation writes them to the membership, and `company-context` returns them from the selected membership. This prevents a person's job title in one workspace from becoming the global job title shown in another workspace.

The owner employee-edit form's current direct profile update changes `full_name`, `job_title`, and `active`. Its intended tenant-aware replacement is `admin-update-company-member`, which updates membership `display_name`, `job_title`, and `status` only after resolving the actor and target inside the same company. The frontend edit form still needs to be switched to this endpoint and its employee lists must read the selected membership's fields before profile write policies can be tightened.

Avatar writes were inventoried separately. The employee avatar UI used the public SECURITY DEFINER RPC `set_my_avatar_url(text)`; the owner avatar UI wrote `profiles.avatar_url` directly. Both now use the new self-scoped `employee-avatar-update` endpoint in the development-branch UI. Production currently grants EXECUTE on the legacy RPC to `anon` and `authenticated`; a separate revocation draft is intentionally sequenced after deployment and smoke testing of the replacement.


## Legacy active-state reconciliation (read-only production check, 2026-12-06)

A fresh read-only query of `public.profiles` returned six current accounts: the owner `ADMIN001` has `active=true`; all five employee accounts (`EMP001` through `EMP005`) currently have `active=false`. The additive workspace foundation maps this legacy flag to the new global `account_status` (`true → active`, `false → suspended`). It now deliberately creates each legacy user's company membership as `active` regardless of the global account status, so a globally suspended person retains their company relationship and can be reactivated later without reconstructing membership. No account was reactivated or changed by this read-only check.

Before staging migration acceptance, the owner must review whether those five global suspensions are intentional or stale. Do not silently flip them to active as part of tenant backfill.


## Operational company_id draft scope

The 58-table production inventory classifies six tables as global or legacy singleton compatibility objects (`profiles`, `app_settings`, `application_types`, `company_settings`, `attendance_deduction_settings`, `daily_report_deduction_settings`). The remaining 52 operational tables are included in the additive `20261206_operational_company_id_backfill.sql.draft` for a company_id column, FK to `companies`, and company index. This first pass assigns existing rows to the one legacy workspace, which is correct for the current single-company production dataset. It does not yet enforce tenant access.

The same draft creates `company_workspace_settings` and copies the legacy singleton settings values into a tenant-keyed record. Existing singleton settings tables are retained unchanged. Temporary company_id defaults preserve old single-company client inserts during the migration window; remove these defaults before enabling more than one active company membership. This is a compatibility bridge, not the final multi-company write model.


## Composite tenant relationship constraints (2026-12-06)

A fresh production FK catalog grouped all 94 constraints as follows:

- 56 operational foreign keys reference `profiles` across 41 child tables.
- 32 foreign keys connect one operational table to another operational table.
- 2 additional operational foreign keys reference `auth.users` (chat reaction user and leave-setting updater).
- 3 foreign keys reference the global `application_types` catalog and remain global.
- The profile-to-`auth.users` identity FK is global and is not converted.

The operational RLS guard draft only proves that the current actor has an active membership in the row's company. It does **not** by itself prevent a user who belongs to both A and B from inserting a row in A that references a parent row in B. Therefore, the new draft `supabase/drafts/20261206_tenant_composite_foreign_keys.sql.draft` adds 90 composite constraints:

1. Operational user references become `(company_id, user_id)` foreign keys to `company_memberships(company_id, user_id)`. This covers profile and Auth-user references, including employee, creator, reviewer, sender and audience identities.
2. Operational parent-child references become composite foreign keys with `company_id` on both child and parent sides. It creates matching unique indexes on the referenced key plus company id, including the existing composite chat-thread and employment-terms relationships.

The draft is catalog-driven but fail-closed: it expects exactly 90 relationships from the current schema and raises an exception if the inventory changes. Existing FKs remain in place. It is un-applied and must be run against a staging clone first; legacy rows that contain mismatched ownership will cause validation to fail instead of silently crossing tenants.


## Unique-index cutover dependencies (2026-12-06)

The production unique-index catalog revealed several single-company assumptions that must be changed before multiple companies can create the same monthly/employee records:

- One open campaign and one published work-policy release are currently unique globally; both must become unique per company.
- Master customer phone and normalized WhatsApp username are currently globally unique; they must become company-scoped to prevent one company's customer identity index from constraining another company's records.
- Attendance, daily reports, report deferrals/exemptions, days off, automatic deductions, smart-message deliveries, smart messages, task settings, monthly employee targets, and employment terms all have unique keys based on employee ID/date or event. These must include company ID because one global user can hold multiple company memberships.
- `employee_work_schedules` and `employee_leave_settings` currently use employee_id as the primary key; the planned company cutover changes these to `(company_id, employee_id)`.
- `monthly_company_targets` and `work_policy_releases` have globally unique month/version keys and must become company-scoped.

The draft `supabase/drafts/20261206_tenant_unique_constraints.sql.draft` covers these changes. It intentionally retains globally unique usernames and the legacy global `profiles.employee_code` constraint until the frontend cutover; company-scoped employee codes already have a unique key in `company_memberships`, but the old profile constraint still blocks duplicates across companies until it is safely removed.

The draft is not applied. Existing frontend upsert conflict targets and Edge Function conflict handling must be migrated to include company_id before this cutover is enabled.
