import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const url=new URL(process.env.TEAMHUB_OPERATIONAL_DATABASE_URL);
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.pathname,"/commission_summary");
const {default:pg}=await import(pathToFileURL(process.env.TEAMHUB_TEST_PG_MODULE));
const db=new pg.Client({connectionString:url.href});
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,owner,admin,member]=[1,2,3,4,5].map(id);
const fn="public.read_company_commission_policy_summary(uuid,date)";
try{
  await db.connect();
  await db.query(`create schema private; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
    create table public.companies(id uuid primary key,status text);
    create table public.company_workspace_settings(company_id uuid primary key);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.employee_task_settings(id uuid,company_id uuid,employee_id uuid,setting_key text,
      setting_value jsonb,effective_from date,updated_at timestamptz);
    alter table public.companies enable row level security;
    alter table public.company_workspace_settings enable row level security;
    alter table public.company_memberships enable row level security;`);
  for(const name of ["20261205_workspace_membership_rls","20261212_company_enabled_modules",
    "20261212_company_monthly_commissions","20261213_company_commission_policy_summary"])await db.query(await draft(name));
  await db.query("insert into public.companies values($1,'active'),($2,'active')",[north,south]);
  await db.query("insert into public.profiles values($1,true,'active'),($2,true,'active'),($3,true,'active')",[owner,admin,member]);
  await db.query("insert into public.company_memberships values($1,$2,'owner','active'),($1,$3,'admin','active'),($1,$4,'member','active'),($5,$4,'owner','active')",
    [north,owner,admin,member,south]);
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as granted",[role,fn])).rows[0].granted,false);
  }
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'sales',true,$3),($2,'sales',true,$4),($2,'targets',true,$4)",
    [north,south,owner,member]);
  // Test authorization as the API role without enabling it in the shipped draft.
  await db.query(`grant execute on function ${fn} to authenticated`);
  const as=async id=>{
    await db.query("reset role");await db.query("select set_config('fixture.actor',$1,false)",[id??""]);
    await db.query("set role authenticated");
  };
  const get=(company=north,month="2027-01-01")=>db.query("select public.read_company_commission_policy_summary($1,$2) summary",[company,month])
    .then(r=>r.rows[0].summary);
  const northBase={company_id:north,month:"2027-01-01",sales_enabled:true,targets_enabled:false,commissions_enabled:false};
  await as(owner);
  assert.deepEqual(await get(),{...northBase,policy:"disabled"});
  await assert.rejects(get(south),{code:"42501"});
  await assert.rejects(get(north,"2027-01-12"),{code:"22023"});
  await db.query("select public.set_company_module($1,'commissions',true)",[north]);
  const on={...northBase,commissions_enabled:true};
  assert.deepEqual(await get(),{...on,policy:"unconfigured"});
  await db.query("select public.set_company_commission_policy($1,'2027-01-01','flat',1.25)",[north]);
  await as(admin);
  assert.deepEqual(await get(),{...on,policy:"flat",effective_month:"2027-01-01",rate:1.25});
  const tiers=[{minimum_percent:70,rate:1},{minimum_percent:90,rate:2}];
  await db.query("reset role");
  await db.query(`insert into public.company_commission_policies(company_id,effective_month,mode,tiers,changed_by)
    values($1,'2027-02-01','tiered',$2,$3),($1,'2027-03-01','legacy',null,$3),($1,'2027-04-01','none',null,$3)`,
    [north,JSON.stringify(tiers),owner]);
  await as(admin);
  assert.deepEqual(await get(north,"2027-02-01"),{...on,month:"2027-02-01",policy:"tiered",effective_month:"2027-02-01",tiers});
  assert.deepEqual(await get(north,"2027-03-01"),{...on,month:"2027-03-01",policy:"legacy_managed"});
  assert.deepEqual(await get(north,"2027-04-01"),{...on,month:"2027-04-01",policy:"none",effective_month:"2027-04-01"});
  await db.query("select public.set_company_module($1,'sales',false)",[north]);
  assert.deepEqual(await get(),{...on,sales_enabled:false,policy:"disabled"});
  await db.query("select public.set_company_module($1,'sales',true)",[north]);
  await as(member);
  await assert.rejects(get(),{code:"42501"});
  assert.deepEqual(await get(south),{...northBase,company_id:south,targets_enabled:true,policy:"disabled"});
  await as(null);
  await assert.rejects(get(),{code:"42501"});
  await db.query("reset role");
  await db.query("update public.company_memberships set status='suspended' where user_id=$1 and company_id=$2",[admin,north]);
  await as(admin);
  await assert.rejects(get(),{code:"42501"});
  await db.query("reset role");
  await db.query(await draft("20261213_company_commission_policy_change"));
  const writeFn="public.append_reviewed_company_commission_policy(uuid,date,date,text,numeric,jsonb)";
  for(const role of ["anon","authenticated","service_role"]){
    for(const signature of [writeFn,"public.set_company_commission_policy(uuid,date,text,numeric)","public.set_company_commission_tiers(uuid,date,jsonb)"]){
      assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as granted",[role,signature])).rows[0].granted,false);
    }
  }
  await db.query(`grant execute on function ${writeFn} to authenticated`);
  const append=(target,m,observed,mode,rate=null,tiers=null,conn=db)=>conn.query(
    "select public.append_reviewed_company_commission_policy($1,$2,$3,$4,$5,$6) as saved",
    [target,m,observed,mode,rate,tiers===null?null:JSON.stringify(tiers)]).then(r=>r.rows[0].saved);
  await as(owner);
  await assert.rejects(append(south,"2027-01-01",null,"flat",1),{code:"42501"});
  await assert.rejects(append(north,"2027-05-01","2027-04-01","none"),{code:"PT409"});
  await as(member);
  await assert.rejects(append(south,"2027-01-01",null,"flat",1),{code:"42501"});
  await db.query("select public.set_company_module($1,'commissions',true)",[south]);
  await db.query("select public.set_company_module($1,'targets',false)",[south]);
  await assert.rejects(append(south,"2027-01-01",null,"legacy"),{code:"22023"});
  await assert.rejects(append(south,"2027-01-01",null,"flat",1.12345),{code:"22023"});
  assert.deepEqual(await append(south,"2027-01-01",null,"flat",1.25),
    {company_id:south,effective_month:"2027-01-01",policy:"flat"});
  await assert.rejects(append(south,"2027-02-01",null,"none"),{code:"PT409"});
  const concurrent=new pg.Client({connectionString:url.href});
  try{
    await concurrent.connect();
    await concurrent.query("select set_config('fixture.actor',$1,false)",[member]);
    await concurrent.query("set role authenticated");
    const attempts=await Promise.allSettled([
      append(south,"2027-02-01","2027-01-01","tiered",null,tiers),
      append(south,"2027-02-01","2027-01-01","none",null,null,concurrent),
    ]);
    assert.equal(attempts.filter(item=>item.status==="fulfilled").length,1);
    assert.equal(attempts.find(item=>item.status==="rejected").reason.code,"PT409");
  }finally{await concurrent.end();}
  assert.equal((await get(south,"2027-02-01")).targets_enabled,false);
  await db.query("reset role");
  await db.query("insert into private.company_commission_periods(company_id,month_start,closed_by,report_rows) values($1,'2027-04-01',$2,'[]')",[south,member]);
  await as(member);
  await assert.rejects(append(south,"2027-03-01","2027-02-01","none"),{code:"PT409"});
  assert.deepEqual(await append(south,"2027-05-01","2027-02-01","none"),
    {company_id:south,effective_month:"2027-05-01",policy:"none"});
  await db.query("reset role");
  const versions=(await db.query("select effective_month::text as month from public.company_commission_policies where company_id=$1 order by effective_month",[south])).rows;
  assert.deepEqual(versions,[{month:"2027-01-01"},{month:"2027-02-01"},{month:"2027-05-01"}]);
  // Load the real target drafts into the same disposable cluster. Existing
  // ungranted writer remains intact; this exercises the new private guard.
  await db.query(`alter table public.companies add column slug text;
    update public.companies set slug=case when id='${north}' then 'fixture-north' else 'fixture-south' end;
    create table public.monthly_company_targets(company_id uuid not null,month_start date not null,
      target_amount numeric not null,primary key(company_id,month_start));
    create table public.monthly_employee_targets(company_id uuid not null,employee_id uuid not null,month_start date not null,
      target_amount numeric not null,primary key(company_id,employee_id,month_start));`);
  const viewSql=await draft("20261206_tenant_aware_views");
  const helper=viewSql.slice(viewSql.indexOf("create or replace function public.get_company_employee_task_setting"),
    viewSql.indexOf("create or replace view public.monthly_employee_sales_performance"));
  assert.match(helper,/create or replace function public.get_company_employee_task_setting/);
  await db.query(helper);
  await db.query(await draft("20261211_company_monthly_target_mutations"));
  await db.query(await draft("20261213_reviewed_company_monthly_target"));
  const targetFn="private.save_reviewed_company_monthly_target(uuid,date,uuid,numeric,numeric)";
  const reviewFn="private.read_company_monthly_target_review(uuid,date,uuid)";
  for(const role of ["anon","authenticated","service_role"]){
    for(const signature of [targetFn,reviewFn])
      assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,signature])).rows[0].allowed,false);
  }
  const review=(company,month,employee=null)=>db.query(
    "select private.read_company_monthly_target_review($1,$2,$3) state",
    [company,month,employee]).then(r=>r.rows[0].state);
  const target=(company,month,old,next,employee=null,conn=db)=>conn.query(
    "select private.save_reviewed_company_monthly_target($1,$2,$3,$4,$5) changed",
    [company,month,employee,old,next]).then(r=>r.rows[0].changed);
  const targetActor=id=>db.query("select set_config('fixture.actor',$1,false)",[id??""]);
  const targetMonth="2027-06-01";
  await targetActor(null);
  await assert.rejects(review(south,targetMonth),{code:"42501"});
  await targetActor(member); // South owner, North employee.
  assert.deepEqual(await review(south,targetMonth),{company_id:south,employee_id:null,month:targetMonth,state:"unavailable",amount:null});
  await assert.rejects(review(north,targetMonth),{code:"42501"});
  await assert.rejects(target(south,targetMonth,null,"2000"),{code:"42501"});
  await assert.rejects(target(north,targetMonth,null,"2000"),{code:"42501"});
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1",[south]);
  await db.query("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='targets'",[south]);
  assert.deepEqual(await review(south,targetMonth),{company_id:south,employee_id:null,month:targetMonth,state:"unset",amount:null});
  await assert.rejects(review(south,"2027-06-02"),{code:"22023"});
  await assert.rejects(review(south,"2028-01-01"),{code:"22023"});
  assert.equal(await target(south,targetMonth,null,"2000"),true); // Targets only.
  assert.deepEqual(await review(south,targetMonth),{company_id:south,employee_id:null,month:targetMonth,state:"ready",amount:"2000.00"});
  assert.deepEqual(await review(south,"2027-04-01"),{company_id:south,employee_id:null,month:"2027-04-01",state:"closed",amount:null});
  assert.equal((await review(south,targetMonth,owner)).state,"unavailable");
  assert.equal(await target(south,targetMonth,"2000","2000"),false);
  await assert.rejects(target(south,targetMonth,null,"2200"),{code:"PT409"});
  for(const amount of ["0","NaN","Infinity","1.123"])await assert.rejects(target(south,targetMonth,"2000",amount),{code:"22023"});
  await assert.rejects(target(south,"2027-04-01",null,"2000"),{code:"PT409"}); // Closed, even while commissions now off.
  await assert.rejects(target(south,targetMonth,null,"500",owner),{code:"42501"}); // North staff not eligible.
  await db.query("insert into public.company_memberships values($1,$2,'member','active')",[south,owner]);
  assert.equal((await review(south,targetMonth,owner)).state,"unset");
  assert.equal(await target(south,targetMonth,null,"600.25",owner),true);
  const before=(await review(south,targetMonth,owner)).amount;
  assert.equal(before,"600.25");
  assert.equal(await target(south,targetMonth,before,"999999999999.99",owner),true);
  assert.equal((await review(south,targetMonth,owner)).amount,"999999999999.99");
  assert.equal(await target(south,targetMonth,(await review(south,targetMonth,owner)).amount,"600.25",owner),true);
  await db.query("insert into public.employee_task_settings(company_id,employee_id,setting_key,setting_value,effective_from) values($1,$2,'sales_target_enabled','false','2027-06-01')",[south,owner]);
  assert.equal((await review(south,targetMonth,owner)).state,"unavailable");
  await db.query("delete from public.employee_task_settings where company_id=$1 and employee_id=$2",[south,owner]);
  await db.query("update public.profiles set active=false where id=$1",[owner]);
  await assert.rejects(target(south,targetMonth,"600.25","700",owner),{code:"42501"});
  await db.query("update public.profiles set active=true where id=$1",[owner]);
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[south,owner]);
  await assert.rejects(target(south,targetMonth,"600.25","700",owner),{code:"42501"});
  await targetActor(owner);
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'targets',true,$2)",[north,owner]);
  await assert.rejects(target(north,targetMonth,null,"2000"),{code:"PT409"}); // Explicit legacy policy.
  assert.equal((await review(north,targetMonth)).state,"unavailable");
  // Independently check the legacy workspace marker with no recorded legacy policy.
  await db.query("update public.companies set slug='el-lithy-group' where id=$1",[south]);
  await targetActor(member);
  await assert.rejects(target(south,targetMonth,"2000","2200"),{code:"PT409"});
  await db.query("update public.companies set slug='fixture-south' where id=$1",[south]);
  const targetConcurrent=new pg.Client({connectionString:url.href});
  try {
    await targetConcurrent.connect();
    await targetConcurrent.query("select set_config('fixture.actor',$1,false)",[member]);
    const attempts=await Promise.allSettled([
      target(south,targetMonth,"2000","3000"),target(south,targetMonth,"2000","4000",null,targetConcurrent)
    ]);
    assert.equal(attempts.filter(row=>row.status==="fulfilled"&&row.value===true).length,1);
    assert.equal(attempts.find(row=>row.status==="rejected")?.reason?.code,"PT409");
  }finally{await targetConcurrent.end();}
  const finalTargets=(await db.query("select company_id,target_amount::int as amount from public.monthly_company_targets")).rows;
  assert.equal(finalTargets.length,1);assert.equal(finalTargets[0].company_id,south);
  assert.ok([3000,4000].includes(finalTargets[0].amount));
  // The general roster includes avatar/username/job fields. Verify the
  // exact minimal SQL projection instead, with real pagination and no grants.
  await db.query(`alter table public.company_memberships add column display_name text;
    alter table public.profiles add column full_name text;
    update public.company_memberships set status='active',display_name='Fixture Staff'
      where company_id='${south}' and user_id='${owner}';`);
  await db.query(await draft("20261213_company_target_review_members"));
  const choicesFn="private.list_company_target_review_members(uuid,date,uuid)";
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,choicesFn])).rows[0].allowed,false);
  }
  const choices=(company,month,after=null)=>db.query(
    "select private.list_company_target_review_members($1,$2,$3) as choices",[company,month,after]).then(r=>r.rows[0].choices);
  await targetActor(null);
  await assert.rejects(choices(south,targetMonth),{code:"42501"});
  await targetActor(member);
  await assert.rejects(choices(north,targetMonth),{code:"42501"});
  await assert.rejects(choices(south,"2027-06-02"),{code:"22023"});
  assert.deepEqual(await choices(south,"2027-04-01"),{company_id:south,month:"2027-04-01",
    after:null,state:"closed",members:[],next_after:null});
  // Exactly two excluded candidates (ineligible and suspended), >25 visible.
  for(let n=10;n<39;n++){
    const staff=id(n);
    await db.query("insert into public.profiles(id,active,account_status,full_name) values($1,true,'active',$2)",[staff,"Staff "+n]);
    await db.query("insert into public.company_memberships(company_id,user_id,role,status) values($1,$2,'member',$3)",
      [south,staff,n===37?"suspended":"active"]);
  }
  await db.query("insert into public.employee_task_settings(company_id,employee_id,setting_key,setting_value,effective_from) values($1,$2,'sales_target_enabled','false',$3)",
    [south,id(38),targetMonth]);
  const firstChoices=await choices(south,targetMonth);
  assert.equal(firstChoices.state,"ready");assert.equal(firstChoices.members.length,25);
  assert.deepEqual(firstChoices.members[0],{id:owner,label:"Fixture Staff"});
  assert.equal(firstChoices.next_after,firstChoices.members.at(-1).id);
  const laterChoices=await choices(south,targetMonth,firstChoices.next_after);
  assert.equal(laterChoices.after,firstChoices.next_after);
  assert.equal(laterChoices.next_after,null);
  const allChoices=[...firstChoices.members,...laterChoices.members];
  assert.equal(allChoices.length,28);
  assert.ok(allChoices.every(({id:staff})=>![admin,member,id(37),id(38)].includes(staff)));
  assert.equal(new Set(allChoices.map(row=>row.id)).size,28);
  assert.ok(allChoices.every(row=>Object.keys(row).sort().join(",")==="id,label"));
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='targets'",[south]);
  assert.equal((await choices(south,targetMonth)).state,"unavailable");
  await targetActor(owner);
  assert.equal((await choices(north,targetMonth)).state,"unavailable"); // Legacy policy.
  console.log("Target-review employee choices: exact active company/role, bounded 25-person page, no ineligible, suspended or other-company records; IDs and labels only.");
  console.log("Target review read: exact plain decimal, unset versus closed, correct employee and tenant, no legacy values or API grant.");
  console.log("Reviewed monthly targets: Targets-only company, exactly one concurrent update, stale and closed months denied, employee eligibility, no legacy or grants.");
  console.log("Reviewed commission policy writes: one winner for concurrent intent; no legacy, implicit targets, closed-month writes or API grants.");
  console.log("Commission policy summary: isolated owner/admin read; optional modules, versions and no legacy policy details.");
}finally{await db.end();}
