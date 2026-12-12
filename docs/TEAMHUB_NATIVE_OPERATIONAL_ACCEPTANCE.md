# Disposable native PostgreSQL operational checks

Run this **only against synthetic fixtures**. Unlike the Chromium staging smoke
(which uses an API fixture), this starts a fresh PostgreSQL 17 process and
applies repository SQL to independent attendance, report-control and
report/customer fixture databases. It does not take a database URL, and the
test child processes receive only the generated loopback connection.

On a supported platform, from the checkout as an unprivileged user:

```sh
deps="$(mktemp -d)"
npm install --prefix "$deps" --no-audit --no-fund \
  embedded-postgres@17.12.0-beta.19 pg@8.16.3
TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE="$deps/node_modules/embedded-postgres/dist/index.js" \
TEAMHUB_TEST_PG_MODULE="$deps/node_modules/pg/lib/index.js" \
  node scripts/check-operational-postgres-isolated.mjs
```

The suites verify selected-company attendance, days off and sales/target SQL
guards; reporting controls; and report/customer assignment outcomes using two
synthetic companies. The attendance rehearsal rolls back a transaction, then
restores an earlier snapshot into another database in the same disposable
cluster. It verifies both the restored rows and the restored policy's results
when read as a fixture employee. The runner removes its cluster when done.

This is **not** a production backup or a migration rehearsal against the full
schema. The snapshot uses a native same-cluster database copy, not an off-site
backup or cross-cluster restore. Managed Auth, PostgREST, Storage, deployed
Edge Functions and real employee end-to-end acceptance remain separate.
