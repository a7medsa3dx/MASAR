# Company suspend and resume: draft only

The platform registry remains read-only. Do not run the lifecycle SQL draft on
a connected Supabase project. No RPC, UI action, API role grant, or company
creation path is enabled by this work.

The draft allows a trusted database-owner fixture to request only
`active → suspended` or `suspended → active`. The actor must have an active
profile and a separate active platform-admin record. The draft locks both
authorization rows, then locks the target company and checks the expected
status and revision. That revision prevents a stale request from succeeding
even after the status cycles. The company and append-only audit are updated in
one transaction; the audit stores only workspace ID, actor ID, revision,
transition and time. There is no cascade to profiles or memberships. The
audit is not immutable against database ownership or DDL; use independently
controlled retention if that property is required.

## Required before any activation

- **Context is not revocation.** `company-context` filters out inactive
  companies on a fresh request. That does not clear existing views, requests,
  or subscriptions. Decide which operations already in flight may finish,
  then verify the chosen boundary with two simultaneous sessions, a suspended
  workspace, and an unaffected second workspace.
- **Enforce the state server-side.** Verify tenant RLS, direct reads and writes,
  security-definer calls, service-role Edge Functions, and queued jobs respect
  company state. An already-issued authentication token must still let the
  same employee use an unrelated active company. Don't use global logout or
  profile deactivation in place of per-company enforcement.
- **Check already-open channels.** Verify existing Realtime subscriptions,
  temporary media access, retained screens, service worker and offline
  recovery. The source still includes legacy Realtime subscriptions and a
  navigation cache; the status mutation alone is not proof of safe suspension.
  Confirm on an isolated backend that newly prohibited data can't be retrieved
  and outdated data is cleared from the displayed workspace on reconnect.
- **Separate privileged provisioning.** Today `company-create` uses a
  self-service bootstrap that assigns an initial owner. Don't reuse it to
  grant the platform operator membership. Privileged creation needs a
  separately verified company-owner handoff. A future lifecycle write route
  requires independently verified platform identity and fresh MFA, never a
  browser-supplied actor. Review any privileges and audit retention separately.

Until all gates pass, keep lifecycle writes unexposed. Use only synthetic
fixtures for SQL at this stage:

```sh
node scripts/check-company-platform-lifecycle-local.mjs
```

## Deferred initial-owner handoff

The separate `20261211_platform_company_owner_handoff.sql.draft` models a
24-hour offer for a selected, existing verified identity. Issuing offers does
not create workspaces, memberships, accounts or emails. On explicit acceptance
by that exact active identity, it rechecks both accounts and atomically creates
the company, conservative settings, and one owner membership. It records issuer,
recipient, acceptance time and company ID in the private handoff row. The
platform operator receives no company membership. The self-service workflow
and regular staff invitation flow are unchanged.

Before exposing this, define recipient selection and an authenticated review
screen showing the exact workspace, issuer and role; require step-up for
issue/accept, derive actors from verified sessions, and design cancel/resend,
request rate limits, audit retention, and reconciliation of concurrent slug
claims. Verify the mapping between Auth and profile email on isolated Supabase.
The draft uses a lock and one-time acceptance but does not reserve slugs on issue
and does not deliver an invitation. All functions are security invoker with no
API-role grant. The separate owner handoff can be exercised only in fixtures:

```sh
node scripts/check-company-platform-owner-handoff-local.mjs
```
