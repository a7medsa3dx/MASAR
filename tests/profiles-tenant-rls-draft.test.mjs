import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_profiles_tenant_rls.sql.draft", import.meta.url), "utf8");

test("profile RLS draft removes all three known legacy global-owner policies", () => {
  assert.match(sql, /drop policy if exists "Owner manages profiles"/i);
  assert.match(sql, /drop policy if exists "Read own profile or owner reads all"/i);
  assert.match(sql, /drop policy if exists "active_account_required"/i);
});

test("profile reads are self-only or delegated to active same-company owner/admin membership", () => {
  assert.match(sql, /id = \(select auth\.uid\(\)\) and account_status = 'active'/i);
  assert.match(sql, /target_membership\.user_id = profiles\.id/i);
  assert.match(sql, /target_membership\.status = 'active'/i);
  assert.match(sql, /private\.has_company_role\([\s\S]*array\['owner','admin','manager'\]/i);
});

test("profile table privileges are read-only for browser roles", () => {
  assert.match(sql, /revoke insert, update, delete on public\.profiles from public, anon, authenticated/i);
  assert.match(sql, /grant select on public\.profiles to authenticated/i);
});

test("profile RLS draft intentionally grants no direct client write policies", () => {
  assert.doesNotMatch(sql, /create policy[\s\S]*for (insert|update|delete)/i);
  assert.match(sql, /NO client INSERT\/UPDATE\/DELETE policies/i);
});

test("profile RLS draft is transactional and explicitly not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
