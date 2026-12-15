import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/drafts/20261207_atomic_company_bootstrap.sql.draft", import.meta.url),
  "utf8",
);
const settings=readFileSync(new URL("../supabase/drafts/20261207_company_workspace_settings.sql.draft",import.meta.url),"utf8");
const handoff=readFileSync(new URL("../supabase/drafts/20261211_platform_company_owner_handoff.sql.draft",import.meta.url),"utf8");
const endpoint = readFileSync(
  new URL("../supabase/functions/company-create/index.ts", import.meta.url),
  "utf8",
);

test("atomic workspace bootstrap draft is explicitly gated as draft-only", () => {
  assert.match(migration, /DRAFT ONLY/i);
  assert.match(migration, /begin;[\s\S]*commit;/i);
  assert.match(migration, /create or replace function public\.create_company_workspace/i);
});

test("atomic bootstrap creates company, first owner and settings in one transaction", () => {
  assert.match(migration, /insert into public\.companies/i);
  assert.match(migration, /role, status, joined_at[\s\S]*'owner', 'active'/i);
  assert.match(migration, /perform private\.insert_neutral_company_workspace_settings\(v_company\.id\)/i);
  assert.match(handoff, /perform private\.insert_neutral_company_workspace_settings\(new_company\)/i);
  assert.match(settings, /revoke all on function private\.insert_neutral_company_workspace_settings\(uuid\)\s+from public,anon,authenticated,service_role/i);
  assert.match(migration, /security definer[\s\S]*set search_path = ''/i);
});

test("atomic bootstrap is callable only by the service role", () => {
  assert.match(migration, /revoke all on function public\.create_company_workspace[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.create_company_workspace[\s\S]*to service_role/i);
  assert.match(migration, /p\.active is true[\s\S]*p\.account_status = 'active'/i);
});

test("company creation endpoint delegates writes to the atomic bootstrap RPC", () => {
  assert.match(endpoint, /TENANT_COMPANY_CREATION_ENABLED/);
  assert.match(endpoint, /auth\.getUser/);
  assert.match(endpoint, /admin\.rpc\("create_company_workspace"/);
  assert.match(endpoint, /p_user_id: authData\.user\.id/);
  assert.doesNotMatch(endpoint, /admin\.from\("companies"\)\s*\.insert/);
  assert.doesNotMatch(endpoint, /admin\.from\("company_memberships"\)\s*\.insert/);
  assert.doesNotMatch(endpoint, /admin\.from\("company_workspace_settings"\)\s*\.insert/);
  assert.doesNotMatch(endpoint, /companyCleanupError|membershipCleanupError|settingsCleanupError/);
});
