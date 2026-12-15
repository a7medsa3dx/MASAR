import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261210_employment_terms_atomic_draft_rpc.sql.draft", import.meta.url), "utf8");

test("employment terms atomic save remains an unapplied draft", () => {
  assert.match(sql, /DRAFT ONLY — NOT APPLIED/);
  assert.match(sql, /begin;[\s\S]*commit;/i);
});

test("employment terms version allocation is serialized per company and employee", () => {
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /p_company_id::text \|\| ':' \|\| p_employee_id::text/);
  assert.match(sql, /order by version_number desc[\s\S]*?for update/i);
  assert.match(sql, /max\(version_number\), 0\) \+ 1/i);
  assert.match(sql, /employee_employment_terms_company_employee_version_uidx/);
});

test("employment terms save RPC can only be executed by service role", () => {
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = pg_catalog, public/i);
  assert.match(sql, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/i);
});


test("employee acknowledgement and response writes are serialized as one mutually exclusive lifecycle", () => {
  assert.match(sql, /employee_employment_ack_company_terms_employee_uidx/);
  assert.match(sql, /employee_employment_response_company_terms_employee_uidx/);
  assert.match(sql, /record_company_employment_terms_employee_action/);
  assert.match(sql, /p_company_id::text \|\| ':' \|\| p_employee_id::text \|\| ':' \|\| p_terms_id::text/);
  assert.match(sql, /employee has already responded to this agreement/i);
  assert.match(sql, /revoke all on function public\.record_company_employment_terms_employee_action/);
  assert.match(sql, /grant execute on function public\.record_company_employment_terms_employee_action[\s\S]*to service_role/i);
});

test("employment draft keeps one target assignment and confines legacy commission defaults to its company",()=>{
  const draft=sql.slice(0,sql.indexOf("-- Enforce one acknowledgement"));
  assert.equal([...draft.matchAll(/monthly_target = null/g)].length,1);
  assert.match(draft,/select c.slug = 'el-lithy-group' into v_legacy_finance/);
  assert.equal([...draft.matchAll(/case when v_legacy_finance then/g)].length,10);
  const edge=readFileSync(new URL("../supabase/functions/company-employment-terms/index.ts",import.meta.url),"utf8");
  assert.match(edge,/const legacyContract = companyIdentity.slug === "el-lithy-group"/);
  assert.match(edge,/tier1_min_target_percent: legacyContract \? \(body.tier1_min_target_percent \?\? 70\) : null/);
});
