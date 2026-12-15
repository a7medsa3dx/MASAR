import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {buildCompanyEmployeeDailyReportHandler} from "../supabase/functions/company-employee-daily-report/handler.mjs";
import {buildCompanyDailyReportEditHandler} from "../supabase/functions/company-employee-daily-report-edit/handler.mjs";

const [northCampaign,southCampaign]=[91,92].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
const draft=name=>readFile(new URL("../supabase/drafts/20261211_company_employee_report_"+name+".sql.draft",import.meta.url),"utf8");

export async function prepareDailyReportHttpFixture(db,north,south){
  await db.query(`create table public.daily_reports (
    id uuid primary key default gen_random_uuid(),company_id uuid not null,employee_id uuid not null,
    report_date date not null,campaign_id uuid not null,campaign_title_snapshot text,
    total_messages integer,interested integer,no_reply integer,not_interested integer,with_them integer,notes text,
    unique(company_id,employee_id,report_date));
    create table public.ad_campaigns(id uuid primary key,company_id uuid,title text,status text,starts_on date,ends_on date,archived_at timestamptz);
    create table public.daily_report_exemptions(company_id uuid,employee_id uuid,report_date date);
    create table public.daily_report_deferrals(company_id uuid,employee_id uuid,report_date date,deadline_at timestamptz,return_date date);
    create table public.employee_customers(id uuid primary key,company_id uuid,employee_id uuid,
      report_date date,campaign_id uuid,source_report_id uuid,source_kind text);`);
  await db.query(`insert into public.ad_campaigns(id,company_id,title,status,starts_on) values
     ($1,$3,'Fixture North campaign','open',current_date-1),($2,$4,'Fixture South campaign','open',current_date-1)`,
    [northCampaign,southCampaign,north,south]);
  await db.query(await draft("initial_submit"));
  await db.query(await draft("same_day_edit"));
  // The staged drafts intentionally lack these grants. Apply only in the
  // disposable database to exercise the same HTTP RPCs as the handlers.
  await db.query(`grant execute on function
    public.submit_employee_daily_report_initial(uuid,uuid,date,uuid,integer,integer,integer,integer,integer,text),
    public.get_employee_daily_report_same_day_edit(uuid,uuid,date),
    public.update_employee_daily_report_same_day(uuid,uuid,uuid,date,uuid,bigint,integer,integer,integer,integer,text)
    to service_role`);
}

export async function checkDailyReportHttp({db,restOrigin,authOrigin,north,south,sessions,fixtureServiceToken}){
  const req=(url,options)=>fetch(url,{redirect:"error",signal:AbortSignal.timeout(2500),...options});
  const options={enabled:()=>true,allowedOrigins:[restOrigin],
    getUserClient:()=>({auth:{getUser:async token=>{
      const r=await req(authOrigin+"/user",{headers:{Authorization:"Bearer "+token}});
      const data=await r.json();return r.ok?{data:{user:data}}:{error:data};
    }}}),
    getServiceClient:()=>({rpc:async(name,args)=>{
      const r=await req(restOrigin+"/rpc/"+name,{method:"POST",headers:{
        Authorization:"Bearer "+fixtureServiceToken,"Content-Type":"application/json"},body:JSON.stringify(args)});
      const data=await r.json();return r.ok?{data}:{error:data};
    }}),
  };
  const submit=buildCompanyEmployeeDailyReportHandler(options);
  const edit=buildCompanyDailyReportEditHandler(options);
  const call=async(handler,i,body)=>{
    const r=await handler(new Request(restOrigin+"/fixture/report",{method:"POST",
      headers:{Origin:restOrigin,Authorization:"Bearer "+sessions[i].token},body:JSON.stringify(body)}));
    return [r.status,await r.json()];
  };
  const today=(await db.query("select (statement_timestamp() at time zone 'Africa/Cairo')::date::text as day")).rows[0].day;
  const counts={total_messages:5,interested:2,no_reply:2,not_interested:1,with_them:0,notes:"Initial fixture"};
  const northInput={company_id:north,campaign_id:northCampaign,report_date:today,...counts};
  const southInput={...northInput,company_id:south,campaign_id:southCampaign,notes:"South initial"};
  const submitDenied=[403,{code:"REPORT_SUBMISSION_UNAVAILABLE"}];
  const editDenied=[403,{code:"REPORT_EDIT_UNAVAILABLE"}];
  const setting=async(company,editor,enabled,module="reports")=>db.query(
    `insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values ($1,$2,$3,$4)
      on conflict (company_id,module_key) do update set enabled=excluded.enabled`,[company,module,enabled,editor]);
  await setting(north,sessions[2].userId,true,"sales");
  await setting(south,sessions[3].userId,false);
  assert.deepEqual(await call(submit,0,northInput),submitDenied); // No Reports row, even with Sales.
  assert.deepEqual(await call(submit,1,southInput),submitDenied);
  assert.equal((await db.query("select count(*)::int as n from public.daily_reports")).rows[0].n,0);
  await setting(north,sessions[2].userId,true);
  await setting(south,sessions[3].userId,true);
  const [n,northReceipt]=await call(submit,0,northInput);
  const [s,southReceipt]=await call(submit,1,southInput);
  assert.equal(n,201);assert.equal(s,201);
  assert.notEqual(northReceipt.report_id,southReceipt.report_id);
  assert.deepEqual(await call(submit,0,northInput),[409,{code:"REPORT_RELOAD_REQUIRED"}]);
  const read={action:"read",company_id:north,report_date:today};
  const [opened,before]=await call(edit,0,read);
  assert.equal(opened,200);
  assert.deepEqual(before.report,{report_id:northReceipt.report_id,campaign_id:northCampaign,revision:"0",...counts});
  const patch={...read,action:"update",report_id:northReceipt.report_id,campaign_id:northCampaign,revision:before.report.revision,
    total_messages:6,interested:3,no_reply:2,not_interested:1,notes:"Verified edit"};
  await setting(north,sessions[2].userId,false);
  assert.deepEqual(await call(edit,0,patch),editDenied);
  assert.deepEqual(await call(edit,0,read),[200,before]); // Existing report stays visible.
  await db.query("delete from public.company_enabled_modules where company_id=$1 and module_key='reports'",[north]);
  assert.deepEqual(await call(edit,0,patch),editDenied);
  await setting(north,sessions[2].userId,true);
  const [saved,after]=await call(edit,0,patch);
  assert.equal(saved,200);
  assert.deepEqual(after.report,{report_id:northReceipt.report_id,campaign_id:northCampaign,revision:"1"});
  assert.deepEqual(await call(edit,0,patch),[409,{code:"REPORT_RELOAD_REQUIRED"}]);
  assert.deepEqual(await call(edit,0,{...patch,revision:"1"}),[200,after]);
  const [,current]=await call(edit,0,read);
  assert.equal(current.report.notes,"Verified edit");
  assert.equal(current.report.interested,3);
  const [,other]=await call(edit,1,{...read,company_id:south});
  assert.equal(other.report.revision,"0");assert.equal(other.report.notes,"South initial");
  assert.deepEqual((await db.query("select notes,tenant_edit_revision::text as revision from public.daily_reports order by company_id")).rows,
    [{notes:"Verified edit",revision:"1"},{notes:"South initial",revision:"0"}]);
  assert.equal((await db.query("select count(*)::int as n from public.employee_customers")).rows[0].n,0);
  await setting(south,sessions[3].userId,false);
  const southPatch={...patch,company_id:south,report_id:southReceipt.report_id,campaign_id:southCampaign,revision:"0"};
  assert.deepEqual(await call(edit,1,southPatch),editDenied);
  const oldSlug=(await db.query("select slug from public.companies where id=$1",[south])).rows[0].slug;
  await db.query("update public.companies set slug='el-lithy-group' where id=$1",[south]);
  try {
    const [legacyStatus]=await call(edit,1,southPatch);
    assert.equal(legacyStatus,200);
  } finally {
    await db.query("update public.companies set slug=$2 where id=$1",[south,oldSlug]);
  }
  console.log("Reports module through real local Auth and PostgREST: missing or disabled blocks writes, not readback; exact legacy scope preserved.");
  console.log("Real Auth and PostgREST through report handlers: first save, duplicate denial, same-day edit, stale protection, and company-scoped readback.");
}
