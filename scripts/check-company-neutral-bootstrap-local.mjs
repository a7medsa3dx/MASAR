// Synthetic local database only: exercise the exact workspace/settings/bootstrap drafts.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite();
const [legacy,independent,inactive,unaffiliated]=[1,2,3,4].map(i=>"00000000-0000-4000-8000-00000000000"+i);
const bootstrap=(actor,name,slug)=>db.query("select public.create_company_workspace($1,$2,$3,null) as receipt",[actor,name,slug]);
const draft=n=>readFile(new URL("../supabase/drafts/"+n+".sql.draft",import.meta.url),"utf8");
try {
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema private;create schema auth;grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor', true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{"is_anonymous":false}'::jsonb $$;
    create table public.profiles(id uuid primary key,role text,active boolean not null,
      employee_code text,full_name text,job_title text,created_at timestamptz default now());
    create table public.company_settings(id boolean primary key,company_name text,address text,latitude float8,longitude float8,
      allowed_radius_m int,grace_minutes int,break_minutes int,timezone text,work_start time,work_end time,
      manager_logo_url text,employee_logo_url text);
    insert into public.profiles(id,role,active,employee_code) values
      ('${legacy}','owner',true,'FIXTURE-ADMIN'),('${independent}',null,true,null),('${inactive}',null,false,null),
      ('${unaffiliated}',null,true,null);
    insert into public.company_settings values
      (true,'Legacy Fixture','Fixture old site',30,31,180,25,47,'Africa/Cairo','11:00','21:00',null,null);
  `);
  for (const n of ["20261205_workspace_membership_foundation","20261207_company_workspace_settings",
    "20261205_workspace_membership_rls","20261207_atomic_company_bootstrap","20261212_company_enabled_modules"]){
    await db.exec(await draft(n));
  }
  const legacyId=(await db.query("select id from companies where created_by=$1",[legacy])).rows[0].id;
  await db.query("update company_workspace_settings set late_check_in_enabled=true,late_check_in_amount=73 where company_id=$1",[legacyId]);
  const old=async()=>(await db.query("select * from company_workspace_settings where company_id=$1",[legacyId])).rows;
  const original=await old();
  assert.deepEqual((await db.query("select company_id from company_memberships where user_id=$1",[independent])).rows,[]);
  for(const role of ["anon","authenticated"]){
    await db.exec("set role "+role);
    await assert.rejects(bootstrap(independent,"Independent Fixture","independent-fixture"),{code:"42501"});
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await assert.rejects(bootstrap(inactive,"Inactive Fixture","inactive-fixture"),{code:"42501"});
  const {company,membership}=(await bootstrap(independent,"Independent Fixture","independent-fixture")).rows[0].receipt;
  assert.equal(company.slug,"independent-fixture");
  assert.deepEqual(membership,{user_id:independent,company_id:company.id,role:"owner",status:"active"});
  await assert.rejects(bootstrap(independent,"Duplicate Fixture","independent-fixture"),{code:"23505"});
  await db.exec("reset role");
  assert.deepEqual((await db.query(`select address,latitude,longitude,grace_minutes,break_minutes,timezone,
    late_check_in_enabled,late_check_in_amount::text,early_check_out_enabled,early_check_out_amount::text,
    daily_report_deduction_enabled,daily_report_deduction_amount::text,manager_logo_url,employee_logo_url
    from public.company_workspace_settings where company_id=$1`,[company.id])).rows,[{
      address:"",latitude:null,longitude:null,grace_minutes:0,break_minutes:0,timezone:"UTC",
      late_check_in_enabled:false,late_check_in_amount:"0.00",early_check_out_enabled:false,early_check_out_amount:"0.00",
      daily_report_deduction_enabled:false,daily_report_deduction_amount:"0.00",manager_logo_url:null,employee_logo_url:null,
    }]);
  assert.deepEqual(await old(),original,"Existing company settings are unchanged");
  assert.deepEqual((await db.query("select module_key from public.company_enabled_modules where company_id=$1",[company.id])).rows,[]);
  assert.deepEqual((await db.query("select role,employee_code from public.profiles where id=$1",[independent])).rows,[{role:null,employee_code:null}]);
  await db.query("select set_config('fixture.actor',$1,false)",[independent]);
  await db.exec("set role authenticated");
  assert.deepEqual((await db.query("select id from public.companies")).rows,[{id:company.id}]);
  assert.deepEqual((await db.query("select company_id from public.company_workspace_settings")).rows,[{company_id:company.id}]);
  await db.exec("reset role");
  // Match the personal preview projection and filters under the actual two-table RLS.
  const visibleNames=(userId)=>db.query(`select c.id,c.name from public.company_memberships m
    inner join public.companies c on c.id=m.company_id where
    m.user_id=$1 and m.status='active' and c.status='active' order by m.company_id limit 101`,[userId]);
  const signedIn=async (actor,check)=>{
    await db.query("select set_config('fixture.actor',$1,false)",[actor]);
    await db.exec("set role authenticated");
    try {await check();}finally{await db.exec("reset role");}
  };
  await signedIn(independent,async()=>{
    assert.deepEqual((await visibleNames(independent)).rows,[{id:company.id,name:"Independent Fixture"}]);
    assert.deepEqual((await visibleNames(legacy)).rows,[]);
  });
  await signedIn(unaffiliated,async()=>assert.deepEqual((await visibleNames(unaffiliated)).rows,[]));
  await signedIn(inactive,async()=>assert.deepEqual((await visibleNames(inactive)).rows,[]));
  await db.query("insert into public.company_memberships(company_id,user_id,role,status) values($1,$2,'member','active')",[legacyId,independent]);
  await signedIn(independent,async()=>{
    assert.deepEqual((await visibleNames(independent)).rows.map(row=>row.name).sort(),["Independent Fixture","Legacy Fixture"]);
  });
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[legacyId,independent]);
  await signedIn(independent,async()=>{
    assert.deepEqual((await visibleNames(independent)).rows,[{id:company.id,name:"Independent Fixture"}]);
  });
  // Exact role and company predicates used by the preview's embedded read.
  const moduleSummary=(actor,companyId)=>db.query(`select m.role,
    coalesce(jsonb_agg(jsonb_build_object('module_key',f.module_key,'enabled',f.enabled))
      filter(where f.module_key is not null),'[]'::jsonb) as modules
    from public.company_memberships m join public.companies c on c.id=m.company_id
    left join public.company_enabled_modules f on f.company_id=c.id
    where m.user_id=$1 and m.company_id=$2 and m.status='active' and c.status='active'
       and m.role in ('owner','admin') group by m.role`,[actor,companyId]);
  await signedIn(legacy,async()=>db.query("select public.set_company_module($1,'sales',true)",[legacyId]));
  await signedIn(independent,async()=>db.query("select public.set_company_module($1,'attendance',true)",[company.id]));
  await signedIn(independent,async()=>{
    assert.deepEqual((await moduleSummary(independent,company.id)).rows,
      [{role:"owner",modules:[{module_key:"attendance",enabled:true}]}]);
    assert.deepEqual((await moduleSummary(independent,legacyId)).rows,[]);
  });
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[legacyId,independent]);
  await signedIn(independent,async()=>assert.deepEqual((await moduleSummary(independent,legacyId)).rows,[]));
  await signedIn(legacy,async()=>assert.deepEqual((await moduleSummary(legacy,legacyId)).rows,
    [{role:"owner",modules:[{module_key:"sales",enabled:true}]}]));
  await db.query("update public.company_memberships set role='member' where company_id=$1 and user_id=$2",[company.id,independent]);
  await signedIn(independent,async()=>assert.deepEqual((await moduleSummary(independent,company.id)).rows,[]));
  console.log("Module preview: exact owner-only projections for two different companies; ordinary and revoked roles get no panel.");
  console.log("Personal workspace projection: zero, two, other account and suspended memberships checked against actual local RLS.");
  console.log("Independent neutral workspace: atomic owner only in new company, no copied deductions or enabled modules, pre-existing workspace unchanged");
}finally{await db.close();}
