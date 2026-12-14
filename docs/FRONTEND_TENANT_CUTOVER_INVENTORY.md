# TEAMHUB PRO — Legacy Frontend Tenant Cutover Inventory

Status: read-only inventory and migration planning. No live Supabase objects or records were changed.

## Measured callsite baseline

The current `index.html` is scanned by `platform/frontend-resource-inventory.mjs` and verified in CI:

- 268 static Supabase `.from(...)` callsites.
- 53 distinct `.from(...)` resources: 50 data tables/views and 3 Storage buckets.
- 9 distinct RPC functions.
- 7 distinct Edge Function endpoints.

The counts are a source-code baseline, not proof that these paths are tenant-safe. The UI must not be treated as an authorization boundary.

## Resource domains

The authoritative machine-readable map is `platform/frontend-resource-inventory.mjs`. Every discovered static resource, RPC and Edge Function must belong to exactly one migration domain; CI fails when a new resource is added without classification.

| Domain | Resources covered | Migration concern |
|---|---|---|
| Identity and company | `profiles`, `company_settings`, `app_settings`; employee login, avatar update, account update | Separate global identity from company membership; preserve existing profile UUIDs and login behavior |
| HR, attendance and employment | attendance, days off, leave settings, work schedules, employment terms/acknowledgements/responses, deductions and notifications, attendance/report deduction settings, employee signatures | Every row must resolve to one company; preserve attendance triggers, leave limits, employment acknowledgements and signature privacy |
| Sales, customers and reporting | sales transactions, monthly performance and targets, daily reports, campaigns, customer assignments and intake, master customers/apps, execution records, identity conflicts, sale requests, report deferrals/exemptions and owner overview | Tenant-scope all joins and aggregates; prevent customer, sales, target and report leakage |
| Communications and notifications | employee smart messages/deliveries, manager alerts, employee chat preferences/messages/reactions, push subscriptions, notes, note audiences/reactions/replies | Preserve legacy owner/employee thread behavior; enforce sender, recipient, audience, parent-row and push tenant scope |
| Workspace customization | application types, task settings, custom sections, custom fields and custom records | Configuration and custom data must belong to the selected workspace |
| Storage assets | `company-media`, `employee-chat-files`, `employee-signatures` | Keep private signatures private; validate company ownership and membership on object paths and signed URLs |


## Per-resource ownership classification

The frontend inventory now assigns each discovered resource an explicit ownership class in `FRONTEND_RESOURCE_OWNERSHIP` / `classifyFrontendResource()`:

| Class | Resources | Cutover rule |
|---|---|---|
| Global identity | `profiles` | Do not attach a company filter mechanically; split global identity from membership-owned employee fields |
| Platform configuration | `app_settings` | Keep platform-level unless a separate company override is explicitly designed |
| Shared catalog | `application_types` | Shared reference data; it is not a source of tenant ownership |
| Legacy singleton | `company_settings` | Compatibility-only singleton; migrate values to workspace settings before multi-company activation |
| Tenant-owned data | Remaining operational tables and views | Require trusted active-company authorization, tenant-aware RLS, and same-company parent/child constraints |
| Tenant public storage | `company-media` | Public reads only for deliberately public assets; writes and object paths remain company/membership validated |
| Tenant private storage | `employee-chat-files`, `employee-signatures` | Keep private; authorize downloads against active membership and the relevant conversation or signature owner |

CI verifies that every one of the 53 statically discovered resources has a class and that global identity, legacy singleton, shared catalog and private storage exceptions cannot silently fall into the generic tenant-owned class. These classifications are migration metadata only: they do not change any of the 268 frontend queries or provide authorization.


## Employee-code frontend cutover inventory

The legacy `index.html` contains **60 literal `employee_code` occurrences across 53 source lines**. CI now scans and classifies all occurrences, failing if a new usage appears without a migration category.

| Category | Occurrences | Migration treatment |
|---|---:|---|
| Employee directory and display | 41 | Replace profile-level employee-code reads/sorts with the selected membership projection; preserve per-company employee codes |
| Username compatibility | 11 | Remove legacy employee-code fallbacks only after stable global Auth identity is established for every account |
| Input and lookup | 3 | Keep employee-code input and lookup company-scoped; validate uniqueness within the selected company |
| Attendance and reporting | 5 | Resolve employee code through the same-company membership while retaining existing attendance/report semantics |

The new `platform/company-employee-projection.mjs` keeps global profile identity (`id`, `username`, personal name and avatar) separate from selected-company employment (`company_id`, role, employee code, display name and job title). It rejects identity/company mismatches and inconsistent membership employee codes, and it deliberately does not fall back to legacy global employee-code or job-title fields.

This projection is a tested read-model contract only. The 60 legacy frontend usages have **not** been migrated yet; the legacy UI still depends on the current profile shape until the approved membership schema and server endpoints are ready. The new `platform/company-directory.mjs` defines a privacy-limited directory read model: it includes only active memberships in the resolved company, requires an active global account, deduplicates users, sources employee code/display name/job title from the membership, and omits legacy profile employment fields. It is not an endpoint and does not authorize reads; the future server route must authenticate the bearer token, resolve the actor server-side, and constrain both membership and profile queries to that company.

## RPC and Edge Function cutover

RPC inventory is explicit in `FRONTEND_RPC_DOMAINS`; Edge Function inventory is explicit in `FRONTEND_EDGE_DOMAINS`. Each function needs a caller/role/tenant matrix and server-side authorization review. Do not mass-revoke grants or change SECURITY DEFINER behavior without individual caller and regression analysis.

## Company session response contract

The company-context endpoint returns HTTP 409 with `COMPANY_SELECTION_REQUIRED` when a user has multiple active memberships. Supabase JS exposes a non-2xx function response through both `result.error` and the JSON body in `result.data`. The frontend adapter now recognizes this specific response as a valid selection state before treating non-2xx responses as failures. Company IDs offered by the server are revalidated by the endpoint when selected.

## Compatibility and activation gate

- `platform/company-session-runtime.mjs` observes Supabase Auth and resolves company context only through the authenticated Edge Function.
- `platform/legacy-app-company-session.mjs` is an opt-in compatibility bridge. It is disabled by default and does not rewrite legacy `APP.profile`, roles, employee codes or existing data calls.
- The bridge is not activated in `index.html`. The current live Supabase schema does not yet have the complete tenant migration and the Edge Function is not deployed to production.
- Do not enable the bridge until the approved schema/RLS migrations, Edge Function deployment, existing-account backfill, and staging regression tests are complete.

## Next migration work

1. Finish per-table ownership mapping for the 50 data resources and all foreign-key chains.
2. Map each of the 9 RPCs and 7 Edge Functions to trusted actor/role checks, side effects, grants and rollback.
3. Implement server-side company scope in read/write paths in small compatibility-preserving batches.
4. Validate RLS, Storage and Realtime isolation with at least two synthetic companies.
5. Only then wire the company switcher into the legacy UI behind a disabled-by-default release flag.

All database changes remain subject to the explicit approval gate. Merge and production deployment are separate approval steps.
