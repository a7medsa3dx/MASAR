import assert from "node:assert/strict";
import test from "node:test";
import {buildCompanyLeaveReviewHandler} from "../supabase/functions/company-leave-request-review/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,company,receipt,employee]=[1,2,3,4].map(id);
const row={request_id:receipt,employee_id:employee,leave_date:"2026-12-13",leave_type:"annual_leave",created_at:"2026-12-11T13:00:00Z"};
const review={action:"approve",company_id:company,request_id:receipt,employee_id:employee,leave_date:row.leave_date,leave_type:row.leave_type};
const list={action:"list",company_id:company,page:0};
function fixture({enabled=()=>true,approvalEnabled,user={id:actor},data=[row],error}={}){
  const calls=[];
  const h=buildCompanyLeaveReviewHandler({enabled,approvalEnabled,allowedOrigins:["https://fixture.invalid"],
    getUserClient:header=>({auth:{async getUser(token){calls.push(["auth",header,token]);return {data:{user}};}}}),
    getServiceClient:()=>({async rpc(name,args){calls.push([name,args]);return {data,error};}}),
  });
  return {calls,send:(body,{origin="https://fixture.invalid",authorization="Bearer fixture"}={})=>
    h(new Request("https://fixture.invalid",{method:"POST",headers:{origin,authorization},body:JSON.stringify(body)}))};
}
test("review and approval separately fail closed; no caller actor, role, notes or status",async()=>{
  const normal=fixture();
  assert.equal((await normal.send(review)).status,403);
  assert.equal((await normal.send({...review,action:"reject",role:"owner"})).status,400);
  assert.equal((await normal.send({...list,p_actor:actor})).status,400);
  assert.equal((await normal.send({...review,note:"private"})).status,400);
  assert.equal((await normal.send({...review,leave_date:"2026-02-30"})).status,400);
  assert.equal((await normal.send({...list,page:50})).status,400);
  assert.equal((await normal.send(list,{origin:"https://elsewhere.invalid"})).status,403);
  assert.equal((await normal.send(list,{authorization:""})).status,401);
  assert.equal((await normal.send({...list,junk:"x".repeat(4500)})).status,413);
  assert.deepEqual(normal.calls,[]);
  assert.equal((await fixture({enabled:()=>false,approvalEnabled:()=>true}).send(list)).status,403);
  const anonymous=fixture({user:{id:actor,is_anonymous:true}});
  assert.equal((await anonymous.send(list)).status,401);
  assert.equal(anonymous.calls.length,1);
});
test("pending lists are minimal and bounded, using the exact bearer-authenticated company review scope",async()=>{
  const rows=Array.from({length:21},(_,i)=>({...row,request_id:id(20+i),note:"private",reviewed_by:actor}));
  const f=fixture({data:rows});
  const response=await f.send(list),data=await response.json();
  assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  assert.equal(data.requests.length,20);assert.equal(data.has_next,true);
  assert.deepEqual(data.requests[0],{...row,request_id:id(20)});
  assert.deepEqual(f.calls.at(-1),["list_pending_company_leave_request_review",{p_actor:actor,p_company:company,p_page:0}]);
  assert.equal((await (await f.send({...list,page:49})).json()).has_next,false);
  assert.equal((await fixture({data:[rows[0],rows[0]]}).send(list)).status,500);
});
test("both decisions bind the exact request tuple; mismatched status or receipt cannot confirm success",async()=>{
  for(const [action,status] of [["approve","approved"],["reject","rejected"]]){
    const f=fixture({approvalEnabled:()=>true,data:[{request_id:receipt,status,note:"private"}]});
    assert.deepEqual(await (await f.send({...review,action})).json(),
      {success:true,company_id:company,request_id:receipt,status});
    assert.deepEqual(f.calls.at(-1),[action+"_company_employee_leave_request",{p_actor:actor,p_company:company,
      p_receipt:receipt,p_expected_employee:employee,p_expected_date:row.leave_date,p_expected_type:row.leave_type}]);
  }
  assert.equal((await fixture({approvalEnabled:()=>true,data:[{request_id:id(33),status:"approved"}]}).send(review)).status,500);
  assert.equal((await fixture({approvalEnabled:()=>true,data:[{request_id:receipt,status:"rejected"}]}).send(review)).status,500);
});
test("permission and allowance conflicts never expose server diagnostics",async()=>{
  for(const [code,status] of [["42501",403],["22023",400],["PT409",409],["error",500]]){
    const f=fixture({approvalEnabled:()=>true,error:{code,message:"private SQL detail"}});
    const response=await f.send(review);assert.equal(response.status,status);
    assert.doesNotMatch(await response.text(),/private SQL detail/);
  }
});
