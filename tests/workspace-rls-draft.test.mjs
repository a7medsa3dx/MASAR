import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261205_workspace_membership_rls.sql.draft", import.meta.url), "utf8");

test("RLS helper functions are SECURITY DEFINER with an empty search_path and row security off", () => {
  assert.equal((sql.match(/security definer/gi) || []).length, 2);
  assert.equal((sql.match(/set search_path = ''/gi) || []).length, 2);
  assert.equal((sql.match(/set row_security = off/gi) || []).length, 2);
});

test("RLS helper execution is denied to PUBLIC and anon, and granted only to authenticated", () => {
  assert.match(sql, /revoke all on function private\.has_active_company_membership\(uuid\) from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function private\.has_company_role\(uuid, text\[\]\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function private\.has_active_company_membership\(uuid\) to authenticated/i);
  assert.match(sql, /grant execute on function private\.has_company_role\(uuid, text\[\]\) to authenticated/i);
});

test("workspace API grants are explicitly read-only for authenticated users", () => {
  assert.match(sql, /revoke all on public\.companies, public\.company_memberships, public\.company_workspace_settings from public, anon, authenticated/i);
  assert.match(sql, /grant select on public\.companies, public\.company_memberships, public\.company_workspace_settings to authenticated/i);
  assert.match(sql, /grant usage on schema private to authenticated/i);
});

test("company reads require active membership and membership mutations have no client policies", () => {
  assert.equal((sql.match(/c\.status = 'active'/gi) || []).length, 2);
  assert.match(sql, /using \(private\.has_active_company_membership\(id\)\)/i);
  assert.match(sql, /company_workspace_settings_select_active_members[\s\S]*?using \(private\.has_active_company_membership\(company_id\)\)/i);
  assert.match(sql, /user_id = \(select auth\.uid\(\)\) and private\.has_active_company_membership\(company_id\)/i);
  assert.match(sql, /private\.has_company_role\(company_id, array\['owner','admin'\]/i);
  assert.match(sql, /private\.has_company_role\(company_id, array\['manager'\]/i);
  assert.doesNotMatch(sql, /for (insert|update|delete)/i);
});

test("RLS policy draft is transactional and explicitly not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
