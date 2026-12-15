/** Exact report/customer/alert associations through real drafts with synthetic data only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeeDailyReportHandler} from "../supabase/functions/company-employee-daily-report/handler.mjs";
import {buildCompanyEmployeeAssignmentResponseHandler} from "../supabase/functions/company-employee-assignment-response/handler.mjs";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
const db=await createFixtureClient();
await db.connect();
await db.query("set search_path to public, auth");
const exec=sql=>db.query(sql);
const draft = name => readFile(new URL(`../supabase/drafts/${name}.sql.draft`,import.meta.url),"utf8");
const ids = Array.from({length:9},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`);
const [owner,employee,otherOwner,otherEmployee,otherCompany,report,altReport,otherReport,campaign] = ids;
try {
  const [{today,prior,tomorrow}] = (await db.query(`select
    ((now() at time zone 'Africa/Cairo')::date)::text as today,
    ((now() at time zone 'Africa/Cairo')::date-1)::text as prior,
    ((now() at time zone 'Africa/Cairo')::date+1)::text as tomorrow`)).rows;
  await exec(`
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; end $roles$;
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; end $roles$;
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $roles$;
    create schema auth;
    create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create table public.company_settings (id boolean primary key, company_name text);
    create table public.profiles (id uuid primary key, role text not null, active boolean not null,
      employee_code text,full_name text,job_title text,created_at timestamptz not null default now());
    insert into public.company_settings values (true,'Fixture North');
    insert into public.profiles (id,role,active,employee_code) values ('${owner}','owner',true,'ADMIN001'),('${employee}','employee',true,'EMP001');
  `);
  await exec(await draft("20261205_workspace_membership_foundation"));
  const [{id:company}] = (await db.query("select id from public.companies where slug='fixture-north'")).rows;
  await exec(`
    create table public.company_workspace_settings(company_id uuid primary key);
    alter table public.company_workspace_settings enable row level security;
    insert into public.profiles(id,role,active) values ('${otherOwner}','owner',true),('${otherEmployee}','employee',true);
    insert into public.companies (id,name,slug,created_by) values ('${otherCompany}','Fixture South','fixture-south','${otherOwner}');
    insert into public.company_memberships (company_id,user_id,role) values
      ('${otherCompany}','${otherOwner}','owner'),('${otherCompany}','${otherEmployee}','member');
    create table public.daily_reports (
      id uuid primary key,company_id uuid not null,employee_id uuid not null,report_date date,campaign_id uuid);
    create table public.employee_customers (
      id int primary key,company_id uuid not null,employee_id uuid not null,report_date date,campaign_id uuid,
      source_report_id uuid,source_kind text,phone text,whatsapp_username text,notes text);
    create table public.ad_campaigns (
      id uuid primary key, company_id uuid not null, status text, starts_on date, ends_on date, archived_at timestamptz);
    insert into public.ad_campaigns values ('${campaign}','${company}','open','${prior}',null,null);
    create table public.daily_report_exemptions (company_id uuid,employee_id uuid,report_date date);
    create table public.daily_report_deferrals (company_id uuid,employee_id uuid,report_date date,deadline_at timestamptz,return_date date);
    insert into public.daily_report_exemptions values ('${company}','${employee}','${today}');
    insert into public.daily_report_deferrals values
      ('${company}','${employee}','${today}','${tomorrow}T16:00:00Z','${tomorrow}');
    create table public.manager_alerts (
      id int primary key,company_id uuid not null,ref_id text,kind text,is_read boolean,created_at timestamptz);
    insert into public.manager_alerts values
      (1,'${company}','${report}','new_report',false,now()),
      (2,'${company}','${otherReport}','new_report',false,now()),
      (3,'${company}','${altReport}','other',false,now()),
      (4,'${otherCompany}','${otherReport}','report_edited',true,now());
    create table public.employee_task_settings (
      company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,effective_from date,updated_at timestamptz);
    insert into public.daily_reports values
      ('${report}','${company}','${employee}','${today}','${campaign}'),
      ('${altReport}','${company}','${employee}','${prior}',null),
      ('${otherReport}','${otherCompany}','${otherEmployee}','${today}',null);
    insert into public.employee_customers (id,company_id,employee_id,report_date,campaign_id,source_report_id,source_kind,phone)
    values
      (1,'${company}','${employee}','${today}','${campaign}','${report}','daily_report','0001'),
      (2,'${company}','${employee}','${today}','${campaign}',null,'legacy','0002'),
      (3,'${company}','${employee}','${today}',null,'${report}','daily_report','0003'),
      (4,'${company}','${employee}','${prior}',null,'${altReport}','legacy','0004'),
      (5,'${otherCompany}','${otherEmployee}','${today}',null,'${otherReport}','daily_report','0005'),
      (6,'${company}','${employee}','${today}','${campaign}','${report}','manual','0006');
  `);
  await exec(await draft("20261205_workspace_membership_rls"));
  for (const table of ["employee_customers","daily_reports","employee_task_settings","manager_alerts"]) {
    await exec(`alter table public.${table} enable row level security;
      grant select on public.${table} to authenticated;
      create policy fixture_read on public.${table} for select to authenticated
      using (private.has_active_company_membership(company_id));`);
  }
  const tenantViews = await draft("20261206_tenant_aware_views");
  const helper = tenantViews.slice(tenantViews.indexOf("create or replace function public.get_company_employee_task_setting"),
    tenantViews.indexOf("create or replace view public.monthly_employee_sales_performance"));
  await exec(helper);
  await exec(await draft("20261211_company_report_linked_customers"));
  await exec(await draft("20261211_company_report_alerts"));
  await exec(await draft("20261211_company_employee_report_write_context"));
  assert.equal((await db.query(`select has_function_privilege(
    'authenticated','private.company_employee_report_write_context(uuid,date)','execute') as exposed`)).rows[0].exposed,false);
  async function context(actor,workspace,date=today) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor??""]);
    return (await db.query("select private.company_employee_report_write_context($1,$2) as c",[workspace,date])).rows[0].c;
  }
  const ctx=await context(employee,company);
  assert.equal(ctx.employee_id,employee);
  assert.equal(ctx.report_id,report);
  assert.equal(ctx.existing_campaign_id,campaign);
  assert.equal(ctx.open_campaign_id,campaign);
  assert.equal(ctx.exempt,true);
  assert.equal(ctx.legacy_return_date,tomorrow);
  assert.equal(ctx.daily_reports_required,true);
  assert.equal((await context(otherEmployee,otherCompany)).open_campaign_id,null);
  for (const args of [[employee,otherCompany],[owner,company],[null,company]]) {
    await assert.rejects(()=>context(...args), error=>error?.code==="42501");
  }
  await assert.rejects(()=>context(employee,company,"infinity"), error=>error?.code==="22023");
  async function read(user, role="authenticated", alerts=false) {
    assert.ok(["anon","authenticated"].includes(role));
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??""]);
      return (await db.query(alerts ? "select id from public.company_report_alerts order by id"
        : "select customer_id as id from public.company_report_linked_customers order by customer_id")).rows.map(row=>row.id);
    } finally {
      await exec('reset role; reset "request.jwt.claim.sub"');
    }
  }
  assert.deepEqual(await read(owner),[1,4]);
  assert.deepEqual(await read(otherOwner),[5]);
  assert.deepEqual(await read(employee),[]);
  await assert.rejects(()=>read(null,"anon"), error=>error?.code==="42501");
  assert.deepEqual(await read(owner,"authenticated",true),[1]);
  assert.deepEqual(await read(otherOwner,"authenticated",true),[4]);
  assert.deepEqual(await read(employee,"authenticated",true),[]);
  await assert.rejects(()=>read(null,"anon",true), error=>error?.code==="42501");
  await db.query(`insert into public.employee_task_settings values
    ($1,$2,'reports_visible_to_manager','false'::jsonb,'${prior}',now())`,[company,employee]);
  assert.deepEqual(await read(owner),[]);
  assert.deepEqual(await read(otherOwner),[5]);
  assert.deepEqual(await read(owner,"authenticated",true),[]);
  assert.deepEqual(await read(otherOwner,"authenticated",true),[4]);
  await db.query(`insert into public.employee_task_settings values
    ($1,$2,'daily_reports_required','false'::jsonb,'${prior}',now())`,[company,employee]);
  assert.equal((await context(employee,company)).daily_reports_required,false);
  assert.equal((await db.query("select count(*)::int as n from public.daily_reports")).rows[0].n,3);
  const northEmpty="00000000-0000-4000-8000-000000000030", southCampaign="00000000-0000-4000-8000-000000000031";
  await exec(`
    alter table public.daily_reports add column total_messages integer, add column interested integer,
      add column no_reply integer, add column not_interested integer, add column with_them integer;
    alter table public.ad_campaigns enable row level security;
    grant select on public.ad_campaigns,public.profiles to authenticated;
    create policy fixture_campaign_read on public.ad_campaigns for select to authenticated
      using (private.has_active_company_membership(company_id));
    insert into public.ad_campaigns values
      ('${northEmpty}','${company}','closed','${prior}','${today}',now()),
      ('${southCampaign}','${otherCompany}','open','${prior}',null,null);
    update public.daily_reports set total_messages=8,interested=2,no_reply=3,not_interested=2,with_them=1
      where id='${report}';
    update public.daily_reports set campaign_id='${southCampaign}',total_messages=100,interested=20,no_reply=10,
      not_interested=40,with_them=30 where id='${otherReport}';
    insert into public.daily_reports values
      ('00000000-0000-4000-8000-000000000032','${otherCompany}','${otherEmployee}','${today}','${campaign}',600,600,0,0,0),
      ('00000000-0000-4000-8000-000000000033','${company}','${employee}','${tomorrow}','${campaign}',999,999,0,0,0),
      ('00000000-0000-4000-8000-000000000034','${company}','${employee}',date '${prior}'-1,'${campaign}',999,999,0,0,0);
  `);
  await exec(await draft("20261211_company_campaign_report_metrics"));
  const stats=async (user,role="authenticated")=>{
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??""]);
      return (await db.query(`select campaign_id,reports_count::int as reports,total_messages::int as messages,
        interested::int,no_reply::int,not_interested::int,with_them::int
        from public.company_campaign_report_metrics order by campaign_id`)).rows;
    } finally {
      await exec('reset role; reset "request.jwt.claim.sub"');
    }
  };
  const noReports=id=>({campaign_id:id,reports:0,messages:0,interested:0,no_reply:0,not_interested:0,with_them:0});
  assert.deepEqual(await stats(owner),[noReports(campaign),noReports(northEmpty)]);
  assert.deepEqual(await stats(otherOwner),[{
    campaign_id:southCampaign,reports:1,messages:100,interested:20,no_reply:10,not_interested:40,with_them:30
  }]);
  // Only the current effective visibility value is used; a future flip is ignored.
  await db.query(`insert into public.employee_task_settings values
    ($1,$2,'reports_visible_to_manager','true'::jsonb,'${today}',now()),
    ($1,$2,'reports_visible_to_manager','false'::jsonb,'${tomorrow}',now())`,[company,employee]);
  assert.deepEqual(await stats(owner),[{
    campaign_id:campaign,reports:1,messages:8,interested:2,no_reply:3,not_interested:2,with_them:1
  },noReports(northEmpty)]);
  assert.deepEqual(await stats(employee),[]);
  await assert.rejects(()=>stats(null,"anon"),error=>error?.code==="42501");
  // Exercise the real private first-insert transaction, not a mock writer.
  const writer="00000000-0000-4000-8000-000000000041";
  await exec(`
    -- Remove the deliberately inconsistent historical metrics fixture before
    -- testing the exact uniqueness prerequisite for first submission.
    delete from public.daily_reports where id='00000000-0000-4000-8000-000000000032';
    alter table public.daily_reports alter column id set default gen_random_uuid();
    alter table public.daily_reports add column campaign_title_snapshot text, add column notes text,
      add column fixture_insert_trigger boolean not null default false,
      add unique (company_id,employee_id,report_date);
    alter table public.ad_campaigns add column title text;
    update public.ad_campaigns set title='Fixture North campaign' where id='${campaign}';
    update public.ad_campaigns set title='Fixture South campaign' where id='${southCampaign}';
    insert into public.profiles(id,role,active,account_status) values ('${writer}','employee',true,'active');
    insert into public.company_memberships(company_id,user_id,role) values
      ('${company}','${writer}','member'),('${otherCompany}','${writer}','member');
    create function public.fixture_report_insert_trigger() returns trigger language plpgsql as
      $$ begin new.fixture_insert_trigger=true; return new; end $$;
    create trigger fixture_report_insert before insert on public.daily_reports for each row
      execute function public.fixture_report_insert_trigger();`);
  await exec(await draft("20261212_company_enabled_modules"));
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values ($1,'reports',true,$3),($2,'reports',true,$3)",[company,otherCompany,writer]);
  await exec(await draft("20261211_company_employee_report_initial_submit"));
  const fn="private.submit_initial_company_employee_report(uuid,date,uuid,integer,integer,integer,integer,integer,text)";
  const submitSql="select private.submit_initial_company_employee_report($1,$2,$3,$4,$5,$6,$7,$8,$9) as id";
  for(const role of ["anon","authenticated","service_role"]){
    const {allowed}=(await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,fn])).rows[0];
    assert.equal(allowed,false);
  }
  async function submit({actor=writer,workspace=company,day=today,expected=campaign,counts=[6,3,2,1,0],notes="  تجربة  "}={}){
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor??""]);
    return (await db.query(submitSql,[workspace,day,expected,...counts,notes])).rows[0].id;
  }
  for(const actor of [owner,otherEmployee,null]){
    await assert.rejects(submit({actor}),{code:"42501"});
  }
  await assert.rejects(submit({actor:employee}),{code:"42501"}); // reporting requirement is off
  for(const day of [prior,tomorrow,null]){
    await assert.rejects(submit({day}),{code:"22023"});
  }
  for(const counts of [[5,3,2,1,0],[6,-1,2,5,0],[2147483647,2147483647,2147483647,0,0]]){
    await assert.rejects(submit({counts}),{code:"22023"});
  }
  await assert.rejects(submit({notes:"a".repeat(4001)}),{code:"22023"});
  await assert.rejects(submit({expected:southCampaign}),{code:"PT409"});
  await assert.rejects(submit({counts:[7,3,2,1,1]}),{code:"PT409"});
  await db.query("update public.profiles set active=false where id=$1",[writer]);
  await assert.rejects(submit(),{code:"42501"});
  await db.query("update public.profiles set active=true where id=$1",[writer]);
  await db.query("update public.ad_campaigns set status='closed' where id=$1",[campaign]);
  await assert.rejects(submit(),{code:"PT409"});
  await db.query("update public.ad_campaigns set status='open' where id=$1",[campaign]);
  const northId=await submit();
  await assert.rejects(submit({counts:[12,6,4,2,0]}),{code:"PT409"});
  const southId=await submit({workspace:otherCompany,expected:southCampaign});
  assert.notEqual(northId,southId);
  const rows=(await db.query(`select id,employee_id,company_id,campaign_id,campaign_title_snapshot,
    report_date::text,notes,total_messages,fixture_insert_trigger from public.daily_reports where employee_id=$1`,[writer])).rows;
  assert.equal(rows.length,2);
  for(const [id,company_id,campaign_id,campaign_title_snapshot] of [[northId,company,campaign,"Fixture North campaign"],
    [southId,otherCompany,southCampaign,"Fixture South campaign"]]){
    assert.deepEqual(rows.find(row=>row.id===id),{id,employee_id:writer,company_id,campaign_id,campaign_title_snapshot,
      report_date:today,notes:"تجربة",total_messages:6,fixture_insert_trigger:true});
  }
  console.log("Employee report initial submission: tenant, campaign, current Cairo day, counts and no overwrites.");
  // The deployment draft must expose nothing by default. Open only the
  // adapter's service role in this ephemeral synthetic database to test it.
  const edgeWriter="00000000-0000-4000-8000-000000000043";
  const edgeFn="public.submit_employee_daily_report_initial(uuid,uuid,date,uuid,integer,integer,integer,integer,integer,text)";
  for(const role of ["anon","authenticated","service_role"]){
    const {allowed}=(await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,edgeFn])).rows[0];
    assert.equal(allowed,false);
  }
  await exec(`
    insert into public.profiles(id,role,active,account_status) values ('${edgeWriter}','employee',true,'active');
    insert into public.company_memberships(company_id,user_id,role) values
      ('${company}','${edgeWriter}','member'),('${otherCompany}','${edgeWriter}','member');`);
  await exec(`grant execute on function ${edgeFn} to service_role`);
  let tokenActor=edgeWriter,activated=false,authCalls=0,rpcCalls=0;
  const handler=buildCompanyEmployeeDailyReportHandler({
    enabled:()=>activated,
    getUserClient:()=>({auth:{async getUser(token){
      authCalls++;assert.equal(token,"synthetic-session");return {data:{user:{id:tokenActor}}};
    }}}),
    getServiceClient:()=>({async rpc(name,args){
      rpcCalls++;assert.equal(name,"submit_employee_daily_report_initial");
      assert.equal(args.p_actor,tokenActor);
      const values=[args.p_actor,args.p_company_id,args.p_expected_day,args.p_expected_campaign_id,args.p_total,
        args.p_interested,args.p_no_reply,args.p_not_interested,args.p_with_them,args.p_notes];
      await exec("set role service_role");
      try{
        const {rows}=await db.query(
          "select report_id,company_id,report_date::text,campaign_id from public.submit_employee_daily_report_initial($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",values);
        return {data:rows,error:null};
      }catch(error){return {error};}
      finally{await exec("reset role");}
    }})
  });
  const reportRequest=(updates={})=>handler(new Request("http://127.0.0.1/report",{
    method:"POST",headers:{Authorization:"Bearer synthetic-session"},body:JSON.stringify({
      company_id:company,report_date:today,campaign_id:campaign,total_messages:6,interested:3,no_reply:2,
      not_interested:1,with_them:0,notes:null,...updates,
    })
  }));
  assert.equal((await reportRequest()).status,403);
  assert.equal(authCalls,0);assert.equal(rpcCalls,0);
  activated=true;
  assert.equal((await reportRequest({employee_id:owner})).status,400);
  assert.equal((await reportRequest({total_messages:7,with_them:1})).status,409);
  assert.equal(rpcCalls,0);
  tokenActor=owner;
  assert.equal((await reportRequest()).status,403);
  tokenActor=edgeWriter;
  assert.equal((await reportRequest({campaign_id:southCampaign})).status,409);
  assert.equal((await reportRequest({report_date:prior})).status,409);
  const inserted=await reportRequest();
  assert.equal(inserted.status,201);
  const receipt=await inserted.json();
  assert.equal(receipt.company_id,company);assert.equal(receipt.campaign_id,campaign);assert.equal(receipt.report_date,today);
  assert.equal((await reportRequest()).status,409);
  const separate=await reportRequest({company_id:otherCompany,campaign_id:southCampaign});
  assert.equal(separate.status,201);assert.notEqual((await separate.json()).report_id,receipt.report_id);
  assert.equal((await db.query("select count(*)::int as n from public.daily_reports where employee_id=$1",[edgeWriter])).rows[0].n,2);
  console.log("Report Edge adapter: approved test-only service grant, active employee, exact initial company/campaign, and conflict without overwrite.");
  const assignmentNorth="00000000-0000-4000-8000-000000000051",assignmentSouth="00000000-0000-4000-8000-000000000052";
  await exec(`
    create table public.customer_assignments(id uuid primary key,company_id uuid,assigned_to uuid,
      phone text,whatsapp_username text,assigned_at timestamptz,result text,manager_note text);
    alter table public.customer_assignments enable row level security;
    insert into public.customer_assignments values
      ('${assignmentNorth}','${company}','${writer}',null,'north-fixture',now(),null,'not projected'),
      ('${assignmentSouth}','${otherCompany}','${writer}',null,'south-fixture',now(),null,'not projected'),
      ('00000000-0000-4000-8000-000000000053','${company}','${writer}',null,'resolved-fixture',now(),'complete','not projected'),
      ('00000000-0000-4000-8000-000000000054','${company}','${employee}',null,'another-employee',now(),null,'not projected');
    insert into public.employee_task_settings(company_id,employee_id,setting_key,setting_value,effective_from,updated_at)
      values ('${otherCompany}','${writer}','customer_assignment_enabled','false','${today}',now());
  `);
  await exec(await draft("20261211_company_employee_pending_assignments"));
  const listPending=async (actor,workspace,page=0,role="authenticated")=>{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor??""]);
    await exec("set role "+role);
    try{return (await db.query("select id,company_id,assigned_to,whatsapp_username from public.list_company_employee_pending_assignments($1,$2)",[workspace,page])).rows;}
    finally{await exec("reset role");}
  };
  assert.deepEqual(await listPending(writer,company),[{id:assignmentNorth,company_id:company,assigned_to:writer,whatsapp_username:"north-fixture"}]);
  assert.deepEqual(await listPending(writer,otherCompany),[]);
  await db.query("update public.employee_task_settings set setting_value='true' where company_id=$1 and employee_id=$2 and setting_key='customer_assignment_enabled'",[otherCompany,writer]);
  assert.deepEqual(await listPending(writer,otherCompany),[{id:assignmentSouth,company_id:otherCompany,assigned_to:writer,whatsapp_username:"south-fixture"}]);
  await assert.rejects(listPending(otherEmployee,company),{code:"42501"});
  await assert.rejects(listPending(owner,company),{code:"42501"});
  await assert.rejects(listPending(null,company,0,"anon"),{code:"42501"});
  await assert.rejects(listPending(writer,company,100),{code:"22023"});
  assert.deepEqual(await listPending(writer,company,1),[]);
  console.log("Pending assignments SQL: active member only, exact company/employee, trusted task setting, no resolved rows.");
  const customerNorth="00000000-0000-4000-8000-000000000061",customerSouth="00000000-0000-4000-8000-000000000062";
  const badLink="00000000-0000-4000-8000-000000000063";
  await exec(`
    create table public.master_customers(id uuid primary key,company_id uuid not null);
    insert into public.master_customers values ('${customerNorth}','${company}'),('${customerSouth}','${otherCompany}');
    alter table public.customer_assignments add column employee_note text,add column master_customer_id uuid,
      add column fixture_updates integer not null default 0;
    update public.customer_assignments set master_customer_id=case when company_id='${company}'
      then '${customerNorth}'::uuid else '${customerSouth}'::uuid end;
    insert into public.customer_assignments
      (id,company_id,assigned_to,whatsapp_username,assigned_at,master_customer_id)
    values ('${badLink}','${company}','${writer}','wrong-tenant-customer-legacy-row',now(),'${customerSouth}');
    create function public.fixture_assignment_update() returns trigger language plpgsql as
      $$ begin new.fixture_updates=old.fixture_updates+1; return new; end $$;
    create trigger fixture_assignment_update before update on public.customer_assignments for each row
      execute function public.fixture_assignment_update();
  `);
  await exec(await draft("20261211_company_employee_assignment_initial_response"));
  for(const role of ["anon","authenticated","service_role"]){
    const grants=(await db.query(`select has_function_privilege(
      $1,'private.respond_to_company_customer_assignment(uuid,uuid,text,text)','execute') as allowed`,[role])).rows;
    assert.equal(grants[0].allowed,false);
  }
  const respond=async ({actor=writer,workspace=company,id=assignmentNorth,result="accepted",note="  متابعة  "}={})=>{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor??""]);
    return (await db.query("select private.respond_to_company_customer_assignment($1,$2,$3,$4) as id",[workspace,id,result,note])).rows[0].id;
  };
  for(const actor of [null,owner,otherEmployee])await assert.rejects(respond({actor}),{code:"42501"});
  await assert.rejects(respond({actor:employee}),{code:"PT409"});
  await assert.rejects(respond({id:assignmentSouth}),{code:"PT409"});
  await assert.rejects(respond({id:badLink}),{code:"PT409"});
  for(const result of ["unknown","",null])await assert.rejects(respond({result}),{code:"22023"});
  await assert.rejects(respond({note:"a".repeat(2001)}),{code:"22023"});
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[company,writer]);
  await assert.rejects(respond(),{code:"42501"});
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[company,writer]);
  await db.query("update public.employee_task_settings set setting_value='false' where company_id=$1 and employee_id=$2 and setting_key='customer_assignment_enabled'",[otherCompany,writer]);
  await assert.rejects(respond({workspace:otherCompany,id:assignmentSouth}),{code:"42501"});
  await db.query("update public.employee_task_settings set setting_value='true' where company_id=$1 and employee_id=$2 and setting_key='customer_assignment_enabled'",[otherCompany,writer]);
  assert.equal(await respond(),assignmentNorth);
  await assert.rejects(respond({result:"refused",note:"Overwrite denied"}),{code:"PT409"});
  assert.equal(await respond({workspace:otherCompany,id:assignmentSouth,result:"no_answer",note:"   "}),assignmentSouth);
  const replies=(await db.query(`select id,result,employee_note,assigned_to,master_customer_id,fixture_updates
    from public.customer_assignments where id in ($1,$2) order by id`,[assignmentNorth,assignmentSouth])).rows;
  assert.deepEqual(replies,[
    {id:assignmentNorth,result:"accepted",employee_note:"متابعة",assigned_to:writer,master_customer_id:customerNorth,fixture_updates:1},
    {id:assignmentSouth,result:"no_answer",employee_note:null,assigned_to:writer,master_customer_id:customerSouth,fixture_updates:1},
  ]);
  console.log("Initial assignment response SQL: exact member/workspace/customer, normal UPDATE trigger, no repeated writes.");
  const sig="public.submit_company_employee_assignment_response(uuid,uuid,uuid,text,text)";
  const core="private.apply_first_company_customer_assignment_response(uuid,uuid,uuid,text,text)";
  for(const role of ["anon","authenticated","service_role"]){
    const {rows:[{allowed,core_allowed}]}=await db.query(
      "select has_function_privilege($1,$2,'execute') allowed,has_function_privilege($1,$3,'execute') core_allowed",[role,sig,core]);
    assert.equal(allowed,false);assert.equal(core_allowed,false);
  }
  await exec(`grant execute on function ${sig} to service_role`);
  const newIds=["refused","needs_time","wrong_number","accepted","no_answer"].map((_,i)=>`00000000-0000-4000-8000-00000000008${i}`);
  for(let i=0;i<newIds.length;i++)await db.query(
    "insert into public.customer_assignments(id,company_id,assigned_to,assigned_at,master_customer_id) values($1,$2,$3,now(),$4)",
    [newIds[i],i===2?otherCompany:company,writer,i===2?customerSouth:customerNorth]);
  await exec(`create function public.fixture_assignment_mismatch() returns trigger language plpgsql as
    $$ begin
      if new.id='${newIds[3]}' then new.employee_note='different'; end if;
      return new;
    end $$;
    create trigger fixture_assignment_mismatch before update on public.customer_assignments
    for each row execute function public.fixture_assignment_mismatch();`);
  let enabled=false,actor=writer,anonymous=false,authCount=0;
  const origin="http://127.0.0.1:9100";
  const responseHandler=buildCompanyEmployeeAssignmentResponseHandler({enabled:()=>enabled,allowedOrigins:[origin],
    getUserClient:()=>({auth:{async getUser(token){assert.equal(token,"fixture-assignment-token");authCount++;
      return {data:{user:{id:actor,is_anonymous:anonymous}}};}}}),
    getServiceClient:()=>({async rpc(name,args){
      assert.equal(name,"submit_company_employee_assignment_response");
      await exec("set role service_role");
      try{return {data:(await db.query("select * from public.submit_company_employee_assignment_response($1,$2,$3,$4,$5)",
        [args.p_actor,args.p_company_id,args.p_assignment_id,args.p_result,args.p_employee_note])).rows};}
      catch(error){return {error};}
      finally{await exec("reset role");}
    }})
  });
  const edgePayload={company_id:company,assignment_id:newIds[0],result:"refused",employee_note:"synthetic note"};
  const sendAssignment=(body=edgePayload,headers={})=>responseHandler(new Request("http://127.0.0.1/assignment",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer fixture-assignment-token",Origin:origin,...headers},
    body:JSON.stringify(body)
  }));
  assert.equal((await sendAssignment()).status,403);
  enabled=true;
  assert.equal((await sendAssignment(edgePayload,{Origin:"http://127.0.0.1:9101"})).status,403);
  assert.equal((await sendAssignment(edgePayload,{Authorization:""})).status,401);
  assert.equal((await sendAssignment({...edgePayload,result:"pending"})).status,400);
  assert.equal((await sendAssignment({...edgePayload,employee_note:"a".repeat(2001)})).status,400);
  assert.equal(authCount,0);
  anonymous=true;assert.equal((await sendAssignment()).status,401);anonymous=false;
  actor=owner;assert.equal((await sendAssignment()).status,403);
  actor=employee;assert.equal((await sendAssignment()).status,409);
  actor=writer;assert.equal((await sendAssignment({...edgePayload,assignment_id:newIds[2]})).status,409);
  await db.query("update public.employee_task_settings set setting_value='false' where company_id=$1 and employee_id=$2 and setting_key='customer_assignment_enabled'",[otherCompany,writer]);
  assert.equal((await sendAssignment({...edgePayload,company_id:otherCompany,assignment_id:newIds[2]})).status,403);
  await db.query("update public.employee_task_settings set setting_value='true' where company_id=$1 and employee_id=$2 and setting_key='customer_assignment_enabled'",[otherCompany,writer]);
  assert.equal((await sendAssignment({...edgePayload,assignment_id:newIds[3],result:"accepted"})).status,409);
  const {rows:[rolledBack]}=await db.query("select result,employee_note,fixture_updates from public.customer_assignments where id=$1",[newIds[3]]);
  assert.deepEqual(rolledBack,{result:null,employee_note:null,fixture_updates:0});
  for(const [i,result] of ["refused","needs_time","wrong_number","accepted","no_answer"].entries()){
    if(i===3)await exec("drop trigger fixture_assignment_mismatch on public.customer_assignments");
    const company_id=i===2?otherCompany:company,assignment_id=newIds[i];
    const request={...edgePayload,company_id,assignment_id,result};
    const saved=await sendAssignment(request);
    assert.equal(saved.status,200);assert.equal(saved.headers.get("Cache-Control"),"private, no-store");
    assert.deepEqual(await saved.json(),{success:true,company_id,assignment_id,result});
    assert.equal((await sendAssignment(request)).status,409);
    assert.deepEqual((await db.query("select result,employee_note,fixture_updates from public.customer_assignments where id=$1",
      [assignment_id])).rows[0],{result,employee_note:"synthetic note",fixture_updates:1});
  }
  console.log("Assignment response Edge: default off, exact scoped actor and receipt, five result values, first-response only and trigger mismatch rollback.");
  console.log("Report context, customer links, alerts and campaign stats SQL smoke passed (two synthetic companies).");
} finally {
  await db.end();
}
