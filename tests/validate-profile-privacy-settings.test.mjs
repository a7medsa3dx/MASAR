import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/profile-privacy-settings/index.ts", import.meta.url), "utf8");

test("privacy settings endpoint authenticates and updates only the current identity", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /\.eq\("id", authData\.user\.id\)/);
  assert.match(source, /\.eq\("account_status", "active"\)/);
  assert.match(source, /\.eq\("active", true\)/);
});

test("privacy fields are allowlisted and enum values are validated", () => {
  assert.match(source, /ALLOWED_FIELDS = new Set\(\["discoverable", "headline", "profile_visibility", "connection_policy"\]\)/);
  assert.match(source, /VISIBILITY_VALUES = new Set\(\["private", "company", "connections", "public"\]\)/);
  assert.match(source, /CONNECTION_POLICIES = new Set\(\["nobody", "company_only", "any_teamhub_user"\]\)/);
  assert.match(source, /body\.headline\.trim\(\)\.length > 160/);
});

test("privacy settings endpoint cannot change identity, role, account state or company employment", () => {
  assert.doesNotMatch(source, /ALLOWED_FIELDS[^\n]*(username|role|account_status|employee_code|company_id)/);
  assert.match(source, /"Cache-Control": "no-store"/);
});

test("social mutation endpoint is disabled by default until tenant cutover is approved", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_PROFILE_PRIVACY_ENABLED"\) !== "true"/);
  assert.match(source, /code: "PROFILE_PRIVACY_NOT_ENABLED"/);
  assert.ok(source.indexOf("TENANT_PROFILE_PRIVACY_ENABLED") < source.indexOf("createClient("));
});

test("only the exact read action selects current privacy settings without an update", () => {
  assert.match(source, /const readOnly = keys\.length === 1 && body\.action === "read"/);
  assert.match(source, /readOnly \? profiles\.select\("discoverable, headline, profile_visibility, connection_policy"\) : profiles\s*\.update/);
  assert.match(source, /await query\s*\.eq\("id", authData\.user\.id\)\s*\.eq\("active", true\)\s*\.eq\("account_status", "active"\)/);
});
