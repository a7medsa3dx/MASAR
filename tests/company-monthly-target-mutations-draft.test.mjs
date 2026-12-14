import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../supabase/drafts/20261211_company_monthly_target_mutations.sql.draft",import.meta.url),"utf8");
const plan=readFileSync(new URL("../docs/TEAMHUB_PRO_TARGET_WRITE_STAGING.md",import.meta.url),"utf8");
test("new target writer stays private, invoker-only, and unavailable to the app",()=>{
  assert.match(sql,/DRAFT ONLY[\s\S]*not applied/i);
  assert.match(sql,/^create or replace function private\.save_company_monthly_target\([\s\S]*?security invoker\s*set search_path = ''/m);
  assert.match(sql,/revoke all on function private\.save_company_monthly_target\(uuid,date,numeric,uuid\)\s*from public, anon, authenticated/);
  assert.doesNotMatch(sql,/grant execute|security definer|function public\.save_company_monthly_target/i);
  assert.match(plan,/statement-level triggers/);
});
test("target writes check actor, eligible active employee and the exact company-scoped conflict keys",()=>{
  assert.match(sql,/actor_id uuid := \(select auth\.uid\(\)\)/);
  assert.match(sql,/m\.user_id = actor_id and m\.company_id = p_company_id[\s\S]*?m\.role in \('owner','admin'\)/);
  assert.match(sql,/where m\.company_id = p_company_id and m\.user_id = p_employee_id\s*and m\.role = 'member' and m\.status = 'active' and p\.account_status = 'active'/);
  assert.match(sql,/public\.get_company_employee_task_setting\(\s*p_company_id,p_employee_id,'sales_target_enabled'/);
  assert.match(sql,/on conflict \(company_id,month_start\) do update/);
  assert.match(sql,/on conflict \(company_id,employee_id,month_start\) do update/);
});
