import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(
  new URL("../supabase/drafts/20261207_last_active_company_owner_guard.sql.draft", import.meta.url),
  "utf8",
);

test("last-owner guard remains an unapplied transactional draft", () => {
  assert.match(sql, /DRAFT ONLY/i);
  assert.match(sql, /begin;[\s\S]*commit;/i);
});

test("last active owner cannot be deleted, suspended, demoted, or transferred", () => {
  assert.match(sql, /old\.role <> 'owner'[\s\S]*old\.status <> 'active'/i);
  assert.match(sql, /new\.company_id = old\.company_id[\s\S]*new\.role = 'owner'[\s\S]*new\.status = 'active'/i);
  assert.match(sql, /m\.role = 'owner'[\s\S]*m\.status = 'active'/i);
  assert.match(sql, /A company must retain at least one active owner/);
  assert.match(sql, /before update or delete on public\.company_memberships/i);
});

test("concurrent owner changes are serialized by locking the company row", () => {
  assert.match(sql, /from public\.companies c[\s\S]*where c\.id = old\.company_id[\s\S]*for update/i);
  assert.match(sql, /security definer[\s\S]*set search_path = ''/i);
  assert.match(sql, /revoke all on function private\.guard_last_active_company_owner\(\)[\s\S]*from public, anon, authenticated/i);
});
