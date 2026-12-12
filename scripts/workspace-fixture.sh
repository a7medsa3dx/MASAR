#!/usr/bin/env bash
set -eu
# Only feed a newly created disposable container. No remote connection string.
cd "$(dirname "$0")/.."
db=${1:?fixture container}
mode=${2:-mock-storage}
load() {
 docker exec -i "$db" psql -X -v ON_ERROR_STOP=1 -U postgres
}

case "$mode" in
 mock-storage) load < scripts/workspace-fixture.sql ;;
 storage-bootstrap) sed '/^-- Minimal Storage/,$d' scripts/workspace-fixture.sql | load; exit ;;
 real-storage) ;; # Run after Storage has installed its managed tables in this database.
 *) printf '%s\n' "Expected mock-storage, storage-bootstrap or real-storage" >&2; exit 2 ;;
esac

for sql in supabase/drafts/{20261205_workspace_membership_foundation,20261207_company_workspace_settings,20261205_workspace_membership_rls,20261207_company_teams_foundation,20261207_atomic_company_bootstrap,20261212_company_enabled_modules,20261212_workspace_setup,20261212_workspace_forms,20261212_workspace_storage}.sql.draft; do
 load < "$sql"
done

# Match the privileges supplied by the isolated Supabase services. The tenant
# policy checks the active profile as the user making the Storage request.
if [ "$mode" = mock-storage ]; then
 load <<'SQL'
create function storage.foldername(path text) returns text[] language sql immutable
 return (string_to_array(path,'/'))[1:cardinality(string_to_array(path,'/'))-1];
SQL
fi
load <<'SQL'
grant select on public.profiles to authenticated,service_role;
grant usage on schema storage to anon,authenticated,service_role;
grant select on storage.buckets to anon,authenticated,service_role;
grant select,insert,update,delete on storage.objects to authenticated,service_role;
grant service_role to api;
alter role service_role bypassrls;
-- Synthetic profile and bucket prerequisites for composing the existing social policy.
alter table public.profiles add column if not exists username text;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('teamhub-profile-post-images','teamhub-profile-post-images',false,5242880,array['image/jpeg','image/png','image/webp']);
SQL
load < supabase/drafts/20261206_tenant_storage_policies.sql.draft

for sql in supabase/drafts/{20261207_global_discovery_privacy,20261211_profile_text_posts_foundation,20261211_profile_post_images_foundation}.sql.draft; do
 load < "$sql"
done
