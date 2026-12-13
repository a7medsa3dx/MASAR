import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient(),parallel=await createFixtureClient();
const [north,south,legacy,owner,admin,member,northCampaign,southCampaign,openCampaign,legacyCampaign]=
  Array.from({length:10},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const sql="select private.set_reviewed_company_campaign_archive($1,$2,$3,$4,$5,$6) as result";
const call=(client=db,actor=owner,company=north,campaign=northCampaign,expected=null,archive=true,confirmed=true)=>
  client.query(sql,[actor,company,campaign,expected,archive,confirmed]).then(r=>r.rows[0].result);
await db.connect();
await parallel.connect();
try{
  await db.query(`
    create schema private;
    create table public.companies(id uuid primary key,slug text,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text);
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.ad_campaigns(id uuid primary key,company_id uuid,status text,title text,starts_on date,ends_on date,archived_at timestamptz,
      unique(company_id,id));
    create table public.daily_reports(id int primary key,company_id uuid,campaign_id uuid,title_snapshot text,
      foreign key(company_id,campaign_id) references public.ad_campaigns(company_id,id));
    create table public.employee_customers(id int primary key,company_id uuid,campaign_id uuid,source_report_id int references public.daily_reports(id));
    insert into public.companies values ('${north}','north','active'),('${south}','south','active'),('${legacy}','el-lithy-group','active');
    insert into public.profiles values ('${owner}',true,'active'),('${admin}',true,'active'),('${member}',true,'active');
    insert into public.company_memberships values ('${north}','${owner}','owner','active'),('${north}','${admin}','admin','active'),
      ('${south}','${admin}','admin','active'),('${legacy}','${owner}','owner','active'),('${north}','${member}','member','active');
    insert into public.company_enabled_modules values ('${north}','campaigns',true),('${legacy}','campaigns',true),('${south}','reports',true);
    insert into public.ad_campaigns values
      ('${northCampaign}','${north}','closed','North history','2026-11-01','2026-11-05',null),
      ('${southCampaign}','${south}','closed','South history','2026-11-01','2026-11-05',null),
      ('${openCampaign}','${north}','open','North current','2026-12-01',null,null),
      ('${legacyCampaign}','${legacy}','closed','Legacy history','2026-11-01','2026-11-05',null);
    insert into public.daily_reports values (1,'${north}','${northCampaign}','North title at report time'),
      (2,'${south}','${southCampaign}','South title at report time');
    insert into public.employee_customers values (1,'${north}','${northCampaign}',1),(2,'${south}','${southCampaign}',2);
  `);
  await db.query(await readFile(new URL("../supabase/drafts/20261213_company_campaign_archive.sql.draft",import.meta.url),"utf8"));
  const fn="private.set_reviewed_company_campaign_archive(uuid,uuid,uuid,timestamptz,boolean,boolean)";
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,fn])).rows[0].allowed,false);
  }
  const history=async()=>[
    (await db.query("select to_jsonb(c)-'archived_at' as row from public.ad_campaigns c order by id")).rows,
    (await db.query("select * from public.daily_reports order by id")).rows,
    (await db.query("select * from public.employee_customers order by id")).rows
  ];
  const before=await history();
  await assert.rejects(call(db,member),{code:"42501"});
  await assert.rejects(call(db,owner,south,southCampaign),{code:"42501"});
  await assert.rejects(call(db,admin,south,southCampaign),{code:"42501"}); // Reports alone is not Campaigns.
  await assert.rejects(call(db,owner,legacy,legacyCampaign),{code:"42501"});
  await assert.rejects(call(db,owner,north,southCampaign),{code:"PT409"});
  await assert.rejects(call(db,owner,north,openCampaign),{code:"PT409"});
  await assert.rejects(call(db,owner,north,northCampaign,null,true,false),{code:"22023"});
  await db.query(`create function public.fixture_unknown_campaign_hook() returns trigger language plpgsql
    as $$ begin raise exception 'must not run'; end $$;
    create trigger fixture_unknown_campaign_hook before update on public.ad_campaigns
    for each row execute function public.fixture_unknown_campaign_hook();`);
  await assert.rejects(call(),{code:"PT409",message:"Campaign archive schema requires review"});
  await db.query("alter table public.ad_campaigns disable trigger fixture_unknown_campaign_hook");
  const concurrent=await Promise.allSettled([call(),call(parallel,admin)]);
  const winner=concurrent.find(result=>result.status==="fulfilled")?.value;
  assert.equal(concurrent.filter(result=>result.status==="fulfilled").length,1);
  assert.equal(concurrent.find(result=>result.status==="rejected")?.reason.code,"PT409");
  assert.deepEqual(Object.keys(winner).sort(),["company_id","campaign_id","status","archived_at"].sort());
  assert.equal(winner.campaign_id,northCampaign);
  assert.equal(winner.company_id,north);
  assert.equal(winner.status,"closed");
  assert.ok(winner.archived_at);
  assert.deepEqual(await history(),before);
  await assert.rejects(call(db,admin,north,northCampaign,"2026-01-01T00:00:00Z",false),{code:"PT409"});
  const restored=await call(db,admin,north,northCampaign,winner.archived_at,false);
  assert.deepEqual(restored,{...winner,archived_at:null});
  await assert.rejects(call(db,admin,north,northCampaign,winner.archived_at,false),{code:"PT409"});
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,owner]);
  await assert.rejects(call(),{code:"42501"});
  assert.deepEqual(await history(),before);
  console.log("Campaign archive/restore draft: scoped closed campaign, one concurrent winner, legacy/module denial, unchanged linked history and no grants.");
}finally{
  await parallel.end();
  await db.end();
}
