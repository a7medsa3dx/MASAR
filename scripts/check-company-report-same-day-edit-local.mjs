/** Unapplied edit draft tested in an ephemeral synthetic PGlite database. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyDailyReportEditHandler} from "../supabase/functions/company-employee-daily-report-edit/handler.mjs";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite(),id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,staff,owner,peer,northReport,southReport,campaign,otherCampaign]=Array.from({length:9},(_,i)=>id(i+1));
const draft=name=>readFile(new URL(`../supabase/drafts/${name}.sql.draft`,import.meta.url),"utf8");
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const sig="public.update_employee_daily_report_same_day(uuid,uuid,uuid,date,uuid,bigint,integer,integer,integer,integer,text)";
try {
  const [{today,yesterday}]=await q(`select ((now() at time zone 'Africa/Cairo')::date)::text as today,
    ((now() at time zone 'Africa/Cairo')::date-1)::text as yesterday`);
  await db.exec(`
    create role anon;create role authenticated;create role service_role;create schema private;
    create table public.companies(id uuid primary key,status text,slug text not null default 'fixture-company');
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,unique(company_id,user_id));
    create table public.employee_task_settings(company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,effective_from date,updated_at timestamptz default now());
    create table public.daily_report_exemptions(company_id uuid,employee_id uuid,report_date date);
    create table public.daily_report_deferrals(company_id uuid,employee_id uuid,report_date date,deadline_at timestamptz,return_date date);
    create table public.daily_reports(id uuid primary key,company_id uuid,employee_id uuid,report_date date,campaign_id uuid,
      total_messages integer,interested integer,no_reply integer,not_interested integer,with_them integer,notes text,
      edit_count integer default 0,unique(company_id,employee_id,report_date));
    create table public.employee_customers(id uuid primary key,company_id uuid,employee_id uuid,report_date date,campaign_id uuid,source_report_id uuid,source_kind text);
    create function public.fixture_track_legacy_update() returns trigger language plpgsql as
      $$ begin new.edit_count=old.edit_count+1; return new; end $$;
    create trigger fixture_track_legacy_update before update on public.daily_reports
      for each row execute function public.fixture_track_legacy_update();
    insert into public.companies(id,status) values ('${north}','active'),('${south}','active');
    insert into public.profiles values ('${staff}',true,'active'),('${owner}',true,'active'),('${peer}',true,'active');
    insert into public.company_memberships values ('${north}','${staff}','member','active'),('${south}','${staff}','member','active'),
      ('${north}','${owner}','owner','active'),('${north}','${peer}','member','active');
    insert into public.daily_reports(id,company_id,employee_id,report_date,campaign_id,total_messages,interested,no_reply,not_interested,with_them,notes)
      values ('${northReport}','${north}','${staff}','${today}','${campaign}',4,1,1,1,1,'North original'),
      ('${southReport}','${south}','${staff}','${today}','${otherCampaign}',3,1,1,1,0,'South original');
    insert into public.employee_customers values ('${id(31)}','${north}','${staff}','${today}','${campaign}','${northReport}','daily_report');
  `);
  await q("insert into public.company_enabled_modules values ($1,'reports',true),($2,'reports',false)",[north,south]);
  const viewSql=await draft("20261206_tenant_aware_views");
  await db.exec(viewSql.slice(viewSql.indexOf("create or replace function public.get_company_employee_task_setting"),
    viewSql.indexOf("create or replace view public.monthly_employee_sales_performance")));
  const migration=await draft("20261211_company_employee_report_same_day_edit");
  await db.exec(migration);await db.exec(migration);
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,sig]))[0].allowed,false);
  await db.exec(`grant execute on function ${sig} to service_role`); // Fixture only.
  const call="select report_id,company_id,report_date::text,campaign_id,revision::text from public.update_employee_daily_report_same_day($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)";
  async function edit({actor=staff,company=north,report=northReport,at=today,from=campaign,revision=0,counts=[5,2,1,1],notes="  New words  ",role="service_role"}={}){
    await db.exec("set role "+role);
    try{return await q(call,[actor,company,report,at,from,revision,...counts,notes]);}
    finally{await db.exec("reset role");}
  }
  const summary=()=>q("select notes,with_them,edit_count,tenant_edit_revision::text from public.daily_reports where id=$1",[northReport]).then(rows=>rows[0]);
  for(const role of ["anon","authenticated"])await assert.rejects(edit({role}),{code:"42501"});
  for(const actor of [peer,owner])await assert.rejects(edit({actor}),{code:"42501"});
  await assert.rejects(edit({report:southReport,from:otherCampaign}),{code:"42501"});
  await assert.rejects(edit({at:yesterday}),{code:"22023"});
  const southEdit={company:south,report:southReport,from:otherCampaign,counts:[4,2,1,1]};
  await assert.rejects(edit(southEdit),{code:"42501"});
  await q("delete from public.company_enabled_modules where company_id=$1 and module_key='reports'",[south]);
  await assert.rejects(edit(southEdit),{code:"42501"});
  await assert.rejects(edit({from:otherCampaign}),{code:"42501"});
  await assert.rejects(edit({counts:[4,2,1,1]}),{code:"22023"});
  await q("insert into public.daily_report_exemptions values ($1,$2,$3)",[north,staff,today]);
  await assert.rejects(edit(),{code:"PT409"});
  await q("delete from public.daily_report_exemptions");
  await q("insert into public.daily_report_deferrals values ($1,$2,$3,now()-interval '1 minute',$3)",[north,staff,today]);
  await assert.rejects(edit(),{code:"PT409"});
  await q("update public.daily_report_deferrals set deadline_at=null");
  await assert.rejects(edit(),{code:"PT409"});
  await q("delete from public.daily_report_deferrals");
  await q("update public.employee_customers set campaign_id=$1",[otherCampaign]);
  await assert.rejects(edit(),{code:"PT409"});
  await q("update public.employee_customers set campaign_id=$1",[campaign]);
  assert.deepEqual(await summary(),{notes:"North original",with_them:1,edit_count:0,tenant_edit_revision:"0"});
  const [receipt]=await edit();
  assert.deepEqual(receipt,{report_id:northReport,company_id:north,report_date:today,campaign_id:campaign,revision:"1"});
  await assert.rejects(edit({notes:"stale change"}),{code:"PT409"});
  assert.deepEqual(await edit({revision:1}),[receipt]);
  assert.deepEqual(await summary(),{notes:"New words",with_them:1,edit_count:1,tenant_edit_revision:"1"});
  assert.deepEqual(await q("select notes,with_them from public.daily_reports where id=$1",[southReport]),[{notes:"South original",with_them:0}]);
  assert.deepEqual(await q("select campaign_id,source_report_id from public.employee_customers"),[{campaign_id:campaign,source_report_id:northReport}]);
  await q("update public.daily_reports set notes='external accepted update' where id=$1",[northReport]);
  await assert.rejects(edit({revision:1}),{code:"PT409"});
  assert.equal((await summary()).tenant_edit_revision,"2");
  const preflightFn="public.get_employee_daily_report_same_day_edit(uuid,uuid,date)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,preflightFn]))[0].allowed,false);
  await db.exec(`grant execute on function ${preflightFn} to service_role`); // Fixture only.
  let edgeActor=staff,enabled=false,called=0;
  const edge=buildCompanyDailyReportEditHandler({enabled:()=>enabled,
    getUserClient:()=>({auth:{async getUser(bearer){assert.equal(bearer,"fixture-token");called++;return {data:{user:{id:edgeActor}}};}}}),
    getServiceClient:()=>({async rpc(name,params){
      assert.equal(params.p_actor,edgeActor);
      const common=[params.p_actor,params.p_company,params.p_day];
      await db.exec("set role service_role");
      try{
        if(name==="get_employee_daily_report_same_day_edit")
          return {data:await q("select report_id,company_id,report_date::text,campaign_id,revision,total_messages,interested,no_reply,not_interested,with_them,notes from public.get_employee_daily_report_same_day_edit($1,$2,$3)",common)};
        assert.equal(name,"update_employee_daily_report_same_day");
        return {data:await q(call,[...common.slice(0,2),params.p_report,params.p_day,params.p_campaign,params.p_revision,
          params.p_total,params.p_interested,params.p_no_reply,params.p_not_interested,params.p_notes])};
      }catch(error){return {error};}
      finally{await db.exec("reset role");}
    }})
  });
  const request=body=>edge(new Request("http://127.0.0.1/report-edit",{
    method:"POST",headers:{Authorization:"Bearer fixture-token"},body:JSON.stringify(body)
  }));
  const read={action:"read",company_id:north,report_date:today};
  assert.equal((await request(read)).status,403);assert.equal(called,0);
  enabled=true;edgeActor=peer;
  const noReport=await request(read);assert.equal(noReport.status,200);assert.equal((await noReport.json()).report,null);
  assert.equal((await request({...read,company_id:south})).status,403);
  edgeActor=staff;
  assert.equal((await request({...read,report_date:yesterday})).status,409);
  const ready=await request(read);assert.equal(ready.status,200);
  const opened=(await ready.json()).report;
  assert.equal(opened.report_id,northReport);assert.equal(opened.revision,"2");assert.equal(opened.with_them,1);
  assert.ok(!("employee_id" in opened)&&!("customers" in opened));
  const patch={...read,action:"update",report_id:opened.report_id,campaign_id:opened.campaign_id,revision:opened.revision,
    total_messages:6,interested:2,no_reply:2,not_interested:1,notes:"From handler"};
  assert.equal((await request({...patch,employee_id:peer})).status,400);
  assert.equal((await request({...patch,revision:"1"})).status,409);
  assert.equal((await request({...patch,company_id:south})).status,403);
  const saved=await request(patch);assert.equal(saved.status,200);
  assert.deepEqual(await saved.json(),{success:true,company_id:north,report_date:today,report:{report_id:northReport,campaign_id:campaign,revision:"3"}});
  assert.equal((await request(patch)).status,409);
  assert.equal((await summary()).with_them,1);
  console.log("Same-day Edge: default off, authenticated own-report read, stale conflict and exact update receipt with no customer identities.");
  console.log("Same-day report edit: exact author/company/date/campaign, deadline checks, revision conflict, no-op and links preserved.");
} finally {await db.close();}
