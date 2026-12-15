import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const code=readFileSync(new URL("../supabase/drafts/20261213_company_target_review_members.sql.draft",import.meta.url),"utf8");
test("the private target picker exposes only bounded eligible IDs and display labels",()=>{
  assert.match(code,/stable\s*security invoker\s*set search_path=''/);
  assert.match(code,/where m.company_id=p_company and m.user_id=actor and m.role in \('owner','admin'\)/);
  assert.match(code,/module_enabled\(p_company,'targets'\)/);
  assert.match(code,/where m.company_id=p_company and m.role='member' and m.status='active'/);
  assert.match(code,/get_company_employee_task_setting\(p_company,m.user_id,'sales_target_enabled'/);
  assert.match(code,/order by m.user_id limit 26[\s\S]*order by user_id limit 25/);
  assert.match(code,/jsonb_build_object\('id',user_id,'label',label\)/);
  assert.doesNotMatch(code,/grant execute|security definer|avatar_url|auth_email|payroll|username/i);
  assert.match(code,/revoke all[\s\S]*from public,anon,authenticated,service_role/);
});
