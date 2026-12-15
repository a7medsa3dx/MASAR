# Monthly target writes: staging gate

The private SQL draft does not expose an RPC, change table grants, or connect an edit button. It needs the workspace role schema, the tenant backfill and constraints, and the task-setting helper in the tenant-aware views draft.

Before providing an application entry point, verify in **isolated staging**:

1. Confirm target table IDs/defaults, precision/scale, the per-company unique keys, employee membership constraints, and the absence of a legacy global unique month key. Compare the live schema only from an already authorized schema export; this draft did not inspect Production.
2. Inspect enabled insert, update and statement-level triggers on both target tables and dependent functions/jobs. No target-table trigger definition was found in this checkout. A real target change could affect achievement or push notifications, and PostgreSQL upserts can fire insert-side triggers. Prove any such side effects are tenant-scoped with fake data and push delivery disabled before wiring a caller.
3. Plan retirement of direct legacy target upserts and audit base-table update grants and RLS. This private function neither removes those legacy routes nor proves that a future API caller forwards an authentic actor and only the authorized company context.
4. In staging, check owner/admin writes, inactive membership rejection, same employee and month in two companies, decimal handling, and no duplicated business side effects on retries. A repeat with the same amount is a no-op in the normal sequential path, but that is not a guarantee about statement-level hooks or simultaneous inserts.

### Reviewed private write path

The separately staged `private.save_reviewed_company_monthly_target` requires
an active owner/admin, the exact selected company's Targets module, an explicit
month, and the reviewed previous amount (null means no existing target). Sales
and Commissions can both remain off. It does not clear targets or change the
existing allowed month window. The transaction uses the company lock shared
with the reviewed commission policy and close routines, rejects stale targets
and closed months, and leaves legacy policy and workspace handling unchanged.
No API role can execute it and no application route calls it. The older writer
is still private and does not acquire this lock; a future rollout must verify
that all enabled writers route through the reviewed transaction before
activation. Existing staging checks for table precision, defaults and
statement-level triggers are still required.

The matching private review function does not write or lock a target. It
returns only company ID, explicitly selected month, optional exact employee
ID, review state, and the amount as a decimal string when editable. A missing
target (`unset`) is not zero. Disabled, legacy, invalid stored values and
ineligible employee scopes return `unavailable` without an amount; a closed
month returns `closed` without its snapshot. The reviewed transaction must
still check the current amount and permissions when saving. Neither helper
has an API role grant or an application caller.

The read-only Edge adapter is separately off by default
(`TENANT_COMPANY_MONTHLY_TARGET_REVIEW_ENABLED`). It requires the paired
staging origin and a verified user bearer, forwards only an explicit
company/month/employee scope, and uses that same bearer, not a service
credential. The fixed SQL gateway delegates to the scoped review and ships
without any API execution grant. The local Auth/PostgREST rehearsal grants
execution to the authenticated role only in its disposable database. No
route can write targets or fetch legacy financial rules.

The optional personal workspace card shows a **company-level** target for
an explicitly selected month. It is separately opt-in for isolated previews
(`TEAMHUB_PERSONAL_WORKSPACE_TARGET_REVIEW_ENABLED` with personal signup
and the workspace list enabled). The card is offered only to a workspace
owner/admin and clears responses when the company, month, or bearer
changes. It formats the verified decimal string without numeric conversion.
It has no employee picker, save action, defaults, or legacy fallback.

The general administrator directory contains fields this picker does not
need. The staged private employee selector returns exact eligible, active
company membership IDs and display labels only, up to 25 at a time. It uses
the explicit reviewed month and the same effective target permission as the
individual review. Closed or unavailable months return no names; other
workspaces and roles cannot use it. No browser caller or grants were added.

The optional employee picker uses the same verified-bearer endpoint but a
distinct `list_members` request with exact month and explicit cursor. Its
Edge flag (`TENANT_COMPANY_TARGET_REVIEW_MEMBERS_ENABLED`) and personal
preview UI flag (`TEAMHUB_PERSONAL_WORKSPACE_EMPLOYEE_TARGET_REVIEW_ENABLED`)
are off by default. Its SQL gateway ships with no grants. The preview UI
accepts only known choices from this list, clears old choices/results when
scope changes, and has no save action.

The save transport is separate from read-only review and remains off behind
`TENANT_COMPANY_MONTHLY_TARGET_SAVE_ENABLED` and the paired staging origin.
It accepts only the exact company, month, optional employee, reviewed old
amount, proposed decimal amount, and explicit confirmation. It forwards
the signed-in caller's bearer, not a service credential. The SQL gateway
has no grants and rechecks scope and period through the private writer,
then verifies the persisted value in the same transaction. A stale or
closed review must be refreshed; a lost reply is unconfirmed, not safe to
retry automatically. There is no browser save button in this stage.

The isolated preview can opt in to the save UI separately, using
`TEAMHUB_PERSONAL_WORKSPACE_TARGET_SAVE_ENABLED` together with the workspace
review flags. The owner/admin first loads a target, then reviews the exact
company, month, optional employee, and old/new values before a second
explicit confirmation. Switching selection or session drops pending review
state. An unconfirmed reply or stale period clears the previous review and
requires a fresh read; there is no automatic retry. This is not a release
approval or a hosted activation.

Confirmed changes through this new save gateway append one private audit
row with the company, month, optional employee, authenticated actor,
timestamp and exact old/new amounts. A no-op, stale request or closed
month adds no entry. If the audit insert fails, the save is rolled back.
The audit ships without API access or a read UI, and rewrite/truncate
operations are rejected. It does not publish or backfill legacy records.
