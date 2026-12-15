# Employee pending sale request: remaining rollout checks

Current development work covers sale-request history and the draft
company-specific application catalog. The default-off
`TEAMHUB_EMPLOYEE_SALE_APPLICATION_CATALOG_ENABLED` Today panel previews
only that catalog with the current verified member and selected company.
It rejects out-of-scope or oversized results and does not fall back to
global or report apps. The application list, category list and final
preflight each require Sales to be enabled for the selected company.
Apply the staged enabled-module schema before previewing these reads. Neither surface can submit a sale request.
No request, sale, execution, approval, or commission changes occur.
The RPC still has no execute grant in the draft; a reviewed isolated
grant and synthetic company mappings are required for real staging.

The old form sends `employee_sale_requests.application` as a label with
`sale_date`, `sale_type`, amount and customer contact. It sets `pending`
and leaves review fields empty. The checkout does not establish the real
column types/defaults, insert triggers, or whether legacy approvals map
application labels and customer data inside the selected company.

Before adding a caller, in isolated staging only:

1. Run `supabase/checks/employee_sale_request_schema_preflight.sql` for
   metadata only. A missing column, unexpected table kind, disabled RLS,
   or a user-defined INSERT trigger/rule requires review; the count is
   not a statement that the schema or hooks are safe.
2. Compare date and money precision, ID generation, required columns,
   and the accepted `Plus` / `Triple Zero` shapes. Review both row- and
   statement-level hooks, notification and approval routines. Verify that
   a pending insert cannot create a ledger/execution record.
3. Verify approved labels map to the existing company-specific application
   IDs. Seed the empty catalog only from confirmed mappings; do not copy
   the report catalog, the global client list, or a different company's values.
4. Prove per-employee and per-company scope on synthetic rows, then prepare
   a pending-only endpoint with explicit Auth identity and duplicate-safe
   receipts. Do not enable or reuse the old manager approve call as part
   of submission.

## Company-defined sale types

The separate draft `20261213_company_sale_type_identity.sql.draft` adds an
optional identity for future company-defined sale categories. The existing
application catalog identifies which application was used; it is not a sale
category or a commission schedule. New companies start with no categories
or rates. Existing ledger rows retain their historical text and amounts;
no category IDs are inferred. A new ledger identity must belong to the same
company, and existing client/service table grants cannot assign it directly.
An inactive category remains linked to history but is not available to a
future writer. This does not open submission, approval, or commissions.
The older submission draft's fixed type labels and legacy table-hook
verification are still separate rollout blockers.

The default-off `company-sale-type-editor` service lists, creates, renames,
and retires categories for the selected company when Sales is enabled and
the caller is a verified owner/admin. Renaming or retiring requires the
current revision. The category ID and code do not change. The SQL records
changes separately, and grants execute only to the service role. In an
isolated preview, review the SQL and set the verified staging origin plus
`TENANT_COMPANY_SALE_TYPE_EDITOR_ENABLED=true` only for a specific test.
No sale write or commission policy calls it.

The isolated personal-workspace settings screen is also default off. Its
preview build requires personal signup, workspace list, and
`TEAMHUB_PERSONAL_WORKSPACE_SALE_TYPES_ENABLED=true` in addition to the
independent service flag. The owner/admin explicitly selects a company and
confirms each create, rename, or retirement; stale or unconfirmed changes
require refreshing the catalog. The screen does not enable sale posting.

The default-off `company-pending-sale-terms` endpoint is a no-write preview,
not a sale submission or authorization receipt. It verifies active employee
membership, enabled Sales, the exact company-allowlisted application UUID and
an optional current sale type UUID belonging to that company. No type is
imputed when omitted. No amount, customer information, contact, commission
or approval input is accepted. The preview flag is
`TENANT_COMPANY_PENDING_SALE_TERMS_ENABLED` on the verified isolated origin.
A future writer must repeat this check inside the same transaction as the
pending insert. The existing request table and hooks still require an
independent staged schema review; no parallel request queue is introduced.

The separately gated Today-screen preflight
(`TEAMHUB_EMPLOYEE_SALE_TERMS_PREVIEW_ENABLED` plus the approved application
catalog flag) asks the employee to check the selected UUID explicitly.
It discards previous confirmations on selection or workspace changes and
shows only the currently approved application's label. With the separate
`TEAMHUB_EMPLOYEE_SALE_CATEGORIES_ENABLED` flag and a fixture-only RPC
grant, the catalog lists only the current company's active categories.
The choice stays optional and is never inferred. The staged SQL does not
grant app access by default. This controls no amount, customer, request or
approval data, and does not enable submission.

## Verified locally vs. still required for writing

The disposable Auth/PostgREST rehearsal checks the actual employee
catalogs and preflight handler: one synthetic member can read its
company's approved app and active category, can omit the category,
and receives denial for another company's choices, a retired category
or disabled Sales. The fixture verifies that neither requests nor ledger
rows are written. The read grants exist only inside the fixture.

The historical schema-only reference covers approval logic, constraints
and the absence of non-internal hooks at the time it was taken. It does
not provide the complete target table definition and verified INSERT
behavior for the isolated rollout candidate. Before adding a writer,
obtain a matching schema-only definition and verify the hooks/dependencies
on that isolated candidate. Do not infer any missing default or use the
live employee database for this rehearsal.

## Reconciled Codex decision drafts

- `df85e5a` / `831d37b` add an isolated pending submission receipt;
  `ff424c8` also persists the exact approved application ID. Do not
  cherry-pick their complete writers onto this branch: the current
  development path already uses `private.lock_company_pending_sale_terms`
  for the current app and optional company category. The Codex writer
  still accepts only legacy Plus/Triple Zero labels and does not repeat
  the current sales/module and optional company-category contract. Before
  adapting any pending writer, verify the exact isolated table shape,
  stable request/category columns, defaults, and installed hooks.
- `b2bac71` / `bddab38` contributed the company-scoped row-lock approach
  for rejection. `20261213_reviewed_company_sale_request_rejection.sql.draft`
  adapts that approach to a private, ungranted helper for active
  owner/admin and enabled Sales in a non-legacy company. It requires
  the reviewed version of an undecided pending request and does not send
  notifications. An already-decided or uncertain request requires fresh
  review rather than a blind retry. The isolated test rejects unexpected
  UPDATE triggers/rules and foreign-key cascades affecting decision fields.
  It does not attest to the live catalog. A future read must show the
  exact revision; before a caller or grants, verify the target catalog
  and review domains, checks, computed fields, index expressions and their
  dependencies for write side effects.
- `770ca8f` is not included. Approval, matching customers, sales/execution
  writes and commissions remain separate, disabled work. The old
  company's commission rules do not become defaults for anyone else.

The ungranted `20261213_reviewed_company_sale_request_gateway.sql.draft`
adds a separately scoped review of one request. It returns only company ID,
request ID, date, amount, status and precise revision; no customer contact.
The staged `company-sale-request-review` Edge Function requires the
explicit standalone `TENANT_COMPANY_SALE_REQUEST_REVIEW_ENABLED=true`
flag and the exact verified isolated origin. It derives the actor from Auth
and requires verified MFA when enrolled. A failed or unconfirmed decision
is not retried automatically. Test-only fixtures invoke the exact SQL;
they don't enable the Edge Function or install real app grants. The
manager queue has a separate default-off review/confirm button.

### Pending insert compatibility gate

Run `supabase/checks/employee_sale_request_pending_write_compatibility.sql`
on the **isolated rollout candidate**, before adding or enabling a pending
writer. It returns a catalog fingerprint and metadata, not definitions or
sale records. Match the exact ID and date/amount columns, request primary
key, stable application reference and tenant composite category reference.
An old non-null `sale_type`, missing stable columns, missing defaults for
unprovided required columns, or an active INSERT hook blocks progression.
The check reports existing insert privileges for later review; it does not
change legacy grants. Defaults, constraints, direct rule/trigger definitions
and the immediate trigger body are represented by digests. This is a drift
signal, not a proof of transitive dependency safety or tenant access.

Even `requires_isolated_insert_rehearsal` is not a green light. Review
legacy checks that mention `sale_type`, and rehearse actual inserts with
and without an optional category and each supported contact combination.
Verify permissions on the new identities and that inserting pending creates
no customer, execution, commission or sale. Do not use a legacy label as a
placeholder for another company. No writer, ownership change, constraint
change, grant, or historical backfill is included in this step.

`20261213_pending_sale_request_identities.sql.draft` is an additive,
unapplied identity step after the tenant backfill and company category
catalog. It refuses an unexpected table or primary key out of hand. Old
rows and old inserts retain their original labels and have neither
identity assigned. A later restricted writer may fill the stable
application UUID and optionally the category UUID on insert; these are
not reassignable. The category FK is paired with the company ID.
The global application FK only preserves stable history; the future
writer must recheck the exact active company allowlist and category
within the insert transaction. The new guard denies assigning these
identities via old browser/service table grants without changing the grants.

The compatibility probe still blocks an active INSERT hook, including this
new guard until its exact tested definition is recognized for the target
catalog. Review which roles can invoke a future writer, all other hooks
and any strict legacy type requirements first. The isolated identity test
left the legacy `sale_type` NOT NULL/check intact. It proves the new category
**ID** is optional; it does not prove that a new company can submit without
a legacy text label, and does not register or approve any sale.

The private `20261213_submit_reviewed_company_pending_sale_request.sql.draft`
rehearses pending-only insertion against a sealed isolated catalog. It
installs **no seal, public RPC, or execute grants**. The fixture authorizes
only its disposable catalog. Future review must attest the exact target
catalog, grants and transitive dependencies separately, with DDL quiescent.
It rejects strict legacy text and any unexpected enabled INSERT hook,
including drift in the identity guard body; the deliberate exact guard is
the only supported hook. A new request never uses an old type as a
placeholder. The routine locks and validates the live-in-transaction test
company's application allowlist and optional category, parses contacts
conservatively without default country or commission policy, and binds
retries to company, employee, client submission UUID and payload. It only
records one pending request and the private receipt. No customer, sale,
execution, approval, notification, or commission is created. It must stay
off until the scoped lists support these UUID-bearing rows and the complete
isolated app exercise passes.


The default-off `TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED` routes
the existing employee history and manager queue to parallel read models.
The two new SQL routines are ungranted. Their minimal company-scoped
projection retains the legacy Plus/Triple Zero label for old rows,
shows a company category when selected, or shows “No category”.
The category comes from the exact company/category pair, including retired
categories for history; it does not look up contacts or a global offer.
The employee sees only their own date/classification/status; the manager
keeps the existing authorised entries and request amount. Scope or read
failure never falls back to a legacy query in v2. This changes neither
submitted data nor the existing read routes when the flag is off.

The isolated `company-employee-pending-sale-submit` gateway is off unless
**both** `TENANT_COMPANY_PENDING_SALE_SUBMIT_ENABLED` and
`TENANT_COMPANY_SALE_REQUEST_LISTS_V2_READY` are true and the verified
preview's exact origin matches. The SQL catalog seal is still independently
required. The HTTP request carries company, submission, and application UUIDs,
nullable category UUID, sale date, decimal-string amount, nullable phone,
WhatsApp handle, customer name and note, and explicit confirmation. The
server obtains the employee from the verified session and enforces MFA
when enrolled. The acknowledgement carries only company, employee,
submission and request IDs plus a replay flag. It never echoes contact,
free-text input or database errors. An uncertain response does not mean
the request failed; any later explicit retry must retain the same
submission ID and exact input until the outcome is reconciled.
The SQL service adapter is ungranted, the fixture executes it locally,
and the employee Today form is wired but off by default. The separate
`TEAMHUB_EMPLOYEE_PENDING_SALE_SUBMIT_ENABLED` client flag requires
the existing application/terms preview, employee history, and v2 list
flags, and a current verified app and optional category choice. A confirmed
receipt refreshes the open history for the exact actor/company only. After
an uncertain response, the tab keeps only the same opaque attempt UUID
under that actor/company; customer fields remain in memory only and are
not restored after reload. The employee must explicitly re-enter the same
details before another check, and a successful matched receipt is the
only operation that clears the stored attempt. The fixture uses mock
transport; the hosted app, database seal, and access grants are unchanged.

### Exact customer candidate before approval

The older Codex `770ca8f` draft rewrote Egyptian national aliases for all
companies, accepted a match on one of two fields, and could update or create
a customer, sale and execution in one call. Do not apply it wholesale.
The current private `20261213_reviewed_pending_sale_customer_match.sql.draft`
instead reviews one pending UUID-backed request at its exact revision.
Only an active Sales owner/admin can ask, and only after checking the
request's actual company, active employee and still-approved application.
It verifies the real scoped unique index keys/predicates, not just names,
and flags unexpected global uniqueness. It does not retire old keys.

The read returns one candidate UUID in the exact company only when all
provided supported contact fields agree. A national-format phone, a
partial/conflicting match, or unsupported contact needs review; there
is no national dialing inference or historical remap. The fixture uses
two synthetic companies with the same contacts. It does not approve,
create, link, update or send anything. Future approval must re-evaluate
against current records under locks, independently verify normalization
and all other writers on the isolated target, preserve company policies,
and prove scoped sale/execution effects before any grant.
