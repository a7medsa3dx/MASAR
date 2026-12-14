import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_tenant_storage_policies.sql.draft", import.meta.url), "utf8");

test("tenant Storage policy draft is un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /^begin;/im);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("global account suspension is a restrictive guard with no owner bypass", () => {
  assert.match(sql, /as restrictive[\s\S]*for all[\s\S]*p\.active = true[\s\S]*p\.account_status = 'active'/i);
  assert.doesNotMatch(sql, /is_owner\(\)\s*\)\s*;/i);
});

test("company media separates global avatars from company brand uploads", () => {
  assert.match(sql, /profiles[\s\S]*auth\.uid\(\)/i);
  assert.equal((sql.match(/name ~\*/g) || []).length, 4);
  assert.doesNotMatch(sql, /storage\.foldername\(name\)\)\[1\] = 'profiles'/i);
  assert.match(sql, /companies[\s\S]*brand[\s\S]*private\.has_company_role/i);
  assert.doesNotMatch(sql, /create policy[^;]*company media public read/i);
});

test("private chat attachments require active membership and same-company role", () => {
  assert.match(sql, /companies[\s\S]*threads[\s\S]*private\.has_active_company_membership/i);
  assert.match(sql, /private\.has_company_role[\s\S]*array\['owner','admin'\]/i);
  assert.match(sql, /exists \([\s\S]*?from public\.company_memberships m[\s\S]*?m\.user_id = \(storage\.foldername\(name\)\)\[4\]::uuid/i);
  assert.match(sql, /wallpapers/i);
});

test("private signatures are scoped by company and employee identity", () => {
  assert.match(sql, /employee-signatures[\s\S]*companies[\s\S]*employees[\s\S]*auth\.uid\(\)/i);
  assert.match(sql, /employee_signatures_company_read[\s\S]*private\.has_active_company_membership/i);
  assert.doesNotMatch(sql, /to public|to anon/i);
});

test("legacy global-owner storage policies are removed before tenant policies are installed", () => {
  assert.match(sql, /drop policy if exists employee_chat_files_read/i);
  assert.match(sql, /drop policy if exists "read employee signatures"/i);
  assert.match(sql, /drop policy if exists "company media owner and self upload"/i);
});

test("chat attachment policies validate the attachment UUID segment", () => {
  const chatSection = sql.slice(
    sql.indexOf("create policy employee_chat_files_company_insert"),
    sql.indexOf("-- EMPLOYEE SIGNATURES")
  );
  assert.equal((chatSection.match(/\[5\] ~\*/g) || []).length, 3);
  assert.equal((chatSection.match(/create policy employee_chat_files_company_(?:insert|read|delete)/g) || []).length, 3);
});

test("chat attachment read and write access follows the legacy employee-owner thread model", () => {
  const policies = [
    "employee_chat_files_company_insert",
    "employee_chat_files_company_read",
    "employee_chat_files_company_delete",
  ];
  for (const name of policies) {
    const start = sql.indexOf("create policy " + name);
    assert.ok(start >= 0, name + " exists");
    const next = sql.indexOf("create policy ", start + 14);
    const block = sql.slice(start, next < 0 ? sql.indexOf("-- EMPLOYEE SIGNATURES") : next);
    assert.match(block, /private\.has_active_company_membership\(/);
    assert.match(block, /m\.company_id = \(storage\.foldername\(name\)\)\[2\]::uuid/);
    assert.match(block, /m\.user_id = \(storage\.foldername\(name\)\)\[4\]::uuid/);
    assert.match(block, /\[4\] = \(select auth\.uid\(\)\)::text/);
    assert.match(block, /array\['owner','admin'\]/);
  }
});

test("company brand update checks the exact destination path depth", () => {
  const start = sql.indexOf("create policy company_media_company_admin_update");
  const check = sql.indexOf("with check (", start);
  const end = sql.indexOf("create policy company_media_company_admin_delete", check);
  assert.ok(start >= 0 && check > start && end > check);
  const destination = sql.slice(check, end);
  assert.match(destination, /cardinality\(storage\.foldername\(name\)\) = 3/);
});

test("profile avatar Storage paths allow image extensions only", () => {
  assert.equal(sql.split("name ~* ('^profiles/").length - 1, 4);
  assert.equal(sql.split("png|jpe?g|webp|gif").length - 1, 4);
});
