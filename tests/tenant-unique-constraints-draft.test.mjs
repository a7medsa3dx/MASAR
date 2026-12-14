import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_tenant_unique_constraints.sql.draft", import.meta.url), "utf8");

test("tenant unique-index draft is un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /^begin;/im);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("company-level campaigns, customer identity and targets are scoped by company", () => {
  assert.match(sql, /on public\.ad_campaigns \(company_id, status\)/i);
  assert.match(sql, /on public\.master_customers \(company_id, phone\)/i);
  assert.match(sql, /on public\.master_customers \(company_id, whatsapp_username_normalized\)/i);
  assert.match(sql, /alter table public\.monthly_company_targets[\s\S]*unique \(company_id, month_start\)/i);
  assert.match(sql, /alter table public\.work_policy_releases[\s\S]*unique \(company_id, version_number\)/i);
  assert.match(sql, /on public\.work_policy_releases \(company_id\)[\s\S]*status = 'published'/i);
});

test("employee operational uniqueness includes company identity", () => {
  const patterns = [
    /alter table public\.attendance[\s\S]*unique \(company_id, employee_id, work_date\)/i,
    /alter table public\.daily_reports[\s\S]*unique \(company_id, employee_id, report_date\)/i,
    /alter table public\.daily_report_deferrals[\s\S]*unique \(company_id, employee_id, report_date\)/i,
    /alter table public\.daily_report_exemptions[\s\S]*unique \(company_id, employee_id, report_date\)/i,
    /alter table public\.employee_days_off[\s\S]*unique \(company_id, employee_id, leave_date\)/i,
    /on public\.employee_deductions \(company_id, employee_id, report_date, deduction_type\)/i,
    /employee_smart_message_deliveries[\s\S]*unique \(company_id, employee_id, event_key, period_key\)/i,
    /employee_smart_messages[\s\S]*unique \(company_id, employee_id, event_key\)/i,
    /employee_task_settings[\s\S]*unique \(company_id, employee_id, setting_key, effective_from\)/i,
    /alter table public\.monthly_employee_targets[\s\S]*unique \(company_id, employee_id, month_start\)/i,
    /employee_employment_terms[\s\S]*unique \(company_id, employee_id, version_number\)/i,
    /employee_work_schedules[\s\S]*primary key \(company_id, employee_id\)/i,
    /employee_leave_settings[\s\S]*primary key \(company_id, employee_id\)/i,
  ];
  for (const pattern of patterns) assert.match(sql, pattern);
});

test("global username and legacy employee-code compatibility are explicitly retained", () => {
  assert.match(sql, /profiles\.username unique globally/i);
  assert.match(sql, /profiles\.employee_code remains globally[\s\S]*?unique/i);
  assert.doesNotMatch(sql, /drop constraint profiles_employee_code_key/i);
});

test("draft does not delete tables or rewrite existing business data", () => {
  assert.doesNotMatch(sql, /delete\s+from|truncate\s+|update\s+public\./i);
  assert.doesNotMatch(sql, /drop table|drop column/i);
});
