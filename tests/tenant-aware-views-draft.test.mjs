import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_tenant_aware_views.sql.draft", import.meta.url), "utf8");

test("tenant-aware reporting view draft is un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /^begin;/im);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("all six existing views remain security invoker and append company_id", () => {
  const views = ["monthly_employee_sales_performance","monthly_company_sales_performance","campaign_summary","master_app_summary","master_customer_employee_apps","owner_customer_overview"];
  for (const view of views) {
    assert.match(sql, new RegExp("create or replace view public\\." + view + "[\\s\\S]*?with \\(security_invoker = true\\)", "i"));
  }
  assert.match(sql, /cm\.company_id\s*$/m);
  assert.match(sql, /c\.company_id\s*$/m);
  assert.match(sql, /ec\.company_id\s*$/m);
});

test("sales views group and join by company as well as month and employee", () => {
  assert.match(sql, /group by st\.company_id, st\.employee_id/i);
  assert.match(sql, /s\.company_id = cm\.company_id/i);
  assert.match(sql, /t\.company_id = cm\.company_id/i);
  assert.match(sql, /s\.company_id = c\.company_id/i);
  assert.match(sql, /t\.company_id = c\.company_id/i);
});

test("customer analytics never compare customer identities across companies", () => {
  assert.match(sql, /o\.company_id = ec\.company_id/i);
  assert.match(sql, /m\.company_id = ec\.company_id/i);
  assert.match(sql, /c2\.company_id = c\.company_id/i);
});

test("task settings lookup is company and employee scoped, and invoker RLS applies", () => {
  assert.match(sql, /s\.company_id = p_company_id/i);
  assert.match(sql, /s\.employee_id = p_employee_id/i);
  assert.match(sql, /language sql[\s\S]*?stable[\s\S]*?set search_path = 'public'/i);
  assert.match(sql, /revoke all on function public\.get_company_employee_task_setting[\s\S]*?from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.get_company_employee_task_setting[\s\S]*?to authenticated/i);
});

test("view grants deny anonymous access and retain authenticated read access", () => {
  assert.match(sql, /revoke all on public\.monthly_employee_sales_performance,[\s\S]*?from public, anon, authenticated/i);
  assert.match(sql, /grant select on public\.monthly_employee_sales_performance,[\s\S]*?to authenticated/i);
});

test("recorded sales and personal targets keep months visible without inventing a company target", () => {
  assert.match(sql, /employee_months as \([\s\S]*?select company_id, employee_id, month_start from public\.monthly_employee_targets[\s\S]*?select company_id, employee_id, month_start from sales_summary/);
  assert.match(sql, /join employee_months m on m\.company_id = cm\.company_id and m\.employee_id = cm\.user_id/);
  assert.match(sql, /company_months as \([\s\S]*?select company_id, month_start from company_sales[\s\S]*?from public\.monthly_employee_targets e/);
  assert.match(sql, /from company_months c\s*left join public\.monthly_company_targets ct\s*on ct\.company_id = c\.company_id and ct\.month_start = c\.month_start/);
  assert.match(sql, /nullif\(ct\.target_amount, 0::numeric\)/);
  assert.match(sql, /ct\.target_amount - coalesce\(t\.eligible_total_sales, 0::numeric\) as remaining_target/);
});

test("sales ledger grants only read access to a narrow manager projection over matching active membership", () => {
  const view=sql.split("create or replace view public.company_sales_history")[1]?.split("grant select on public.company_sales_history")[0];
  assert.match(view,/with \(security_invoker = true\)/);
  assert.match(view,/select st\.id, st\.company_id, st\.employee_id, st\.sale_date, st\.sale_type, st\.amount\s*from/);
  assert.match(view,/cm\.company_id = st\.company_id and cm\.user_id = st\.employee_id/);
  assert.match(view,/cm\.status = 'active' and cm\.role = 'member'/);
  assert.match(view,/private\.has_company_role\(st\.company_id, array\['owner','admin'\]::text\[\]\)/);
  assert.doesNotMatch(view,/customer_phone/);
  assert.match(sql,/revoke all on public\.company_sales_history from public, anon, authenticated;\s*grant select on public\.company_sales_history to authenticated;/);
});
