import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_tenant_composite_foreign_keys.sql.draft", import.meta.url), "utf8");

test("composite tenant FK draft is explicit, additive and not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /^begin;/im);
  assert.match(sql.trimEnd(), /commit;$/i);
  assert.doesNotMatch(sql, /drop\s+(table|column|constraint)|truncate\s+|delete\s+from/i);
});

test("draft scopes the exact 52 operational tables and expects 90 reviewed links", () => {
  assert.match(sql, /v_expected integer := 90/);
  assert.match(sql, /v_processed <> v_expected/);
  assert.match(sql, /child\.relname = any\(v_tables\)/i);
  assert.match(sql, /parent\.relname = any\(v_tables\)/i);
});

test("identity foreign keys become same-company membership references", () => {
  assert.match(sql, /parent_table = 'profiles'/i);
  assert.match(sql, /parent_table = 'users'/i);
  assert.match(sql, /references public\.company_memberships \(company_id, user_id\)/i);
  assert.match(sql, /Unsupported composite identity FK/i);
});

test("operational parent-child references include company_id on both sides", () => {
  assert.match(sql, /create unique index if not exists[\s\S]*\(company_id, %s\)/i);
  assert.match(sql, /foreign key \(company_id, %s\) references public\.%I \(company_id, %s\)/i);
  assert.match(sql, /not valid/i);
  assert.match(sql, /validate constraint/i);
});

test("the three global application type links are deliberately excluded", () => {
  assert.match(sql, /application_types links intentionally remain global catalog references/i);
  assert.doesNotMatch(sql, /parent\.relname = 'application_types'/i);
});
