import assert from "node:assert/strict";
import test from "node:test";
import {buildCompanyEmployeeLeaveRequestsHandler} from "../supabase/functions/company-employee-leave-requests/handler.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,company,key,receipt]=[1,2,3,4].map(id);
const base={request_id:receipt,leave_date:"2026-12-13",leave_type:"annual_leave",status:"pending"};
const submit={action:"submit",company_id:company,request_id:key,leave_date:base.leave_date,leave_type:base.leave_type,note:"Staff-only note"};
const list={action:"list",company_id:company,page:0};
const created_at="2026-12-11T13:00:00.000Z";

function fixture({enabled=()=>true,user={id:actor},authError=null,data=[base],error=null}={}){
  const calls=[];
  const handler=buildCompanyEmployeeLeaveRequestsHandler({enabled,allowedOrigins:["https://fixture.invalid"],
    getUserClient:authorization=>({auth:{async getUser(token){
      calls.push(["auth",authorization,token]);return {data:{user},error:authError};
    }}}),getServiceClient:()=>({async rpc(name,args){calls.push([name,args]);return {data,error};}}),
  });
  const invoke=(body,{origin="https://fixture.invalid",authorization="Bearer fixture"}={})=>
    handler(new Request("https://fixture.invalid",{
      method:"POST",headers:{origin,authorization},body:JSON.stringify(body),
    }));
  return {calls,invoke};
}

test("leave actions are off by default, strict about input and trusted bearer, and do not accept approvals",async()=>{
  const off=fixture({enabled:()=>false});assert.equal((await off.invoke(submit)).status,403);assert.deepEqual(off.calls,[]);
  const f=fixture();
  assert.equal((await f.invoke(submit,{origin:"https://unlisted.invalid"})).status,403);
  assert.equal((await f.invoke(submit,{authorization:""})).status,401);
  for(const body of [null,[],{...list,page:50},{...list,employee_id:actor},{...list,page:"0"},
    {...submit,action:"approve"},{...submit,actor_id:actor},{...submit,status:"approved"},
    {...submit,leave_type:"public_holiday"},{...submit,leave_date:"2026-02-30"},
    {...submit,leave_date:"0000-01-01"},{...submit,note:"x".repeat(501)},{...submit,note:"\u0000"}]){
    assert.equal((await f.invoke(body)).status,400);
  }
  assert.equal((await f.invoke({...submit,note:"x".repeat(9000)})).status,413);
  assert.deepEqual(f.calls,[]);
  for(const setup of [{user:{id:actor,is_anonymous:true}},{user:null},{authError:{code:"invalid"}}]){
    const h=fixture(setup);assert.equal((await h.invoke(submit)).status,401);
    assert.deepEqual(h.calls,[["auth","Bearer fixture","fixture"]]);
  }
});

test("submit passes the immutable request keys to the service and returns only the confirmed receipt",async()=>{
  const f=fixture({data:[{...base,note:"private",employee_id:actor,reviewer_id:id(99)}]});
  const r=await f.invoke(submit);
  assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(await r.json(),{success:true,company_id:company,request:base});
  await f.invoke(submit);
  const call=["submit_company_employee_leave_request",{p_actor:actor,p_company:company,p_request:key,
    p_day:base.leave_date,p_type:base.leave_type,p_note:submit.note}];
  assert.deepEqual(f.calls[1],call);assert.deepEqual(f.calls[3],call);
  assert.equal((await fixture({data:[{...base,leave_date:"2026-12-14"}]}).invoke(submit)).status,500);
});

test("only returns own minimal bounded history and rejects unexpected RPC results",async()=>{
  const rows=Array.from({length:21},(_,i)=>({...base,request_id:id(10+i),created_at,note:"private",employee_id:actor}));
  const f=fixture({data:rows});
  const result=await (await f.invoke(list)).json();
  assert.deepEqual(Object.keys(result),["success","company_id","page","requests","has_next"]);
  assert.equal(result.has_next,true);assert.equal(result.requests.length,20);
  assert.deepEqual(result.requests[0],{...base,request_id:id(10),created_at});
  assert.deepEqual(f.calls.at(-1),["list_company_employee_leave_requests",{p_actor:actor,p_company:company,p_page:0}]);
  assert.equal((await (await f.invoke({...list,page:49})).json()).has_next,false);
  for(const sample of [[rows[0],rows[0]],[{...rows[0],status:"internal"}],Array(22).fill(rows[0])]){
    assert.equal((await fixture({data:sample}).invoke(list)).status,500);
  }
});

test("safe conflict, scope and pending-limit responses do not reveal DB messages",async()=>{
  const expected=[["42501",403,"UNAVAILABLE"],["22023",400,"INVALID_REQUEST"],["PT409",409,"CONFLICT"],
    ["PT403",403,"LEAVES_DISABLED"],["PT429",429,"TOO_MANY_PENDING"],["XX999",500,"UNCONFIRMED"]];
  for(const [code,status,mapped] of expected){
    const r=await fixture({error:{code,message:"Do not expose tenant details"}}).invoke(submit);
    assert.equal(r.status,status);
    const result=await r.json();
    assert.equal(result.code,mapped);assert.doesNotMatch(result.error,/tenant details/);
  }
});
