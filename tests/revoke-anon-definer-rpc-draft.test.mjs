import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_revoke_anon_definer_rpc.sql.draft", import.meta.url), "utf8");

const signatures = [
  "can_employee_submit_daily_report(uuid, date)",
  "check_in(double precision, double precision, text)",
  "check_out(double precision, double precision, text)",
  "employee_owns_customer(uuid)",
  "employee_sales_contribution()",
  "employee_sales_contribution(date)",
  "is_active_employee()",
  "notify_missing_checkout()",
  "set_my_avatar_url(text)",
  "start_work_policy_vote(uuid)"
];

test("anon EXECUTE revocation draft covers all 10 production signatures", () => {
  assert.equal(signatures.length, 10);
  for (const signature of signatures) {
    assert.match(sql, new RegExp("revoke execute on function public\\." + signature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " from public, anon", "i"));
  }
  assert.equal((sql.match(/revoke execute on function/gi) || []).length, 10);
});

test("draft retains authenticated EXECUTE and revokes only public/anon", () => {
  assert.match(sql, /authenticated EXECUTE is intentionally retained/i);
  assert.doesNotMatch(sql, /from public, anon, authenticated/i);
  assert.doesNotMatch(sql, /grant execute/i);
});

test("anon RPC grant revocation is transactional and explicitly not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
