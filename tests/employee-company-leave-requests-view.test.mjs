import assert from "node:assert/strict";
import test from "node:test";
import {createEmployeeLeaveRequestsClient,leaveRequestDateBounds} from "../platform/employee-company-leave-requests-view.mjs";
const uid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [employee,company,key,receipt]=[1,2,3,4].map(uid),{min}=leaveRequestDateBounds();
const input={id:key,date:min,type:"annual_leave",note:"  Fixture note  "};
const row={request_id:receipt,leave_date:min,leave_type:"annual_leave",status:"pending",note:"Must not be projected"};
function fixture(){
  let current=true,sessionId=employee;
  const calls=[];
  const scope={companyId:company,employeeId:employee,isCurrent:()=>current};
  const supabase={auth:{async getSession(){return {data:{session:{access_token:"test-only",user:{id:sessionId}}}};}},
    functions:{async invoke(name,opts){
      calls.push([name,opts]);
      return {data:{success:true,company_id:company,request:row,page:0,requests:[row],has_next:false}};
    }}};
  return {client:createEmployeeLeaveRequestsClient({scope,supabase}),supabase,calls,leave(){current=false;},switch(){sessionId=uid(22);}};
}
test("requires explicit prepared intent and keeps the exact key on a retry",async()=>{
  const f=fixture();
  await assert.rejects(f.client.submit(input),/Review/);
  const prepared=f.client.prepare(input);
  const result=await f.client.submit(prepared);await f.client.submit(prepared);
  assert.deepEqual(result,{id:receipt,date:min,type:"annual_leave",status:"pending"});
  const call=["company-employee-leave-requests",{headers:{Authorization:"Bearer test-only"},
    body:{action:"submit",company_id:company,request_id:key,leave_date:min,leave_type:"annual_leave",note:"Fixture note"}}];
  assert.deepEqual(f.calls,[call,call]);
});
test("no stale dispatch and no private fields in own history",async()=>{
  const f=fixture();
  assert.deepEqual(await f.client.list(0),{requests:[{id:receipt,date:min,type:"annual_leave",status:"pending"}],hasNext:false});
  assert.equal(await f.client.list(0,()=>false),null);
  f.switch();
  await assert.rejects(f.client.list(0),/Verify/);
  assert.equal(f.calls.length,1);
});
test("a late request receipt is ignored after switching workspace",async()=>{
  const f=fixture(),prepared=f.client.prepare(input);
  let finish;
  f.supabase.functions.invoke=()=>new Promise(resolve=>{finish=resolve;});
  const task=f.client.submit(prepared);
  await new Promise(resolve=>setImmediate(resolve));
  f.leave();
  finish({data:{success:true,company_id:company,request:row}});
  assert.equal(await task,null);
});
