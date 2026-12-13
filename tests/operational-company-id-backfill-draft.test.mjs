import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft", import.meta.url), "utf8");

const operationalTables = [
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

test("operational backfill covers exactly the 52 company-owned legacy tables", () => {
  assert.equal(operationalTables.length, 52);
  for (const table of operationalTables) assert.match(sql, new RegExp("'" + table + "'"));
  for (const globalTable of ["profiles", "app_settings", "application_types"]) {
    assert.doesNotMatch(sql, new RegExp("'" + globalTable + "'"));
  }
});

test("every operational table receives company_id, a temporary legacy default, NOT NULL, FK and index", () => {
  assert.match(sql, /add column company_id uuid default %L::uuid not null/i);
  assert.match(sql, /lock table public\.%I in access exclusive mode/i);
  assert.match(sql, /server_version_num[\s\S]*110000/i);
  assert.match(sql, /not v_existing\.attnotnull/i);
  assert.match(sql, /default_expression is distinct from format\('%L::uuid',v_legacy_company_id\)/i);
  assert.doesNotMatch(sql, /update public\.%I|set company_id = \$1 where company_id is null/i);
  assert.match(sql, /foreign key \(company_id\) references public\.companies\(id\)/i);
  assert.match(sql, /create index if not exists %I on public\.%I \(company_id\)/i);
});

test("backfill fails closed unless the legacy company is resolved from the singleton settings row", () => {
  assert.match(sql, /join public\.company_settings cs[\s\S]*c\.name = coalesce/i);
  assert.match(sql, /into strict v_legacy_company_id[\s\S]*when no_data_found or too_many_rows[\s\S]*raise exception/i);
  assert.match(sql, /Existing company_id on public\.% requires separate compatibility review/i);
});

test("company-keyed workspace settings preserve attendance and deduction configuration", () => {
  assert.match(sql, /create table if not exists public\.company_workspace_settings/i);
  for (const field of ["allowed_radius_m","timezone","work_start","work_end","manager_logo_url","employee_logo_url","late_check_in_amount","early_check_out_amount","daily_report_deduction_amount"]) {
    assert.match(sql, new RegExp(field));
  }
  assert.match(sql, /left join public\.attendance_deduction_settings/i);
  assert.match(sql, /on conflict \(company_id\) do nothing/i);
  assert.match(sql, /left join public\.daily_report_deduction_settings/i);
  assert.match(sql, /alter table public\.company_workspace_settings enable row level security/i);
});

test("operational tenant column draft is additive and not a live RLS cutover", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /does NOT create tenant RLS guards/i);
  assert.match(sql, /remove these defaults before enabling multiple active company memberships/i);
  assert.doesNotMatch(sql, /drop\s+(table|column|constraint)|truncate\s+|delete\s+from/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
