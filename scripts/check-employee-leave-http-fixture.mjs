import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {buildCompanyEmployeeLeaveRequestsHandler} from "../supabase/functions/company-employee-leave-requests/handler.mjs";

import {buildCompanyLeaveReviewHandler} from "../supabase/functions/company-leave-request-review/handler.mjs";

const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
export async function prepareLeaveFixture(db,pairs){
  await db.query("grant service_role to fixture_authenticator");
  await db.query(`alter table public.employee_days_off alter column id type uuid using gen_random_uuid();
    alter table public.employee_days_off alter column id set default gen_random_uuid(),
      add column leave_date date,add column leave_type text,add column reason text,add column created_by uuid,
      add unique(company_id,employee_id,leave_date);
    create table public.employee_leave_settings(company_id uuid,employee_id uuid,monthly_leave_limit integer,
      annual_leave_allowance integer,max_consecutive_annual_days integer,unique(company_id,employee_id));
    create table public.employee_task_settings(company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,
      effective_from date,updated_at timestamptz default now());`);
  const views=await draft("20261206_tenant_aware_views");
  await db.query(views.slice(views.indexOf("create or replace function public.get_company_employee_task_setting"),
    views.indexOf("create or replace view public.monthly_employee_sales_performance")));
  await db.query(await draft("20261212_company_enabled_modules"));
  await db.query(await draft("20261211_company_employee_leave_requests"));
  for(const suffix of ["employee_leave_request_review","employee_leave_request_approval","leave_calendar_mutations","leave_request_review_edge_grants"]){
    await db.query(await draft("20261211_company_"+suffix));
  }
  for(const [company,employee,owner] of pairs){
    await db.query("insert into public.profiles values ($1,true,'active')",[owner]);
    await db.query("insert into public.company_memberships values ($1,$2,'active','owner')",[company,owner]);
    await db.query("insert into public.employee_leave_settings values ($1,$2,4,9,3)",[company,employee]);
    await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values ($1,'leaves',true,$2)",[company,employee]);
    await db.query(`insert into public.employee_task_settings(company_id,employee_id,setting_key,setting_value,effective_from)
      values($1,$2,'leave_requests_enabled','true'::jsonb,current_date-1)`,[company,employee]);
  }
}

export async function checkLeaveThroughHandler({db,restOrigin,authOrigin,north,south,sessions,fixtureServiceToken}){
  const options={
    enabled:()=>true,allowedOrigins:[restOrigin],
    getUserClient:()=>({auth:{getUser:async token=>{
      const result=await fetch(authOrigin+"/user",{redirect:"error",signal:AbortSignal.timeout(2500),
        headers:{Authorization:"Bearer "+token}});
      const data=await result.json();
      return result.ok?{data:{user:data}}:{error:data};
    }}}),
    getServiceClient:()=>({rpc:async(name,args)=>{
      const result=await fetch(restOrigin+"/rpc/"+name,{method:"POST",redirect:"error",signal:AbortSignal.timeout(2500),
        headers:{Authorization:"Bearer "+fixtureServiceToken,"Content-Type":"application/json"},body:JSON.stringify(args)});
      const data=await result.json();
      return result.ok?{data}:{error:data};
    }}),
  };
  const employeeHandler=buildCompanyEmployeeLeaveRequestsHandler(options);
  const reviewHandler=buildCompanyLeaveReviewHandler({...options,approvalEnabled:()=>true});
  const route=(handler,body,token)=>handler(new Request(restOrigin+"/fixture/leave",{
    method:"POST",headers:{Origin:restOrigin,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)}));
  const call=(body,token)=>route(employeeHandler,body,token);
  const review=(body,token)=>route(reviewHandler,body,token);
  const day=(await db.query("select (statement_timestamp() at time zone 'Africa/Cairo')::date::text as day")).rows[0].day;
  const northBody={action:"submit",company_id:north,request_id:randomUUID(),leave_date:day,leave_type:"annual_leave",note:"synthetic leave"};
  const send=async(body,token)=>{
    const answer=await call(body,token);
    assert.equal(answer.status,200);
    const result=await answer.json();
    assert.match(result.request?.request_id,/^[a-f0-9-]{36}$/);
    assert.deepEqual(result,{success:true,company_id:body.company_id,request:{
      request_id:result.request.request_id,leave_date:body.leave_date,leave_type:body.leave_type,status:"pending"}});
    return result;
  };
  const first=await send(northBody,sessions[0].token);
  assert.deepEqual(await send(northBody,sessions[0].token),first);
  const southBody={...northBody,company_id:south,request_id:randomUUID(),leave_type:"weekly_day_off",note:null};
  const second=await send(southBody,sessions[1].token);
  const listed=await call({action:"list",company_id:south,page:0},sessions[1].token);
  assert.equal(listed.status,200);
  const receipt=await listed.json();
  assert.equal(receipt.company_id,south);
  assert.deepEqual(receipt.requests.map(x=>x.request_id),[second.request.request_id]);
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='leaves'",[south]);
  const disabled=await call({...southBody,request_id:randomUUID()},sessions[1].token);
  assert.equal(disabled.status,403);
  assert.equal((await disabled.json()).code,"LEAVES_DISABLED");
  const rows=(await db.query(`select id,company_id,employee_id,request_id,status
    from private.company_employee_leave_requests order by company_id`)).rows;
  assert.deepEqual(rows,[[north,0,northBody,first],[south,1,southBody,second]].map(([company,i,body,result])=>({
    id:result.request.request_id,
    company_id:company,employee_id:sessions[i].userId,request_id:body.request_id,status:"pending",
  })));
  console.log("Real Auth and PostgREST through leave Edge handler: two pending requests, exact retry, and scoped employee list.");

  await db.query("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='leaves'",[south]);
  const decisions=[
    {action:"approve",company_id:north,request_id:first.request.request_id,employee_id:sessions[0].userId,leave_date:day,leave_type:northBody.leave_type},
    {action:"reject",company_id:south,request_id:second.request.request_id,employee_id:sessions[1].userId,leave_date:day,leave_type:southBody.leave_type},
  ];
  for(const [i,decision] of decisions.entries()){
    const ownerToken=sessions[i+2].token;
    const queue={action:"list",company_id:decision.company_id,page:0};
    assert.equal((await review(queue,sessions[i].token)).status,403);
    const before=await review(queue,ownerToken);
    assert.equal(before.status,200);
    const awaiting=(await before.json()).requests;
    assert.deepEqual(awaiting.map(x=>x.request_id),[decision.request_id]);
    assert.ok(awaiting.every(x=>!("note" in x)));
    const status=i===0?"approved":"rejected";
    const expected={success:true,company_id:decision.company_id,request_id:decision.request_id,status};
    const response=await review(decision,ownerToken);
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),expected);
    if(i===0){
      const repeat=await review(decision,ownerToken);
      assert.equal(repeat.status,200);
      assert.deepEqual(await repeat.json(),expected);
    }
    const list=await call({action:"list",company_id:decision.company_id,page:0},sessions[i].token);
    assert.equal(list.status,200);
    assert.deepEqual((await list.json()).requests.map(x=>({id:x.request_id,status:x.status})),[{id:decision.request_id,status}]);
  }
  const leaveDays=(await db.query(`select company_id,employee_id,leave_date::text,leave_type,created_by
    from public.employee_days_off where leave_date is not null`)).rows;
  assert.deepEqual(leaveDays,[{company_id:north,employee_id:sessions[0].userId,leave_date:day,
    leave_type:northBody.leave_type,created_by:sessions[2].userId}]);
  console.log("Real Auth and PostgREST through leave review: owner queues, approval retry, rejection and one matching calendar day.");
}
