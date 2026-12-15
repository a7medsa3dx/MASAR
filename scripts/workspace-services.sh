#!/usr/bin/env bash
set -eu
db=${1:?fixture container}
net=${2:?isolated docker network}
secret=temporary-workspace-fixture-signing-key-123456
docker exec "$db" createdb -U postgres fixtureauth
docker exec "$db" psql -U postgres -d fixtureauth -c 'create schema auth; alter database fixtureauth set search_path to auth,public'
docker run -d --name "$db-auth" --network "$net" -p 127.0.0.1:19999:9999 \
 -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://127.0.0.1:19999 \
 -e GOTRUE_SITE_URL=http://127.0.0.1:19999 -e GOTRUE_DB_DRIVER=postgres \
 -e GOTRUE_DB_DATABASE_URL="postgres://postgres:fixture@$db:5432/fixtureauth?sslmode=disable" \
 -e GOTRUE_JWT_SECRET="$secret" -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
 -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true supabase/gotrue:v2.185.0
docker run -d --name "$db-rest" --network "$net" -p 127.0.0.1:13000:3000 \
 -e PGRST_DB_URI="postgres://api:fixture@$db:5432/postgres" -e PGRST_DB_ANON_ROLE=anon \
 -e PGRST_JWT_SECRET="$secret" postgrest/postgrest:v12.2.12
