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
  console.log("Commission policy summary: isolated owner/admin read; optional modules, versions and no legacy policy details.");
}finally{await db.end();}
