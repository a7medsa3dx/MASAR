# TEAMHUB PRO — Tenant Backfill Foreign-Key Graph

**Source:** read-only production catalog inspection, project `xksqddhhnrpmutkxjjaj`, 2026-12-06.  
**Status:** documentation only; no production schema or data changes.

## Catalog totals

- 94 foreign-key constraints.
- 52 child tables contain at least one FK.
- 56 FK constraints reference `public.profiles(id)`, across 41 child tables.
- Three composite FKs preserve same-employee parent/child semantics.
- No existing operational table currently has a tenant/company key.

## Backfill rules

1. Rows with a direct employee/user FK to `profiles` derive `company_id` from that person's membership in the legacy workspace. This includes actor fields such as `created_by`, `assigned_by`, `reviewed_by`, `changed_by`, `sender_id`, and `last_updated_by`; where both actor and subject are present, validate that they resolve to the same company.
2. Rows with a parent FK inherit `company_id` from the parent, not from a client-supplied company ID.
3. When a row has both a parent FK and an employee FK, require the employee membership to match the parent's company.
4. Preserve all existing IDs and FK relationships. Add tenant-aware composite keys/FKs for parent-child relationships after the company backfill is validated.
5. Do not derive a company from a nullable actor alone if the parent row is available. Historical actor fields may be null or point to an account that later leaves a company.
6. `application_types` is a shared catalog reference, not a tenant ownership source.
7. `employee_chat_reactions.user_id` references `auth.users(id)`, not a public application user table. It must still be scoped through the associated message/conversation and active membership.

## Parent-child chains from the production catalog

| Child table | Existing parent relationship(s) | Tenant derivation |
|---|---|---|
| `custom_fields` | `section_id → custom_sections.id` | Inherit from section |
| `custom_records` | `section_id → custom_sections.id`; `created_by → profiles.id` | Section company; validate creator belongs to same company |
| `customer_assignments` | `master_customer_id → master_customers.id`; assigned_to/assigned_by → profiles | Inherit customer company; validate both actors/memberships |
| `customer_identity_conflicts` | employee_customer_id → employee_customers; phone/username master IDs → master_customers | All referenced customer rows must share one company |
| `customer_sale_executions` | sale_request_id → employee_sale_requests; sales_transaction_id → sales_transactions; master_customer_id → master_customers; employee_id → profiles | All parent/customer/employee references must resolve to the same company |
| `daily_report_customers` | daily_report_id → daily_reports | Inherit report company |
| `daily_report_customer_apps` | customer_id → daily_report_customers; application_type_id → application_types | Inherit customer company; app type remains global catalog |
| `daily_reports` | campaign_id → ad_campaigns; employee_id → profiles | Campaign and employee must share company |
| `employee_customer_apps` | customer_id → employee_customers; application_type_id → application_types | Inherit customer company |
| `employee_customers` | campaign_id → ad_campaigns; source_report_id → daily_reports; master_customer_id → master_customers; employee_id → profiles | All customer/report/campaign/employee references must share company |
| `employee_deduction_notifications` | deduction_id → employee_deductions; employee_id → profiles | Inherit deduction company and validate employee |
| `employee_employment_acknowledgements` | composite terms_id + employee_id → employee_employment_terms | Preserve composite same-employee FK and add company identity |
| `employee_employment_responses` | composite terms_id + employee_id → employee_employment_terms | Preserve composite same-employee FK and add company identity |
| `employee_note_audience` | note_id → employee_daily_notes; user_id → profiles | Inherit note company and validate recipient membership |
| `employee_note_reactions` | note_id → employee_daily_notes; user_id → profiles | Inherit note company and validate reacting membership |
| `employee_note_replies` | note_id → employee_daily_notes; employee_id/owner_id → profiles | Inherit note company and validate all actors |
| `work_policy_articles` | release_id → work_policy_releases | Inherit release company |
| `work_policy_proposals` | base_release_id → work_policy_releases; article_id → work_policy_articles; created_by → profiles | Release/article/creator must share company |
| `work_policy_vote_rounds` | proposal_id → work_policy_proposals; started_by → profiles | Inherit proposal company and validate starter |
| `work_policy_round_members` | round_id → work_policy_vote_rounds; employee_id → profiles | Inherit round company and validate member |
| `work_policy_votes` | round_id → work_policy_vote_rounds; employee_id → profiles | Inherit round company and validate voter |
| `work_policy_acknowledgements` | release_id → work_policy_releases; employee_id → profiles | Inherit release company and validate employee |

## Direct profile-owned operational rows

The following table groups have one or more direct FK references to profiles and must derive their tenant from the corresponding membership, while validating any parent relationships noted above:

- Workforce/attendance: `attendance`, `employee_days_off`, `employee_deductions`, `employee_leave_settings`, `employee_task_settings`, `employee_task_settings_audit`, `employee_work_schedules`, `work_schedules`, `leave_requests`, `leaves`, `manager_alerts`.
- Reports/sales: `ad_campaigns`, `daily_reports`, `daily_report_deferrals`, `daily_report_exemptions`, `monthly_company_targets`, `monthly_employee_targets`, `sales_transactions`, `employee_sale_requests`, `customer_sale_executions`.
- Customers: `customer_assignments`, `master_customers`, `employee_customers`, `customer_identity_conflicts`.
- Communication: `employee_chat_messages`, `employee_chat_preferences`, `employee_chat_reactions`, `employee_daily_notes`, `employee_note_audience`, `employee_note_reactions`, `employee_note_replies`, `employee_push_subscriptions`, `employee_smart_messages`, `employee_smart_message_deliveries`.
- Policy governance: `employee_employment_terms`, `employee_employment_acknowledgements`, `employee_employment_responses`, `work_policy_releases`, `work_policy_proposals`, `work_policy_vote_rounds`, `work_policy_round_members`, `work_policy_votes`, `work_policy_acknowledgements`.

Some tables appear in both lists because they have both direct profile FKs and parent FKs. They require both validations, not one or the other.

## Composite FK constraints that must survive tenantization

- `employee_chat_messages(reply_to, employee_id)` → `employee_chat_messages(id, employee_id)`.
- `employee_employment_acknowledgements(terms_id, employee_id)` → `employee_employment_terms(id, employee_id)`.
- `employee_employment_responses(terms_id, employee_id)` → `employee_employment_terms(id, employee_id)`.

Tenantization should extend these parent-child guarantees with company identity (for example, unique parent keys on `(company_id, id, employee_id)` and matching composite child FKs), not replace them with independent single-column FKs.

## Explicitly unresolved ownership decisions

- `app_settings`, `application_types`, and singleton deduction settings require a product decision: global platform defaults, company overrides, or both.
- `company_settings` is currently a singleton row and must be copied into the first `companies`/workspace settings record without losing logo, timezone, attendance radius, work hours, and location.
- `master_customers` identity matching must become company-scoped. A phone/WhatsApp match must never merge customers across different companies by default.
- Storage objects, Realtime publications, views, and RPCs are outside the FK graph and require separate tenant enforcement.
- The FK graph does not prove that every logical parent relationship is represented by an FK. Trigger bodies, RPC bodies, and application call sites still require review.

## Verification boundary

This graph is grounded in the production catalog's existing FK definitions. It is not a migration script and does not authorize applying any tenant columns, constraints, policies, or data updates to the live project.
