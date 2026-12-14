import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyEmployeePendingAssignments} from "../platform/company-employee-pending-assignments.mjs";
const [companyId,employeeId,other,id]=Array.from({length:4},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const row={id,company_id:companyId,assigned_to:employeeId,assigned_at:"2026-12-11T10:00:00Z",phone:null,whatsapp_username:"Known"};
function fixture(data=[row]){
  const calls=[],current={authStatus:"authenticated",userId:employeeId,gate:{allowed:true,role:"member",decision:"open_dashboard",companyId},
    company:{active:{company:{id:companyId},actor:{company_id:companyId,user_id:employeeId}}}};
  return {calls,provider:{enabled:true,getSnapshot:()=>current},
    supabase:{async rpc(...args){calls.push(args);return {data:await data};}},employeeId,
    close(){current.authStatus="unauthenticated";current.userId=null;}};
}
test("pending assignment RPC accepts no browser employee identity or update payload",async()=>{
  const h=fixture([{...row,manager_note:"Excluded"}]);
  const data=await loadCompanyEmployeePendingAssignments(h);
  assert.deepEqual(h.calls,[["list_company_employee_pending_assignments",{p_company_id:companyId,p_page:0}]]);
  assert.deepEqual(data.items,[{id,phone:null,whatsapp_username:"Known",assigned_at:row.assigned_at}]);
});
test("assignment rows from the wrong workspace/employee fail closed; old responses are ignored",async()=>{
  for(const patch of [{company_id:other},{assigned_to:other},{assigned_at:"not-a-date"}]){
    await assert.rejects(loadCompanyEmployeePendingAssignments(fixture([{...row,...patch}])),/do not match/);
  }
  let release;
  const h=fixture(new Promise(resolve=>{release=resolve;}));
  const pending=loadCompanyEmployeePendingAssignments(h);h.close();release([row]);
  assert.equal(await pending,null);
});
