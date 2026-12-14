# TEAMHUB PRO — SECURITY DEFINER RPC Tenant Cutover

**Source:** read-only production function catalog and body inspection, 2026-12-06.  
**Status:** audit and rollout plan only; no live function definitions or grants changed.

## Why this inventory matters

The 52-table restrictive tenant RLS guard protects authenticated Data API queries. It does **not** automatically protect SECURITY DEFINER functions because those execute with the function owner's privileges and may bypass RLS. Every exposed RPC and every trigger function that reads/writes company data must independently preserve the same company boundary.

The production catalog currently has 10 SECURITY DEFINER function signatures with EXECUTE available to `anon` (including overloaded signatures), and 22 signatures available to `authenticated` according to the Security Advisor inventory. The direct function inspection below confirms the main callable functions and their current single-company assumptions.

## SECURITY DEFINER functions executable by anon

| Function signature | Current behavior / concern | Required tenant cutover |
|---|---|---|
| `can_employee_submit_daily_report(uuid,date)` | Self-checks `auth.uid()`, then checks global profile, schedule, exemptions, and any open campaign | Add company context; scope schedule, exemption, report, and campaign checks to same company; require active global account + active membership |
| `check_in(double precision,double precision,text)` | Uses singleton `company_settings`, global employee task settings, and inserts attendance without company_id | Replace with company-aware RPC taking a selected company ID; use `company_workspace_settings`; validate membership/device/schedule and insert company_id |
| `check_out(double precision,double precision,text)` | Uses singleton settings and updates attendance by employee/date only | Replace with company-aware RPC; scope update by company_id + employee_id + work date |
| `employee_owns_customer(uuid)` | Checks only customer.employee_id = auth.uid() | Also require active membership in the customer's company and company_id equality |
| `employee_sales_contribution()` and `employee_sales_contribution(date)` | Employee numerator is self-scoped, but company denominator sums all sales_transactions globally | Scope both numerator and denominator to the resolved company_id; use membership-specific display/target fields |
| `is_active_employee()` | Checks legacy `profiles.role='employee' AND active=true` | Replace internal authorization with global account_status plus active company membership; never infer a selected company from user metadata |
| `notify_missing_checkout()` | Uses singleton timezone/schedules and writes manager_alerts without company_id | Replace with a trusted scheduled/server path that iterates active companies and records the correct company_id; do not rely on anon RPC execution |
| `set_my_avatar_url(text)` | SECURITY DEFINER self-update RPC; old UI called it | New UI now calls self-scoped `employee-avatar-update`; revoke anon/authenticated EXECUTE only after replacement is deployed and smoke-tested |
| `start_work_policy_vote(uuid)` | Checks global `is_owner()`, then includes all active non-owner profiles in the vote | Require same-company owner/admin membership; proposal, release, articles, rounds, members, and votes must share company_id |

The legacy avatar RPC revocation is already prepared as a deferred SQL draft. The other functions remain unmodified in production.

## Authenticated-only SECURITY DEFINER RPCs requiring same-company authorization

| Function signature | Current concern |
|---|---|
| `add_customer_to_master(uuid,text)` | Global owner check and phone-based master-customer merge can merge customer identities across companies |
| `admin_add_employee_deduction(uuid,numeric,text,date)` | Checks primary owner globally and validates only target profile role, not same-company membership |
| `approve_employee_sale_request(uuid)` | Global owner check and global phone/WhatsApp customer matching; sale request, employee, customer, execution, and sales transaction must all share company |
| `assign_customers(uuid[],uuid,text)` | Global owner check; target employee and master customers are not constrained to the same company |
| `get_monthly_commissions(date)` | Reads all employees, sales, targets, and employment terms globally |
| `list_colleagues()` | Returns every active employee globally; should return only members of the selected company or consented discoverable profiles |
| `mark_employee_deduction_notification_seen(uuid)` | Self-scoped, but uses legacy global active-employee helper and lacks membership/company validation |
| `set_deduction_policy_settings(...)` | Global owner check and writes singleton deduction settings; replace with company-keyed settings update |
| `set_employee_task_setting(uuid,...)` | Primary-owner-only global check and target profile check; must validate same-company actor/target and write company_id |
| `team_sales_overview(date)` | Global owner check and aggregates all employees/sales globally |

## Trigger and scheduled function paths

The production catalog also contains SECURITY DEFINER trigger functions that can run as a side effect of otherwise permitted table writes. These must be reviewed separately because their callers may not invoke an RPC directly:

- Customer identity synchronization: `sync_customer_identity_row`, `sync_employee_customer_to_master`, `sync_employee_customer_app_to_master`, `track_master_customer_last_update`.
- Sales/report/attendance alerts: `alert_on_assignment_result`, `alert_on_daily_report`, `alert_on_foreign_customer`, `apply_attendance_deductions`, `notify_employee_deduction`, `mirror_employee_alert_to_chat`, `mirror_late_attendance_to_chat`, `mirror_smart_message_reply_to_chat`.
- Notes and policy workflow: `notify_note_reaction`, `process_work_policy_vote`.
- Scheduled/server-only: `process_attendance_chat_reminders`, `process_daily_report_deductions`, `teamhub_call_dispatch`.

Any trigger that creates a child row must copy company_id from its parent and reject mismatched company/employee references. Customer identity triggers must never merge master customers across company_id. Scheduled jobs must iterate companies and use each company's timezone/settings rather than the legacy singleton row.

## Recommended order

1. Replace global identity helpers with private tenant-aware helpers. Keep `is_owner()` only for compatibility during single-company mode; do not use it after multi-company memberships are enabled.
2. Add company-aware attendance and daily-report RPCs; migrate the frontend to pass the selected company ID; then revoke old function signatures.
3. Tenant-scope customer master matching and sale approval so phone/WhatsApp matches never cross company boundaries.
4. Tenant-scope commissions, sales overview, colleague listing, deductions, task settings, and policy-vote workflows.
5. Rewrite trigger functions so child rows inherit company_id and parent/employee links are same-company.
6. Revoke anon EXECUTE from every RPC that does not have a deliberate public use case. Authentication checks inside a SECURITY DEFINER body are not a substitute for correct grants.
7. Test every RPC and trigger with two synthetic companies, including forged company IDs, foreign employee IDs, suspended global accounts, suspended memberships, and duplicate customer phones across companies.

## Important compatibility notes

- The current app uses legacy singleton `company_settings`, `attendance_deduction_settings`, and `daily_report_deduction_settings`. The operational backfill draft copies these into `company_workspace_settings`, but the RPCs must be switched before the singleton tables are retired.
- The current company-wide sales calculations are not tenant-safe for multiple companies until their denominator and employee aggregation include company_id.
- The current `list_colleagues()` behavior is global. The planned privacy-first global people directory must be a separate, consent-aware feature; it must not be implemented by leaving this company colleague RPC global.
- The new restrictive tenant policies do not constrain service-role calls or SECURITY DEFINER trigger functions. Server-side authorization is a separate release gate.

## Verification boundary

This document is based on current function definitions and ACL checks from production. It is an audit, not a remediation. No RPC definitions, function grants, cron jobs, triggers, or production data were modified.


## Deferred anon EXECUTE hardening draft

Added `supabase/drafts/20261206_revoke_anon_definer_rpc.sql.draft`. The live ACL catalog confirmed the 10 anon-executable SECURITY DEFINER signatures listed above, including PUBLIC grants on several helpers and explicit anon grants on others. The draft revokes only `PUBLIC` and `anon` EXECUTE from all 10 signatures while retaining `authenticated` EXECUTE for current app compatibility. It is not applied; run it only after checking current callers and validating that no anonymous/public workflow intentionally depends on these RPCs.


## Same-company colleague RPC replacement draft

Added `supabase/drafts/20261206_company_scoped_colleague_rpc.sql.draft`. It introduces `list_company_members(company_id)`, which returns only active members of a company where the caller has an active membership, using company-specific display name/job title and excluding the owner just as the legacy colleague list did. The legacy `list_colleagues()` signature is replaced with a compatibility wrapper that works only when the caller has exactly one active company membership; multi-company users receive `COMPANY_SELECTION_REQUIRED` and must use the selected-company RPC. PUBLIC/anon EXECUTE is revoked in the draft.


## Company-scoped sales contribution RPC draft

Added `supabase/drafts/20261206_company_scoped_sales_contribution_rpc.sql.draft`. It adds an explicit `employee_sales_contribution(company_id, month_start)` RPC that requires an active member-role membership in the selected company and filters both the employee numerator and company denominator by the same `company_id`. The existing no-argument and date-only signatures become single-membership compatibility wrappers; multi-company users must call the new signature with their selected company. PUBLIC/anon execution is revoked in the draft while authenticated access remains. No live function was changed.
