/** Isolated fixture for actual SQL and company-scoped unique-key cutover. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE ?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href : "@electric-sql/pglite");
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const db=new PGlite();
const [north,south,disabled,owner,admin,rep,off,onlySouth,notEligible]=
  Array.from({length:9},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`);
const q=id=>`'${id}'`;
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema private;
    create schema auth;
    grant usage on schema private to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table public.companies (id uuid primary key,status text,name text);
    create table public.company_settings (id boolean primary key,company_name text);
    create table public.employee_leave_settings (company_id uuid not null,employee_id uuid primary key);
    create table public.employee_smart_messages (company_id uuid not null,employee_id uuid not null,event_key text not null,
      constraint employee_smart_messages_employee_id_event_key_key unique(employee_id,event_key));
    create table public.profiles (id uuid primary key,account_status text);
    create table public.company_memberships (company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.employee_task_settings (company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,
      effective_from date,updated_at timestamptz default now());
    create table public.monthly_company_targets (company_id uuid not null,month_start date not null,target_amount numeric not null,
      constraint monthly_company_targets_month_start_key unique(month_start));
    create table public.monthly_employee_targets (company_id uuid not null,employee_id uuid not null,month_start date not null,target_amount numeric not null,
      constraint monthly_employee_targets_employee_id_month_start_key unique(employee_id,month_start));
    insert into companies values (${q(north)},'active','Legacy fixture'),(${q(south)},'active','Second fixture'),
      (${q(disabled)},'inactive','Disabled fixture');
    insert into company_settings values (true,'Legacy fixture');
    insert into profiles values (${q(owner)},'active'),(${q(admin)},'active'),(${q(rep)},'active'),
      (${q(off)},'inactive'),(${q(onlySouth)},'active'),(${q(notEligible)},'active');
  `);
  // Staged indexes are built while the legacy workspace is still the only
  // populated one. Attaching them later must not recreate missing keys.
  await db.exec(await draft("20261213_pre_cutover_legacy_writer_keys"));
  const bridge=(await db.query(`select to_regclass('public.monthly_company_targets_company_month_key') is not null as company,
         to_regclass('public.monthly_employee_targets_company_employee_month_key') is not null as employee,
         to_regclass('public.monthly_company_targets_month_start_key') is not null as legacy_company,
         to_regclass('public.monthly_employee_targets_employee_id_month_start_key') is not null as legacy_employee`)).rows[0];
  assert.deepEqual(bridge,{company:true,employee:true,legacy_company:true,legacy_employee:true});
  await db.exec(`
    insert into company_memberships values
      (${q(north)},${q(owner)},'owner','active'),(${q(south)},${q(admin)},'admin','active'),
      (${q(disabled)},${q(owner)},'owner','active'),(${q(north)},${q(rep)},'member','active'),
      (${q(south)},${q(rep)},'member','active'),(${q(north)},${q(off)},'member','active'),
      (${q(south)},${q(onlySouth)},'member','active'),(${q(north)},${q(notEligible)},'member','active');
    insert into employee_task_settings (company_id,employee_id,setting_key,setting_value,effective_from)
      values (${q(north)},${q(notEligible)},'sales_target_enabled','false','2026-01-01');
  `);
  const keys=await draft("20261206_tenant_unique_constraints");
  const start=keys.indexOf("alter table public.monthly_company_targets");
  const end=keys.indexOf("alter table public.work_policy_releases",start);
  assert.ok(start>=0&&end>start);
  await db.exec(keys.slice(start,end));
  const views=await draft("20261206_tenant_aware_views");
  const helperStart=views.indexOf("create or replace function public.get_company_employee_task_setting");
  const helperEnd=views.indexOf("create or replace view public.monthly_employee_sales_performance",helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart);
  await db.exec(views.slice(helperStart,helperEnd));
  await db.exec(await draft("20261211_company_monthly_target_mutations"));
  const actor=async id=>db.query("select set_config('fixture.actor',$1,false)",[id??""]);
  const save=async(company,month,amount,employee=null)=>(await db.query(
    "select private.save_company_monthly_target($1::uuid,$2::date,$3::numeric,$4::uuid) as changed",
    [company,month,amount,employee])).rows[0].changed;
  const month="2026-12-01";
  const denied={code:"42501"},invalid={code:"22023"};
  await assert.rejects(save(north,month,"2000"),denied);
  await actor(owner);
  assert.equal(await save(north,month,"2000.50"),true);
  assert.equal(await save(north,month,"2000.5000"),false);
  assert.equal(await save(north,month,"2100"),true);
  assert.equal(await save(north,month,"1200",rep),true);
  assert.equal(await save(north,month,"1200",rep),false);
  assert.equal(await save(north,month,"1250.25",rep),true);
  await assert.rejects(save(south,month,"1000"),denied);
  await assert.rejects(save(disabled,month,"1000"),denied);
  for (const id of [off,onlySouth,notEligible,owner]) await assert.rejects(save(north,month,"1000",id),denied);
  for (const value of [null,"-1","0","NaN","Infinity","1.123","1000000000000"]) await assert.rejects(save(north,month,value),invalid);
  for (const date of [null,"infinity","2026-12-02","2028-01-01","2025-12-01"]) await assert.rejects(save(north,date,"1"),invalid);
  await actor(admin);
  assert.equal(await save(south,month,"80000"),true);
  assert.equal(await save(south,month,"5500",rep),true);
  await actor(rep);
  await assert.rejects(save(north,month,"200",""+rep),denied);
  const totals=(await db.query("select company_id,target_amount::float8 as amount from monthly_company_targets order by company_id")).rows;
  assert.deepEqual(totals,[{company_id:north,amount:2100},{company_id:south,amount:80000}]);
  const employees=(await db.query("select company_id,employee_id,target_amount::float8 as amount from monthly_employee_targets order by company_id")).rows;
  assert.deepEqual(employees,[{company_id:north,employee_id:rep,amount:1250.25},{company_id:south,employee_id:rep,amount:5500}]);
  await actor(owner);
  await db.exec("set role authenticated");
  await assert.rejects(save(north,month,"9500"),denied);
  await db.exec("reset role");
  console.log("Verified actual legacy writer-key bridge before tenant key attachment, then role/employee target guards, validation and repeated updates across two synthetic companies.");
} finally {
  await db.close();
}
