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
