/** Exact SQL and synthetic memberships/settings; no real employees or Supabase project. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyLeaveReviewHandler} from "../supabase/functions/company-leave-request-review/handler.mjs";
import {buildCompanyEmployeeLeaveRequestsHandler} from "../supabase/functions/company-employee-leave-requests/handler.mjs";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite(),id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,employee,peer,owner,request,otherRequest,unknown]=Array.from({length:8},(_,i)=>id(i+1));
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private;grant usage on schema private to authenticated,service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table public.companies(id uuid primary key,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,unique(company_id,user_id));
    create table public.employee_days_off(company_id uuid,employee_id uuid,leave_date date,
      id uuid primary key default gen_random_uuid(),leave_type text default 'annual_leave',reason text,created_by uuid,
      unique(company_id,employee_id,leave_date));
    create table public.employee_leave_settings(company_id uuid,employee_id uuid,monthly_leave_limit integer,
      annual_leave_allowance integer,max_consecutive_annual_days integer,unique(company_id,employee_id));
    create table public.employee_task_settings(company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,
      effective_from date,updated_at timestamptz default now());
    insert into public.companies values ('${north}','active'),('${south}','active');
    insert into public.profiles values ('${employee}',true,'active'),('${peer}',true,'active'),('${owner}',true,'active');
    insert into public.company_memberships values ('${north}','${employee}','member','active'),('${south}','${employee}','member','active'),
      ('${north}','${peer}','member','active'),('${north}','${owner}','owner','active');
  `);
  const viewSql=await draft("20261206_tenant_aware_views");
  await db.exec(viewSql.slice(viewSql.indexOf("create or replace function public.get_company_employee_task_setting"),
    viewSql.indexOf("create or replace view public.monthly_employee_sales_performance")));
  const migration=await draft("20261211_company_employee_leave_requests");
  await assert.rejects(db.exec(migration),/company enabled modules draft/);
  await db.exec("rollback");
  const rls=await draft("20261205_workspace_membership_rls");
  await db.exec(rls.slice(rls.indexOf("create or replace function private.has_active_company_membership"),
    rls.indexOf("drop policy if exists companies_select_active_members")));
  await db.exec(await draft("20261212_company_enabled_modules"));
  await db.exec(migration);await db.exec(migration);
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  async function as(role,sql,args=[]){
    await db.exec("set role "+role);
    try{return await query(sql,args);}
    finally{await db.exec("reset role");}
  }
  const moduleFlag=async(company,key,enabled)=>{
    await query("select set_config('fixture.actor',$1,false)",[owner]);
    if(company===south){
      await query(`insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by)
        values($1,$2,$3,$4) on conflict(company_id,module_key) do update set enabled=excluded.enabled`,[company,key,enabled,owner]);
    }else await as("authenticated","select public.set_company_module($1,$2,$3)",[company,key,enabled]);
  };
  const day=async offset=>(await query("select (((statement_timestamp() at time zone 'Africa/Cairo')::date)+$1::int)::text as d",[offset]))[0].d;
  const [today,tomorrow,earlier,far]=await Promise.all([day(0),day(1),day(-1),day(366)]);
  const set=(company,actor,enabled,effective=today)=>query(
    "insert into public.employee_task_settings(company_id,employee_id,setting_key,setting_value,effective_from) values ($1,$2,'leave_requests_enabled',$3::jsonb,$4)",
    [company,actor,JSON.stringify(enabled),effective]);
  const submitSql="select request_id,leave_date::text,leave_type,status from public.submit_company_employee_leave_request($1,$2,$3,$4,$5,$6)";
  const submit=({actor=employee,company=north,key=request,date=today,type="annual_leave",note="  private note  "}={})=>
    as("service_role",submitSql,[actor,company,key,date,type,note]);
  const listSql="select request_id,leave_date::text,leave_type,status from public.list_company_employee_leave_requests($1,$2,$3)";
  const list=(actor=employee,company=north,page=0)=>as("service_role",listSql,[actor,company,page]);

  await assert.rejects(as("authenticated",submitSql,[employee,north,request,today,"annual_leave",null]),{code:"42501"});
  await assert.rejects(as("authenticated",listSql,[employee,north,0]),{code:"42501"});
  await assert.rejects(as("service_role","select * from private.company_employee_leave_requests"),{code:"42501"});
  await assert.rejects(submit(),{code:"PT403"}); // No module setting defaults to disabled.
  await moduleFlag(north,"leaves",true);
  await assert.rejects(submit(),{code:"42501"}); // An absent employee setting still denies.
  await set(north,employee,true);
  await set(north,peer,"true"); // A string is not a boolean permission.
  await set(south,employee,true,tomorrow);
  await assert.rejects(submit({company:south}),{code:"PT403"});
  await moduleFlag(south,"attendance",true);
  await assert.rejects(submit({company:south}),{code:"PT403"});
  await moduleFlag(south,"leaves",true);
  await assert.rejects(submit({actor:peer}),{code:"42501"});
  await assert.rejects(submit({company:south}),{code:"42501"});
  await assert.rejects(submit({actor:owner}),{code:"42501"});
  await assert.rejects(submit({company:unknown}),{code:"42501"});
  for(const change of [{date:earlier},{date:far},{date:"infinity"},{type:"public_holiday"},{note:"x".repeat(501)}]){
    await assert.rejects(submit(change),{code:"22023"});
  }
  await query("insert into public.employee_days_off values ($1,$2,$3)",[south,employee,today]); // Another company is not a blocker.
  await query("insert into public.employee_days_off values ($1,$2,$3)",[north,employee,tomorrow]);
  await assert.rejects(submit({key:otherRequest,date:tomorrow}),{code:"PT409"});

  const initial=await submit(),receipt=initial[0].request_id;
  assert.notEqual(receipt,request);
  assert.deepEqual(initial,[{request_id:receipt,leave_date:today,leave_type:"annual_leave",status:"pending"}]);
  assert.deepEqual(await submit({note:"private note"}),initial);
  await moduleFlag(north,"leaves",false);
  assert.deepEqual(await submit(),initial);
  assert.deepEqual(await list(),initial);
  await assert.rejects(submit({key:otherRequest,date:await day(2)}),{code:"PT403"});
  await assert.rejects(submit({note:"different"}),{code:"PT409"});
  await moduleFlag(north,"leaves",true);
  await assert.rejects(submit({note:"different"}),{code:"PT409"});
  await assert.rejects(submit({key:otherRequest,type:"weekly_day_off"}),{code:"PT409"});
  assert.deepEqual(await list(),initial);
  assert.deepEqual(await list(peer),[]);
  assert.deepEqual(await list(employee,south),[]);
  await assert.rejects(list(owner),{code:"42501"});
  await assert.rejects(list(employee,north,50),{code:"22023"});
  assert.equal((await query("select count(*)::int as count from public.employee_days_off"))[0].count,2);

  await query("update public.employee_task_settings set setting_value='false'::jsonb where company_id=$1 and employee_id=$2",[north,employee]);
  assert.deepEqual(await submit(),initial);
  assert.deepEqual(await list(),initial);
  await assert.rejects(submit({key:otherRequest,date:await day(2)}),{code:"42501"});
  await query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  await assert.rejects(submit(),{code:"42501"});await assert.rejects(list(),{code:"42501"});
  await query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,employee]);
  await query("update public.profiles set account_status='suspended' where id=$1",[employee]);
  await assert.rejects(submit(),{code:"42501"});await assert.rejects(list(),{code:"42501"});
  await query("update public.profiles set account_status='active' where id=$1",[employee]);
  await query("update public.companies set status='disabled' where id=$1",[north]);
  await assert.rejects(list(),{code:"42501"});
  await query("update public.companies set status='active' where id=$1",[north]);
  await query("update public.employee_task_settings set setting_value='true'::jsonb where company_id=$1 and employee_id=$2",[north,employee]);
  for(let i=2;i<=20;i++)await submit({key:id(100+i),date:await day(i),type:"weekly_day_off"});
  assert.equal((await list()).length,20);
  await assert.rejects(submit({key:id(150),date:await day(21)}),{code:"PT429"});
  assert.deepEqual(await list(employee,north,1),[]);
  assert.deepEqual(await submit(),initial);
  // Exercise the actual Edge request adapter against the real draft in
  // memory. This substitutes only Auth and PostgREST transport.
  const handler=buildCompanyEmployeeLeaveRequestsHandler({enabled:()=>true,
    getUserClient:()=>({auth:{async getUser(){return {data:{user:{id:employee}}};}}}),
    getServiceClient:()=>({async rpc(name,args){
      const writing=name==="submit_company_employee_leave_request";
      try{
        const rows=writing?await as("service_role",submitSql,[args.p_actor,args.p_company,args.p_request,args.p_day,args.p_type,args.p_note]):
          await as("service_role","select request_id,leave_date::text,leave_type,status,created_at from public.list_company_employee_leave_requests($1,$2,$3)",
            [args.p_actor,args.p_company,args.p_page]);
        return {data:JSON.parse(JSON.stringify(rows))};
      }catch(error){return {error:{code:error.code}};}
    }}),
  });
  const call=body=>handler(new Request("https://fixture.invalid",{
    method:"POST",headers:{authorization:"Bearer synthetic-leave-fixture"},body:JSON.stringify(body),
  }));
  await moduleFlag(north,"leaves",false);
  const offResponse=await call({action:"submit",company_id:north,request_id:id(151),
    leave_date:await day(22),leave_type:"annual_leave",note:null});
  assert.equal(offResponse.status,403);
  assert.equal((await offResponse.json()).code,"LEAVES_DISABLED");
  assert.deepEqual(await (await call({action:"submit",company_id:north,request_id:request,
    leave_date:today,leave_type:"annual_leave",note:"private note"})).json(),
    {success:true,company_id:north,request:initial[0]});
  assert.equal((await call({action:"submit",company_id:north,request_id:request,
    leave_date:today,leave_type:"annual_leave",note:"different"})).status,409);
  const northHistory=await (await call({action:"list",company_id:north,page:0})).json();
  assert.equal(northHistory.requests.length,20);
  assert.ok(northHistory.requests.every(r=>!("note" in r)&&!("employee_id" in r)));
  assert.deepEqual((await (await call({action:"list",company_id:south,page:0})).json()).requests,[]);
  await moduleFlag(north,"leaves",true);
  const reviewer=id(81),southAdmin=id(82),leader=id(83),platformAdmin=id(84);
  for(const person of [reviewer,southAdmin,leader,platformAdmin])
    await query("insert into public.profiles values ($1,true,'active')",[person]);
  await query("insert into public.company_memberships values ($1,$2,'admin','active'),($3,$4,'admin','active'),($1,$5,'team_leader','active')",
    [north,reviewer,south,southAdmin,leader]);
  const reviewDraft=await draft("20261211_company_employee_leave_request_review");
  await db.exec(reviewDraft);await db.exec(reviewDraft);
  const queueSql="select * from public.list_pending_company_leave_request_review($1,$2,$3)";
  const declineSql="select * from public.reject_company_employee_leave_request($1,$2,$3,$4,$5,$6)";
  const queue=(actor=owner,company=north,page=0)=>as("service_role",queueSql,[actor,company,page]);
  const decline=({actor=owner,company=north,key=receipt,who=employee,date=today,type="annual_leave"}={})=>
    as("service_role",declineSql,[actor,company,key,who,date,type]);
  await assert.rejects(as("authenticated",queueSql,[owner,north,0]),{code:"42501"});
  await assert.rejects(as("authenticated",declineSql,[owner,north,receipt,employee,today,"annual_leave"]),{code:"42501"});
  await assert.rejects(queue(owner,north,50),{code:"22023"});
  for(const actor of [employee,peer,leader,platformAdmin,southAdmin]){
    await assert.rejects(queue(actor),{code:"42501"});
    await assert.rejects(decline({actor}),{code:"42501"});
  }
  assert.deepEqual(await queue(southAdmin,south),[]);
  await assert.rejects(decline({actor:southAdmin,company:south}),{code:"42501"});
  const pending=await queue();
  assert.equal(pending.length,20);
  assert.deepEqual(Object.keys(pending[0]),["request_id","employee_id","leave_date","leave_type","created_at"]);
  assert.equal(pending[0].request_id,receipt);
  assert.equal(pending[0].employee_id,employee);
  assert.equal((await queue(reviewer)).length,20);

  await assert.rejects(decline({who:peer}),{code:"PT409"});
  await assert.rejects(decline({date:tomorrow}),{code:"PT409"});
  await assert.rejects(decline({type:"weekly_day_off"}),{code:"PT409"});
  await query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  assert.deepEqual(await queue(),[]);
  await assert.rejects(decline(),{code:"42501"});
  await query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,employee]);
  await query("update public.profiles set active=false where id=$1",[reviewer]);
  await assert.rejects(queue(reviewer),{code:"42501"});
  await assert.rejects(decline({actor:reviewer}),{code:"42501"});
  await query("update public.profiles set active=true where id=$1",[reviewer]);

  const rejected=[{request_id:receipt,status:"rejected"}];
  assert.deepEqual(await decline({actor:reviewer}),rejected);
  assert.deepEqual(await decline({actor:reviewer}),rejected);
  await assert.rejects(decline(),{code:"PT409"});
  assert.ok(!(await queue()).some(row=>row.request_id===receipt));
  assert.deepEqual((await list()).find(row=>row.request_id===receipt),{...initial[0],status:"rejected"});
  assert.deepEqual(await submit(),[{...initial[0],status:"rejected"}]);
  assert.equal((await query("select reviewed_by from private.company_employee_leave_requests where id=$1",[receipt]))[0].reviewed_by,reviewer);
  assert.equal((await query("select count(*)::int as count from public.employee_days_off"))[0].count,2);
  console.log("Leave review: company owner/admin only, pending projection, exact reject and immutable reviewer audit, no approved leave writes.");
  const approvalDraft=await draft("20261211_company_employee_leave_request_approval");
  await db.exec(approvalDraft);await db.exec(approvalDraft);
  const approveSql="select * from public.approve_company_employee_leave_request($1,$2,$3,$4,$5,$6)";
  const onBehalf=(actor,company,key,who,date,type)=>query(approveSql,[actor,company,key,who,date,type]);
  await query("update public.employee_task_settings set setting_value='true'::jsonb where company_id=$1 and employee_id=$2",[north,peer]);
  const approveDate=await day(40),annualType="annual_leave";
  const target=(await submit({actor:peer,key:id(89),date:approveDate,type:annualType}))[0].request_id;
  const approval=({actor=owner,company=north,key=target,who=peer,date=approveDate,type=annualType}={})=>
    onBehalf(actor,company,key,who,date,type);
  await assert.rejects(as("service_role",approveSql,[owner,north,target,peer,approveDate,annualType]),{code:"42501"});
  await assert.rejects(as("authenticated",approveSql,[owner,north,target,peer,approveDate,annualType]),{code:"42501"});
  await assert.rejects(as("service_role","select private.record_company_approved_leave_day($1,$2,$3,$4,$5)",
    [owner,north,peer,approveDate,annualType]),{code:"42501"});
  for(const change of [{actor:leader},{actor:platformAdmin},{actor:southAdmin,company:south},{actor:employee}]){
    await assert.rejects(approval(change),{code:"42501"});
  }
  for(const change of [{who:employee},{type:"weekly_day_off"},{date:await day(41)}]){
    await assert.rejects(approval(change),{code:"PT409"});
  }

  await query("insert into public.employee_leave_settings values ($1,$2,0,0,3)",[north,peer]);
  await assert.rejects(approval(),/Annual leave allowance reached/);
  const weeklyDate=await day(35),weeklyType="weekly_day_off";
  const weekly=(await submit({actor:peer,key:id(90),date:weeklyDate,type:weeklyType}))[0].request_id;
  await assert.rejects(approval({key:weekly,date:weeklyDate,type:weeklyType}),/Weekly leave allowance reached/);
  await query("update public.employee_leave_settings set annual_leave_allowance=5,monthly_leave_limit=2 where company_id=$1 and employee_id=$2",[north,peer]);
  await query("insert into public.employee_days_off(company_id,employee_id,leave_date,leave_type) values ($1,$2,$3,'annual_leave'),($1,$2,$4,'annual_leave'),($1,$2,$5,'annual_leave'),($6,$2,$7,'annual_leave')",
    [north,peer,await day(38),await day(39),await day(41),south,approveDate]);
  await assert.rejects(approval(),/Consecutive annual leave limit reached/);
  await query("delete from public.employee_days_off where company_id=$1 and employee_id=$2 and leave_date=$3",[north,peer,await day(41)]);
  await query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,peer]);
  await assert.rejects(approval(),{code:"42501"});
  await query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,peer]);

  await db.exec(`create function private.fixture_prevent_approval() returns trigger language plpgsql as $$
    begin if new.status='approved' then raise exception 'Fixture failed status write'; end if; return new; end $$;
    create trigger fixture_prevent_approval before update on private.company_employee_leave_requests
      for each row execute function private.fixture_prevent_approval();`);
  await assert.rejects(approval(),/Fixture failed status write/);
  const lookupDay=()=>query("select id,created_by from public.employee_days_off where company_id=$1 and employee_id=$2 and leave_date=$3",[north,peer,approveDate]);
  assert.deepEqual(await lookupDay(),[]);
  assert.equal((await list(peer)).find(row=>row.request_id===target).status,"pending");
  await db.exec("drop trigger fixture_prevent_approval on private.company_employee_leave_requests");
  const approved=[{request_id:target,status:"approved"}];
  assert.deepEqual(await approval(),approved);
  assert.deepEqual(await approval(),approved);
  await assert.rejects(approval({actor:reviewer}),{code:"PT409"});
  const saved=await lookupDay();
  assert.equal(saved.length,1);assert.equal(saved[0].created_by,owner);
  assert.equal((await list(peer)).find(row=>row.request_id===target).status,"approved");
  assert.ok(!(await queue()).some(row=>row.request_id===target));
  assert.equal((await query("select approved_day_id from private.company_employee_leave_requests where id=$1",[target]))[0].approved_day_id,saved[0].id);
  await query("delete from public.employee_days_off where id=$1",[saved[0].id]);
  await assert.rejects(approval(),/Approved leave no longer matches/);
  console.log("Leave approval: no service grant, scoped yearly/monthly/consecutive limits, duplicate-safe receipts and atomic rollback.");
  const manualDraft=await draft("20261211_company_leave_calendar_mutations");
  await db.exec("grant select,insert,update,delete on public.employee_days_off to authenticated; "+
    "create policy fixture_old_writer on public.employee_days_off for all to authenticated using(true) with check(true)");
  const reviewGrants=await draft("20261211_company_leave_request_review_edge_grants");
  await assert.rejects(db.exec(reviewGrants),/Unified tenant calendar policy/);
  await db.exec("rollback");
  await db.exec(manualDraft);await db.exec(manualDraft);
  const batchSql="select public.record_company_manual_leave_days($1,$2,$3,$4::jsonb) as saved";
  const cancelSql="select public.cancel_company_approved_leave_day($1,$2,$3) as cancelled";
  const manual=({actor=owner,company=north,target=peer,days=[]}={})=>
    as("service_role",batchSql,[actor,company,target,JSON.stringify(days)]);
  const cancel=(actor,company,key)=>as("service_role",cancelSql,[actor,company,key]);
  const firstDay=await day(60),firstRow={date:firstDay,type:"public_holiday"};
  await assert.rejects(manual({actor:leader,days:[firstRow]}),{code:"42501"});
  await assert.rejects(manual({actor:southAdmin,days:[firstRow]}),{code:"42501"});
  await assert.rejects(manual({target:owner,days:[firstRow]}),{code:"42501"});
  await assert.rejects(manual({days:[firstRow,firstRow]}),{code:"22023"});
  await assert.rejects(manual({days:[firstRow,{date:"2026-02-30",type:"annual_leave"}]}),{code:"22023"});
  await assert.rejects(manual({days:[firstRow,{...firstRow,date:await day(38)}]}),{code:"PT409"});
  assert.deepEqual(await query("select id from public.employee_days_off where company_id=$1 and employee_id=$2 and leave_date=$3",[north,peer,firstDay]),[]);
  await assert.rejects(as("authenticated","insert into public.employee_days_off(company_id,employee_id,leave_date) values ($1,$2,$3)",
    [north,peer,firstDay]),{code:"42501"});
  assert.deepEqual(await manual({days:[firstRow]}),[{saved:1}]);
  const manualDay=(await query("select id from public.employee_days_off where company_id=$1 and employee_id=$2 and leave_date=$3",[north,peer,firstDay]))[0].id;
  assert.deepEqual(await as("authenticated","delete from public.employee_days_off where id=$1 returning id",[manualDay]),[]);
  await assert.rejects(cancel(leader,north,manualDay),{code:"42501"});
  assert.deepEqual(await cancel(southAdmin,south,manualDay),[{cancelled:null}]);
  assert.deepEqual(await cancel(reviewer,north,manualDay),[{cancelled:manualDay}]);
  assert.deepEqual(await cancel(reviewer,north,manualDay),[{cancelled:null}]);

  assert.deepEqual(await approval({key:weekly,date:weeklyDate,type:weeklyType}),[{request_id:weekly,status:"approved"}]);
  const linked=(await query("select approved_day_id from private.company_employee_leave_requests where id=$1",[weekly]))[0].approved_day_id;
  assert.deepEqual(await cancel(reviewer,north,linked),[{cancelled:linked}]);
  const audit=(await query("select status,reviewed_by,cancelled_by,approved_day_id from private.company_employee_leave_requests where id=$1",[weekly]))[0];
  assert.deepEqual(audit,{status:"withdrawn",reviewed_by:owner,cancelled_by:reviewer,approved_day_id:null});
  assert.equal((await list(peer)).find(row=>row.request_id===weekly).status,"withdrawn");
  await assert.rejects(approval({key:weekly,date:weeklyDate,type:weeklyType}),{code:"PT409"});
  console.log("Calendar cutover: service-only atomic manual batch, direct client writes denied, and cancellation reconciled with the linked request.");
  await db.exec(reviewGrants);
  await assert.rejects(as("authenticated",approveSql,[owner,north,target,peer,approveDate,annualType]),{code:"42501"});
  const dayForEdge=await day(77);
  const edgeReceipt=(await submit({actor:peer,key:id(190),date:dayForEdge,type:annualType}))[0].request_id;
  const declineDay=await day(79);
  const edgeDecline=(await submit({actor:peer,key:id(191),date:declineDay,type:annualType}))[0].request_id;
  const reviewHandler=buildCompanyLeaveReviewHandler({enabled:()=>true,approvalEnabled:()=>true,
    getUserClient:()=>({auth:{async getUser(token){
      return {data:{user:{id:token==="owner-fixture"?owner:southAdmin}}};
    }}}),
    getServiceClient:()=>({async rpc(name,args){
      try{
        const list=name==="list_pending_company_leave_request_review";
        const rows=list?await as("service_role",queueSql,[args.p_actor,args.p_company,args.p_page]):
          await as("service_role",name==="approve_company_employee_leave_request"?approveSql:declineSql,
            [args.p_actor,args.p_company,args.p_receipt,args.p_expected_employee,args.p_expected_date,args.p_expected_type]);
        return {data:JSON.parse(JSON.stringify(rows.map(row=>row.leave_date instanceof Date?
          {...row,leave_date:row.leave_date.toISOString().slice(0,10)}:row)))};
      }catch(error){return {error:{code:error.code}};}
    }}),
  });
  const managerCall=(body,key="owner-fixture")=>reviewHandler(new Request("https://fixture.invalid",{
    method:"POST",headers:{authorization:"Bearer "+key},body:JSON.stringify({company_id:north,...body}),
  }));
  const reviewBody={action:"approve",request_id:edgeReceipt,employee_id:peer,leave_date:dayForEdge,leave_type:annualType};
  assert.equal((await managerCall(reviewBody,"south-fixture")).status,403);
  const edgeList=await (await managerCall({action:"list",page:0})).json();
  assert.ok(edgeList.requests.some(row=>row.request_id===edgeReceipt));
  assert.ok(edgeList.requests.every(row=>!("note" in row)));
  assert.deepEqual(await (await managerCall(reviewBody)).json(),{success:true,company_id:north,request_id:edgeReceipt,status:"approved"});
  assert.deepEqual(await (await managerCall({...reviewBody,action:"reject",request_id:edgeDecline,leave_date:declineDay})).json(),
    {success:true,company_id:north,request_id:edgeDecline,status:"rejected"});
  console.log("Review service: exact approvals and rejections through actual handler and SQL, staged grant guard and cross-company denial.");
  console.log("Employee leave request queue: authentic scope, effective setting, pending-only dates, exact retry, duplicate/pending caps and minimal histories.");
}finally{await db.close();}
