# SECURITY DEFINER RPC review — 2026-12-06

## Scope and method

Read-only inspection of `pg_proc`, function ACLs, `pg_get_functiondef`, and `pg_policies` on production project `xksqddhhnrpmutkxjjaj`. No function, grant, policy, table, or data was changed.

The current catalog contains 44 SECURITY DEFINER function signatures. Supabase security checks report 10 executable by `anon` and 22 executable by `authenticated`. These are separate from the trigger-only functions. An executable grant is not, by itself, proof of an exploit: each body and its data scope must be reviewed.

## Anonymous execution review

All ten anon-executable functions were inspected. The reviewed bodies contain one of these checks:

- `auth.uid() IS NOT NULL` / equality with the employee identity;
- active-account check through `is_active_employee()`;
- owner-role check through `is_owner()`.

The ten exact signatures are listed in `supabase/drafts/20261206_revoke_anon_definer_rpc.sql.draft`. The draft revokes inherited/public and explicit anon execution, then explicitly grants authenticated execution. It does not change function bodies or the existing service_role ACL. It is not applied.

Important caveats:
- `employee_owns_customer(uuid)` returns false for an anonymous caller because `auth.uid()` is null, but it should still not be exposed as an anonymous RPC.
- `check_in` and `check_out` validate an authenticated active profile and registered device, but both read the singleton `company_settings` row and use the legacy company-wide work schedule model. They must be refactored to use a trusted resolved company membership and company-specific settings before multi-company activation.
- `can_employee_submit_daily_report(uuid,date)` correctly binds the requested employee id to `auth.uid()`; its campaign and schedule lookups are currently global and must become company-scoped.

## Authenticated SECURITY DEFINER inventory (22 signatures)

| Signature | Current guard observed | Multi-tenant conversion requirement |
|---|---|---|
| `add_customer_to_master(uuid,text)` | `is_owner()` | Resolve owner/admin membership and ensure source customer and master customer belong to the same company |
| `admin_add_employee_deduction(uuid,numeric,text,date)` | `is_primary_owner()` | Replace global-primary-owner rule with company-scoped owner/admin permission, if product rules allow; target membership must match |
| `approve_employee_sale_request(uuid)` | `is_owner()` | Request, employee, customer, transaction and execution must share the actor's company |
| `assign_customers(uuid[],uuid,text)` | `is_owner()` | Validate every selected master customer and target employee against the same company before insert |
| `can_employee_submit_daily_report(uuid,date)` | `auth.uid() = p_employee_id` and active employee | Resolve active membership; campaign, exemptions, report and schedule must share company |
| `check_in(double precision,double precision,text)` | Auth UID, active profile and registered device | Resolve company first; use that company's GPS, timezone, radius and schedule |
| `check_out(double precision,double precision,text)` | Auth UID, active profile and registered device | Resolve company first; update attendance only inside that company |
| `employee_owns_customer(uuid)` | Customer employee id equals auth UID | Add company membership and active-account checks |
| `employee_sales_contribution(date)` | `is_active_employee()` | Company denominator currently sums all sales; add same-company filter |
| `employee_sales_contribution()` | Delegates to date overload | Same as above |
| `get_monthly_commissions(date)` | Auth UID and `is_owner()` | Filter employees, targets, sales and settings to selected company |
| `is_active_employee()` | Legacy active employee profile lookup | Replace with global account-active AND active membership in resolved company; preserve a separate global account status helper |
| `is_owner()` | Legacy profile role equals owner | Must be membership-role-aware and company-context-aware; do not use global profile role |
| `is_primary_owner()` | Hard-coded user UUID | Remove from tenant operations or explicitly retain only for platform-level super-admin operations |
| `list_colleagues()` | Caller active profile; returns all active non-owner profiles | Restrict results to same-company active memberships and directory consent |
| `mark_employee_deduction_notification_seen(uuid)` | Auth UID and active employee; updates own notification | Ensure notification and employee membership belong to selected company |
| `notify_missing_checkout()` | Active employee; reads/writes own attendance and manager alert | Resolve selected company; alert and attendance must be company-scoped |
| `set_deduction_policy_settings(...) ` | Auth UID and `is_owner()` | Update only selected company's deduction settings |
| `set_employee_task_setting(uuid,text,jsonb,date,text)` | `is_primary_owner()` | Use selected-company owner/admin permission and verify target membership; keep setting audit tenant-scoped |
| `set_my_avatar_url(text)` | Active employee and self row predicate | Treat avatar as global profile data, but require active global account; don't mix with company membership status |
| `start_work_policy_vote(uuid)` | `is_owner()` | Proposal/release/round/voters must all be inside the same company |
| `team_sales_overview(date)` | `is_owner()` | Filter sales and employee targets to selected company |

## Legacy RLS shape

The current 58-table model has RLS enabled, but the policies are built around one global owner predicate and employee-id predicates. For example:
- `profiles`: owner-wide ALL policy plus own-profile SELECT and active-account policy.
- `attendance`, `daily_reports`, `sales_transactions`, `employee_customers`: owner-wide ALL plus employee self predicates.
- `company_settings`, deduction settings, targets and work policies: singleton/global settings with owner-wide writes.
- Notes, chat, smart messages and employment terms have more nuanced recipient/employee policies, but none is yet rooted in a company membership boundary.

The policy conversion must preserve each table's current per-user behavior while adding a same-company predicate. Do not replace all policies with one generic owner policy.

## Tenant data graph findings

- 94 foreign keys across 52 child tables.
- 56 foreign-key constraints reference `profiles`, spanning 41 child tables.
- Three composite foreign keys preserve same-employee relationships in chat replies and employment terms/acknowledgements/responses.
- Tenant identity must be propagated through parent records and their children; adding `company_id` only to leaf rows is insufficient.

## Release gates

1. Keep the grant-restriction SQL as an un-applied review draft until endpoint callers are verified and staging tests pass.
2. Convert all 22 authenticated RPCs above to resolve company context from trusted database membership, never client-supplied role claims.
3. Review the remaining SECURITY DEFINER functions used by triggers and scheduled jobs; do not mass-change them.
4. Add two-company tests for every RPC: actor in company A must not read or mutate company B's rows, including forged IDs and parent-child mismatches.
5. Convert Storage object paths, Realtime subscriptions and Edge Function service-role queries to the same company boundary.
6. Run Supabase advisors after approved staging migrations and verify function ACLs and RLS with actual authenticated sessions.

## Status

This document and the SQL grant draft are development-branch artifacts only. Production Supabase remains unchanged.
