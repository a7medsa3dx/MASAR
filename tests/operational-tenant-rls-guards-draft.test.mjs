import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft", import.meta.url), "utf8");

const tables = [
  "ad_campaigns","attendance","custom_fields","custom_records","custom_sections",
  "customer_assignments","customer_identity_conflicts","customer_sale_executions",
  "daily_report_customer_apps","daily_report_customers","daily_report_deferrals",
  "daily_report_exemptions","daily_reports","employee_chat_messages",
  "employee_chat_preferences","employee_chat_reactions","employee_customer_apps",
  "employee_customers","employee_daily_notes","employee_days_off",
  "employee_deduction_notifications","employee_deductions",
  "employee_employment_acknowledgements","employee_employment_responses",
  "employee_employment_terms","employee_leave_settings","employee_note_audience",
  "employee_note_reactions","employee_note_replies","employee_push_subscriptions",
  "employee_sale_requests","employee_smart_message_deliveries","employee_smart_messages",
  "employee_task_settings","employee_task_settings_audit","employee_work_schedules",
  "leave_requests","leaves","manager_alerts","master_customer_apps","master_customers",
  "monthly_company_targets","monthly_employee_targets","sales_transactions",
  "work_policy_acknowledgements","work_policy_articles","work_policy_proposals",
  "work_policy_releases","work_policy_round_members","work_policy_vote_rounds",
  "work_policy_votes","work_schedules"
];

test("restrictive tenant guard draft covers all 52 company-owned operational tables", () => {
  assert.equal(tables.length, 52);
  for (const table of tables) {
    assert.match(sql, new RegExp("create policy tenant_guard_" + table));
    assert.match(sql, new RegExp("on public\\." + table));
  }
  assert.equal((sql.match(/as restrictive/gi) || []).length, 52);
  assert.equal((sql.match(/\nfor all\n/gi) || []).length, 52);
  assert.equal((sql.match(/with check \(private\.has_active_company_membership\(company_id\)\)/gi) || []).length, 52);
});

test("tenant guards are restrictive so they AND with existing permissive business policies", () => {
  assert.match(sql, /as restrictive[\s\S]*for all[\s\S]*using \(private\.has_active_company_membership\(company_id\)\)[\s\S]*with check/i);
  assert.match(sql, /legacy global is_owner\(\) policy from granting cross-company rows/i);
  assert.doesNotMatch(sql, /as permissive/i);
});

test("draft explicitly warns that service-role functions and SECURITY DEFINER RPCs need separate tenant checks", () => {
  assert.match(sql, /Service-role[\s\S]*bypass RLS/i);
  assert.match(sql, /SECURITY DEFINER RPCs may bypass it/i);
});

test("tenant guard draft is transactional and explicitly not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
