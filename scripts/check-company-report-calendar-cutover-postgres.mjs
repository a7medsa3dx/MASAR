/** Operator-only day handoff with Native PostgreSQL, synthetic data only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [west,east,legacy,employee,second,other]=[1,2,3,4,5,6].map(id);
const instant="2026-12-01T00:30:00Z";
const sql=await readFile(new URL("../supabase/checks/company_report_calendar_preflight.sql",import.meta.url),"utf8");
const labels=["companies","company_workspace_settings","daily_reports","ad_campaigns","daily_report_exemptions","daily_report_deferrals"];
const query=async(company,zone,at)=> (await db.query(sql,[company,zone,at])).rows[0];
async function read(company,zone,at=instant,filtered=false){
  await db.query("begin read only");
  try{
    await db.query("set local datestyle = 'SQL, DMY'; set local timezone = 'Pacific/Auckland'");
    if(filtered)await db.query("set local role authenticated");
    return await query(company,zone,at);
  }finally{await db.query("rollback");}
}
try {
  await db.connect();
  await db.query(`create table public.companies(id uuid primary key,status text,slug text unique);
    create table public.company_workspace_settings(company_id uuid primary key,timezone text);
    create table public.daily_reports(id int primary key,company_id uuid,employee_id uuid,report_date date);
    create table public.ad_campaigns(id int primary key,company_id uuid,status text,archived_at timestamptz,starts_on date,ends_on date);
    create table public.daily_report_exemptions(company_id uuid,employee_id uuid,report_date date);
    create table public.daily_report_deferrals(company_id uuid,employee_id uuid,report_date date,deadline_at timestamptz);
    insert into public.companies values ('${west}','active','fixture-west'),('${east}','active','fixture-east'),
      ('${legacy}','active','el-lithy-group');
    insert into public.company_workspace_settings values ('${west}','America/Los_Angeles'),
      ('${east}','Asia/Tokyo'),('${legacy}','Africa/Cairo');
    insert into public.daily_reports values (1,'${west}','${employee}','2026-11-30'),
      (2,'${west}','${employee}','2026-12-01'),(3,'${west}','${second}','2026-11-30'),
      (4,'${west}','${second}','2026-11-30'),(5,'${west}',null,'2026-12-01'),
      (6,'${east}','${other}','2026-12-01'),(7,'${west}','${employee}','2026-11-29');
    insert into public.ad_campaigns values
      (1,'${west}','open',null,'2026-11-30','2026-11-30'),
      (2,'${west}','open',null,'2026-12-01',null),
      (3,'${west}','open',null,'2026-11-01',null),
      (4,'${west}','open','2026-11-01T00:00:00Z','2026-11-01',null),
      (5,'${west}','closed',null,'2026-11-01',null),
      (6,'${east}','open',null,'2026-11-01',null);
    insert into public.daily_report_exemptions values ('${west}','${employee}','2026-11-30'),
      ('${west}','${second}','2026-12-01'),('${west}','${second}','2026-11-29');
    insert into public.daily_report_deferrals values ('${west}','${employee}','2026-12-01',null),
      ('${west}','${second}','2026-11-30','infinity'),('${west}','${employee}','2026-11-30','2026-12-02T02:00:00Z'),
      ('${west}','${employee}','2026-11-29',null);`);
  await db.query("alter table public.daily_reports enable row level security");
  await db.query("grant select on "+labels.map(x=>"public."+x).join(",")+" to authenticated");
  await db.query("create policy fixture_limited on public.daily_reports for select to authenticated using (false)");
  const dump=()=>Promise.all(labels.map(t=>db.query("select * from public."+t+" order by 1").then(r=>r.rows)));
  const before=await dump();
  assert.deepEqual(await read(west,"America/Los_Angeles"),{
    scope_state:"verified_scope",cairo_day:"2026-12-01",company_day:"2026-11-30",day_mismatch:true,
    cairo_day_reports:2,company_day_reports:3,unresolved_report_owners:1,duplicate_employee_days:1,employees_on_both_days:1,
    cairo_open_campaigns:2,company_open_campaigns:2,campaign_window_mismatches:2,
    exemptions_in_either_day:2,deferrals_in_either_day:3,unverified_deferral_deadlines:2,
    snapshot_clear:false,release_review_still_required:true,
  });
  const ready=await read(east,"Asia/Tokyo");
  assert.equal(ready.day_mismatch,false);assert.equal(ready.cairo_day_reports,1);assert.equal(ready.company_day_reports,1);
  assert.equal(ready.employees_on_both_days,0);assert.equal(ready.snapshot_clear,true);assert.equal(ready.release_review_still_required,true);
  for(const [reply,state] of [
    [await read(west,"UTC"),"timezone_unverified"],[await read(west,"America/Los_Angeles",null),"invalid_cutover_instant"],
    [await read(west,"America/Los_Angeles","infinity"),"invalid_cutover_instant"],
    [await read(legacy,"Africa/Cairo"),"legacy_company_excluded"],[await read(other,"UTC"),"company_unavailable"],
    [await read(west,"America/Los_Angeles",instant,true),"insufficient_visibility"],
    [await query(west,"America/Los_Angeles",instant),"read_only_required"],
  ]){
    assert.equal(reply.scope_state,state);
    assert.equal(reply.cairo_day_reports,null);assert.equal(reply.exemptions_in_either_day,null);
    assert.equal(reply.campaign_window_mismatches,null);assert.equal(reply.snapshot_clear,false);
  }
  assert.deepEqual(await dump(),before);
  console.log("Reports cutover preflight: bounded two-day aggregates, duplicate candidates, campaign set and exceptions, hidden under filtered RLS, no writes or release approval.");
}finally{await db.end();}
