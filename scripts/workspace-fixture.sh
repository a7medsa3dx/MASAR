#!/usr/bin/env bash
set -eu
# Only feed a newly created disposable container. No remote connection string.
cd "$(dirname "$0")/.."
for sql in scripts/workspace-fixture.sql supabase/drafts/{20261205_workspace_membership_foundation,20261207_company_workspace_settings,20261205_workspace_membership_rls,20261207_company_teams_foundation,20261207_atomic_company_bootstrap,20261212_company_enabled_modules,20261212_workspace_setup,20261212_workspace_forms,20261212_workspace_storage}.sql.draft; do
 docker exec -i "${1:?fixture container}" psql -X -v ON_ERROR_STOP=1 -U postgres < "$sql"
done
