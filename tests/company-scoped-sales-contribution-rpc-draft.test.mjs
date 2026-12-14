import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_company_scoped_sales_contribution_rpc.sql.draft", import.meta.url), "utf8");

test("sales contribution requires selected-company active employee membership", () => {
  assert.match(sql, /private\.has_active_company_membership\(p_company_id\)/i);
  assert.match(sql, /m\.company_id = p_company_id/i);
  assert.match(sql, /m\.user_id = auth\.uid\(\)/i);
  assert.match(sql, /m\.role = 'member'/i);
  assert.match(sql, /m\.status = 'active'/i);
});

test("both employee and company sales totals are scoped to the same company", () => {
  assert.equal((sql.match(/st\.company_id = p_company_id/gi) || []).length, 2);
  assert.match(sql, /st\.employee_id = auth\.uid\(\)/i);
  assert.match(sql, /v_employee_sales \/ v_company_sales/i);
});

test("legacy overloads fail closed for users with multiple active memberships", () => {
  assert.match(sql, /private\.require_single_active_company_id\(\)/i);
  assert.equal((sql.match(/private\.require_single_active_company_id\(\)/gi) || []).length, 2);
  assert.match(sql, /employee_sales_contribution\(uuid, date\)/i);
});

test("sales contribution RPCs revoke PUBLIC/anon and retain authenticated execution", () => {
  assert.match(sql, /revoke all on function public\.employee_sales_contribution\(uuid, date\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.employee_sales_contribution\(uuid, date\) to authenticated/i);
  assert.match(sql, /revoke all on function public\.employee_sales_contribution\(date\) from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function public\.employee_sales_contribution\(\) from public, anon, authenticated/i);
});

test("sales contribution RPC draft is transactional and not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
