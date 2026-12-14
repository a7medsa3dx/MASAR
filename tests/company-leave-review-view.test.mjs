import assert from "node:assert/strict";
import test from "node:test";
import {createCompanyLeaveReviewClient} from "../platform/company-leave-review-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,company,employee,request]=[1,2,3,4].map(id);
function fixture({role="owner",target=employee}={}){
  const calls=[];
  let current={actor:{user_id:actor,company_id:company},company:{id:company,name:"Fixture North"}};
  const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId:actor,company:{active:current},
    gate:{allowed:true,decision:"open_dashboard",role,companyId:company}})};
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:actor},access_token:"fixture"}}};}},
    functions:{async invoke(name,opts){
      calls.push([name,opts.body]);const body=opts.body;
      if(name==="company-member-admin-directory")return {data:{success:true,company_id:company,employees:[{id:target,active:true,full_name:"Fixture Staff"}]}};
      if(body.action==="list")return {data:{success:true,company_id:company,page:0,has_next:false,
        requests:[{request_id:request,employee_id:employee,leave_date:"2026-12-12",leave_type:"annual_leave",note:"private"}]}};
      return {data:{success:true,company_id:company,request_id:request,status:"approved"}};
    }}};
  return {provider,supabase,calls,switch(){current={...current};}};
}
test("review scope requires company owner/admin and binds decision to a current verified roster row",async()=>{
  assert.throws(()=>createCompanyLeaveReviewClient(fixture({role:"team_leader"})),/owner or admin/);
  const f=fixture(),client=createCompanyLeaveReviewClient(f),loaded=await client.list(0);
  assert.deepEqual(loaded.items,[{id:request,employeeId:employee,name:"Fixture Staff",date:"2026-12-12",type:"annual_leave"}]);
  await assert.rejects(client.decide("approve",{...loaded.items[0]}),/exact request/);
  assert.equal(await client.decide("approve",loaded.items[0]),"approved");
  assert.deepEqual(f.calls.at(-1),["company-leave-request-review",{action:"approve",company_id:company,request_id:request,
    employee_id:employee,leave_date:"2026-12-12",leave_type:"annual_leave"}]);
});
test("unknown roster members are not rendered, and a delayed decision is dropped after switch",async()=>{
  const hidden=createCompanyLeaveReviewClient(fixture({target:id(99)}));
  assert.deepEqual(await hidden.list(0),{items:[],hasNext:false,missing:true});
  const f=fixture(),client=createCompanyLeaveReviewClient(f),row=(await client.list(0)).items[0];
  let finish;
  f.supabase.functions.invoke=()=>new Promise(resolve=>{finish=resolve;});
  const task=client.decide("approve",row);
  await new Promise(resolve=>setImmediate(resolve));
  f.switch();finish({data:{success:true,company_id:company,request_id:request,status:"approved"}});
  assert.equal(await task,null);
});
