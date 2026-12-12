import test from "node:test";
import assert from "node:assert/strict";
import {EmployeeSalesModuleDisabled,loadCompanyEmployeeMonthlySales} from "../platform/company-employee-monthly-sales-client.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,employee,other]=[1,2,3,4].map(id);
function setup(){
  let view, user=employee, queued, calls=[];
  const setCompany=(companyId,role="member")=>{
    view={gate:{allowed:true,decision:"open_dashboard",role,companyId},userId:employee,authStatus:"authenticated",
      company:{active:{actor:{user_id:employee,company_id:companyId},company:{id:companyId}}}};
  };
  setCompany(north);
  const row={employee_id:employee,company_id:north,month_start:"2027-04-01",plus_sales:"100.23",
    triple_zero_sales:"0",total_sales:"100.23",plus_count:"1",triple_zero_count:"0",
    target_enabled:true,target_amount:"200",achievement_percentage:"50.12"};
  const fetch={provider:{enabled:true,getSnapshot:()=>view},employeeId:employee,month:"2027-04",
    supabase:{auth:{async getSession(){return {data:{session:{user:{id:user},access_token:"local-test-token"}}};}},
      async rpc(name,args){calls.push({name,args});return queued?queued():{data:[row]};}}};
  return {fetch,row,calls,setCompany,setUser:id=>{user=id;},queue:f=>{queued=f;}};
}

test("loads the current employee's month and strips unrelated fields",async()=>{
  const t=setup();t.row.customer_phone="not exposed";t.row.commission_amount="not exposed";
  const summary=await loadCompanyEmployeeMonthlySales(t.fetch);
  assert.deepEqual(t.calls,[{name:"get_company_employee_monthly_sales",args:{p_company_id:north,p_month_start:"2027-04-01"}}]);
  assert.equal(summary.plus_sales,"100.23");assert.equal(summary.achievement_percentage,"50.12");
  assert.equal(Object.hasOwn(summary,"customer_phone"),false);assert.equal(Object.hasOwn(summary,"commission_amount"),false);
  assert.equal(summary.isCurrent(),true);t.setCompany(south);assert.equal(summary.isCurrent(),false);
});

test("rejects a mismatched view, session or month and ignores old responses",async()=>{
  const t=setup();t.row.company_id=south;
  await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),/do not match/);
  t.setCompany(north,"owner");await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),/signed-in employee/);
  t.setCompany(north);t.setUser(other);await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),/employee session/);
  await assert.rejects(loadCompanyEmployeeMonthlySales({...t.fetch,month:"2027-00"}),/valid sales month/);
  t.setUser(employee);
  t.queue(async()=>{t.setCompany(south);return {data:[t.row]};});
  assert.equal(await loadCompanyEmployeeMonthlySales(t.fetch),null);
  assert.equal(t.calls.length,2);
});

test("rejects hidden or missing target inconsistencies",async()=>{
  const t=setup();t.row.target_enabled=false;
  await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),/do not match/);
  t.row.target_amount=t.row.achievement_percentage=null;
  assert.equal((await loadCompanyEmployeeMonthlySales(t.fetch)).target_amount,null);
});


test("shows a scoped module-off reason without mistaking access denial or stale results for disabled sales",async()=>{
  const t=setup();
  const disabled={error:{code:"PT403",message:"Company sales module disabled"}};
  t.queue(()=>disabled);
  await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),EmployeeSalesModuleDisabled);
  t.queue(()=>({error:{code:"42501",message:"Employee sales are not available in this company"}}));
  await assert.rejects(loadCompanyEmployeeMonthlySales(t.fetch),error=>!(error instanceof EmployeeSalesModuleDisabled));
  t.queue(()=>{t.setCompany(south);return disabled;});
  assert.equal(await loadCompanyEmployeeMonthlySales(t.fetch),null);
});
