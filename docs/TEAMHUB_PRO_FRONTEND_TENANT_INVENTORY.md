# Frontend tenant cutover inventory — 2026-12-10

Read-only static scans of production `main` and the development branch `feat/teamhub-pro-social-expansion`. The development branch now includes a hard-disabled company-context bridge, selected-company roster adapters, and opt-in tenant employment-terms reads/writes through Edge Functions. The bridge is not enabled; remaining direct calls are retained for the provider-disabled compatibility path and other unmigrated surfaces.

## Measured baseline

| Item | Count |
|---|---:|
| Direct `.from(...)` chains — production `main` | 270 |
| Direct `.from(...)` chains — development branch | 260 |
| Distinct resources passed to `.from(...)` | 53 |
| Distinct public base tables directly used | 45 |
| Distinct views directly used | 5 |
| Storage buckets directly used | 3 |
| Literal `employee_code` references — production `main` / development branch | 60 / 45 |
| Literal `company_id` references | 3 (limited to gated account/admin request payloads; not tenant-wide query cutover) |
| Distinct literal `.rpc(...)` names — production `main` | 10 |
| Distinct literal `.rpc(...)` names — development branch | 9 |
| Distinct `functions.invoke(...)` names — production `main` | 6 |
| Distinct `functions.invoke(...)` names — development branch | 7 |

The development branch replaces the direct `set_my_avatar_url` RPC call with the `employee-avatar-update` Edge Function. This explains the RPC/Edge Function count difference; it is not yet a company-context integration. Production `main` retains 60 `employee_code` references; the development branch has reduced this to 45. Production `main` has zero `company_id` references; the development branch has only the three gated account/admin payload references listed above and still has no tenant-scoped operational table queries.\n\nThe three storage resources are `company-media`, `employee-chat-files`, and `employee-signatures`. The five views are `campaign_summary`, `master_customer_employee_apps`, `monthly_company_sales_performance`, `monthly_employee_sales_performance`, and `owner_customer_overview`.

## Highest-volume direct table chains

| Resource | Calls |
|---|---:|
| `profiles` | 20 (development branch; production `main`: 31) |
| `employee_customers` | 16 |
| `employee_employment_terms` | 11 |
| `employee_note_reactions` | 10 |
| `employee_sale_requests` | 9 |
| `employee_smart_message_deliveries` | 8 |
| `employee_days_off` | 8 |
| `application_types` | 8 |
| `ad_campaigns` | 8 |
| `daily_reports` | 8 |
| `master_customers` | 8 |
| `attendance` | 7 |
| `sales_transactions` | 7 |
| `master_customer_apps` | 7 |
| `customer_assignments` | 7 |
| `employee_chat_messages` | 7 |

## Cutover implications

1. Add a single trusted company-context adapter before changing query call sites. Every tenant-owned table read/write must include the resolved company id; RLS and composite foreign keys remain the server-side enforcement.
2. Move all 60 employee-code reads to `company_memberships.employee_code` and company-specific display/job fields. Keep `profiles.username` globally unique.
3. Change upsert conflict targets for tables whose unique keys become company-scoped, including attendance, reports, task settings, employee schedules, leave settings, monthly targets and employment terms.
4. Add `company_id` to the five views' output and update the UI to filter them. The tenant-aware view draft does this while retaining `security_invoker=true`.
5. Pass `company_id` to company-scoped RPC/Edge Function calls. Legacy overloads may auto-resolve only when the user has exactly one active company; multiple memberships require explicit selection.
6. Scope Storage paths and push delivery to company membership; private signatures must remain in the private bucket.

## Baseline guard

`tests/frontend-tenant-inventory.test.mjs` locks the development-branch counts. As each UI surface is migrated, update the expected inventory and remove its legacy employee-code dependency. Several roster and employment-terms call sites now use tenant-aware server adapters when the context provider is enabled; the provider remains hard-disabled and the rest of the frontend cutover is incomplete.
