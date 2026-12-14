# TEAMHUB PRO — Existing RLS Policy Cutover Plan

**Source:** read-only production catalog inspection, 2026-12-06.  
**Status:** implementation plan only; no live policies changed.

## Current policy inventory

The live project currently has **192 policies** across the public schema:

| Policy attribute | Count |
|---|---:|
| Total policies | 192 |
| Permissive policies | 134 |
| Restrictive policies | 58 |
| Policies calling `is_owner()` in USING/WITH CHECK | 124 |
| Policies calling `is_active_employee()` in USING/WITH CHECK | 61 |
| `ALL` command policies | 104 |
| SELECT | 53 |
| INSERT | 16 |
| UPDATE | 12 |
| DELETE | 7 |

Many operational tables have both a broad owner `ALL` policy and an `active_account_required` policy. Other tables have employee self-service policies plus owner-wide policies. These are legacy single-company rules.

## Critical Postgres policy-combination rule

Permissive policies combine with **OR**. Therefore, adding a new permissive company filter beside an old global `is_owner()` policy does not create tenant isolation: the old policy may still allow the row.

The current 134 permissive policies must be replaced or constrained. The 58 restrictive policies are not sufficient tenant protection: the existing restrictive `active_account_required` checks active-account status, not the selected company's membership.

## Recommended operational-table strategy

For each company-owned operational table, after adding and backfilling a non-null `company_id`:

1. Add a **restrictive** tenant guard for authenticated requests:
   - `USING`: caller has an active global account, active membership in this row's company, and the company itself is active.
   - `WITH CHECK`: the same predicate for the resulting row.
2. Keep the existing permissive policies only if their employee/owner role checks remain semantically correct; then refactor their global owner checks to same-company owner/admin/manager checks in controlled batches.
3. Ensure `company_id` cannot be changed by an ordinary user to move rows between companies. Use immutable tenant ownership (column privileges/trigger or server-only mutation) and trusted Edge Functions for cross-tenant administrative operations.
4. For parent-child tables, validate both the tenant guard and same-company parent link. A restrictive row guard alone cannot prevent a child row in Company A from referencing a parent in Company B.
5. For updates, keep both row visibility and resulting-row checks. For inserts, derive `company_id` from the trusted active company context, never from an unverified body field.

This approach lets existing per-row employee permissions remain in place temporarily while a restrictive company boundary is introduced. It is not safe until every row has a verified company ID and every exposed table has the guard.

## Tables requiring replacement of legacy owner-wide access

The current policy inventory identifies legacy owner/active-account policies on workforce, attendance, sales, customer, notes/chat, employment, targets, and work-policy tables. Particularly important examples:

- `attendance`, `work_schedules`, `employee_work_schedules`, `leave_requests`, `leaves`, `employee_days_off`.
- `daily_reports`, `daily_report_customers`, `daily_report_customer_apps`, `daily_report_deferrals`, `daily_report_exemptions`.
- `employee_customers`, `employee_customer_apps`, `customer_assignments`, `master_customers`, `master_customer_apps`, `customer_identity_conflicts`.
- `sales_transactions`, `employee_sale_requests`, `customer_sale_executions`, `monthly_company_targets`, `monthly_employee_targets`.
- `employee_chat_messages`, `employee_chat_reactions`, `employee_daily_notes`, `employee_note_audience`, `employee_note_reactions`, `employee_note_replies`, `employee_push_subscriptions`.
- `employee_employment_terms`, `employee_employment_acknowledgements`, `employee_employment_responses`, and the work-policy tables.

Some tables have restrictive policies for active accounts and permissive employee self-access. Their policies must be tested individually; do not blindly replace every policy with one generic owner/member policy.

## Cutover sequencing

1. Additive workspace and membership schema, then backfill one legacy workspace and memberships.
2. Backfill and validate `company_id` for operational parent tables before their children.
3. Add same-company composite parent keys and foreign keys while retaining all existing IDs/FKs.
4. Add restrictive tenant guards to operational tables in dependency batches.
5. Refactor existing permissive policies table-by-table to same-company roles and self-access.
6. Test two synthetic tenants for SELECT/INSERT/UPDATE/DELETE, parent-child cross-company forgery, suspended accounts, suspended memberships, and multi-company membership switching.
7. Only then switch frontend, RPC, Edge Function, Storage, Realtime, and push consumers to the tenant-aware data model.

## Do not do

- Do not add only permissive tenant policies and assume they override legacy owner policies.
- Do not leave `is_owner()` as a global authorization shortcut after multiple companies exist.
- Do not trust a client-provided `company_id` or role.
- Do not apply tenant guards before every row has a correct company ID; null/incorrect backfills can lock out users or leak rows.
- Do not execute this plan against production without a reviewed staging run, rollback checkpoint, and explicit user approval.


## Additional RLS catalog checks

A second read-only check confirmed all 58 public base tables currently have RLS enabled. All 192 existing policies target `authenticated`; none include `anon` or `public`. This supports making the new tenant guard `TO authenticated`, but it does not protect service-role Edge Functions or SECURITY DEFINER RPCs that bypass RLS.

A review-only guard draft now covers all 52 company-owned operational tables using a **restrictive** `FOR ALL` policy with both `USING` and `WITH CHECK` calling `private.has_active_company_membership(company_id)`. It is sequenced after the company_id backfill and workspace helper/RLS draft. Existing permissive employee/owner policies remain as business-level permissions, but the restrictive tenant predicate is ANDed with them. This draft has not been applied.
