import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient(),parallel=await createFixtureClient();
const [legacy,neutral,inactive,employee,manager]=[1,2,3,4,5].map(n=>"00000000-0000-4000-8000-00000000000"+n);
const sql="select public.save_company_employment_terms_draft($1,$2,$3,$4) as terms";
const finance={monthly_target:700,tier1_min_target_percent:70,tier1_total_sales_rate:0.5,
  tier2_min_target_percent:100,tier2_triple_zero_rate:0.5,tier2_plus_rate:1};
const save=(client,company,job,extra={})=>client.query(sql,[company,employee,manager,
  {...finance,job_title:job,monthly_salary:10000,...extra}]).then(result=>result.rows[0].terms);
await db.connect();
await parallel.connect();
try{
  await db.query(`
    create table public.companies(id uuid primary key,slug text,status text);
    insert into public.companies values ('${legacy}','el-lithy-group','active'),
      ('${neutral}','neutral-company','active'),('${inactive}','inactive-company','suspended');
    create table public.employee_employment_terms(id uuid primary key default gen_random_uuid(),company_id uuid not null,
      employee_id uuid not null,job_title text,monthly_salary numeric,monthly_target numeric,
      tier1_min_target_percent numeric,tier1_total_sales_rate numeric,tier2_min_target_percent numeric,
      tier2_triple_zero_rate numeric,tier2_plus_rate numeric,work_start time,work_end time,break_minutes integer,
      weekly_day_off text,effective_from date,additional_terms text,status text not null,version_number integer not null,created_by uuid);
    create table public.employee_employment_acknowledgements(company_id uuid,terms_id uuid,employee_id uuid,signer_name text,signature_path text);
    create table public.employee_employment_responses(company_id uuid,terms_id uuid,employee_id uuid,response_type text,response_note text);
    insert into public.employee_employment_terms(company_id,employee_id,status,version_number,job_title,monthly_target)
      values ('${legacy}','${employee}','published',1,'Legacy published',500),('${neutral}','${employee}','published',1,'Neutral published',200);
  `);
  await db.query(await readFile(new URL("../supabase/drafts/20261210_employment_terms_atomic_draft_rpc.sql.draft",import.meta.url),"utf8"));
  const fn="public.save_company_employment_terms_draft(uuid,uuid,uuid,jsonb)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as ok",[role,fn])).rows[0].ok,role==="service_role");
  await assert.rejects(save(db,inactive,"Unavailable"),{code:"42501"});
  const signedHistory=async()=>(await db.query("select * from public.employee_employment_terms where status='published' order by company_id")).rows;
  const previous=await signedHistory();
  const completed=await Promise.all([
    save(db,neutral,"Neutral first"),save(parallel,neutral,"Neutral concurrent edit")
  ]);
  for(const row of completed){
    assert.equal(row.monthly_salary,10000);
    assert.equal(row.company_id,neutral);
    assert.equal(row.version_number,2);assert.equal(row.status,"draft");
    for(const field of Object.keys(finance))assert.equal(row[field],null,field);
  }
  assert.equal(completed[0].id,completed[1].id);
  const edit=await save(db,neutral,"Neutral updated",{monthly_salary:11000,break_minutes:0});
  assert.equal(edit.id,completed[0].id);
  assert.equal(edit.monthly_salary,11000);assert.equal(edit.break_minutes,0);assert.equal(edit.job_title,"Neutral updated");
  assert.equal(edit.monthly_target,null);
  const old=await save(db,legacy,"Legacy first");
  const oldEdit=await save(db,legacy,"Legacy updated");
  assert.equal(old.id,oldEdit.id);assert.equal(oldEdit.job_title,"Legacy updated");assert.equal(oldEdit.monthly_target,null);
  for(const [field,value] of Object.entries(finance))if(field!=="monthly_target")assert.equal(oldEdit[field],value,field);
  assert.deepEqual(await signedHistory(),previous);
  assert.equal((await db.query("select count(*)::int as n from public.employee_employment_terms where status='draft'")).rows[0].n,2);
  console.log("Employment terms draft saves and edits: native per-company versioning, legacy finance confined, neutral finance blank, published history unchanged.");
}finally{
  await parallel.end();
  await db.end();
}
