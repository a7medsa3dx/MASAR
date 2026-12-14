import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyEmployeeCustomers} from "../platform/company-employee-customers-client.mjs";
const [companyId,employeeId,other,id]=Array.from({length:4},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const row={id,company_id:companyId,employee_id:employeeId,report_date:"2026-12-11",phone:null,whatsapp_username:"Known"};
function fixture(data=[row],override={}){
  const calls=[],initial={authStatus:"authenticated",userId:employeeId,gate:{allowed:true,role:"member",decision:"open_dashboard",companyId},
    company:{active:{company:{id:companyId},actor:{company_id:companyId,user_id:employeeId}}},...override};
  let state=initial;
  const builder={};
  for(const method of ["select","eq","order"])builder[method]=(...args)=>(calls.push([method,...args]),builder);
  builder.range=async(...args)=>{calls.push(["range",...args]);return {data:await data};};
  const supabase={from(table){calls.push(["from",table]);return builder;}};
  const provider={enabled:true,getSnapshot:()=>state};
  return {calls,provider,supabase,employeeId,switch(){state={...initial,userId:other};}};
}
test("customer reads select minimal fields scoped to the exact company and employee",async()=>{
  const h=fixture([{...row,notes:"Not projected"}]);
  const result=await loadCompanyEmployeeCustomers(h);
  assert.deepEqual(h.calls,[["from","employee_customers"],["select","id,company_id,employee_id,phone,whatsapp_username,report_date"],
    ["eq","company_id",companyId],["eq","employee_id",employeeId],["order","report_date",{ascending:false}],
    ["order","id",{ascending:false}],["range",0,30]]);
  assert.deepEqual(result.items,[{id,phone:null,whatsapp_username:"Known",report_date:row.report_date}]);
  assert.equal(result.hasNext,false);
});
test("other accounts, companies and unauthenticated contexts fail closed",async()=>{
  for(const data of [[{...row,company_id:other}],[{...row,employee_id:other}],[row,row]]){
    await assert.rejects(loadCompanyEmployeeCustomers(fixture(data)),/do not match/);
  }
  const unauth=fixture([row],{authStatus:"unauthenticated"});
  await assert.rejects(loadCompanyEmployeeCustomers(unauth),/Confirm/);
  assert.deepEqual(unauth.calls,[]);
});
test("a pending customer response is discarded after account switch",async()=>{
  let release;const h=fixture(new Promise(resolve=>{release=resolve;}));
  const pending=loadCompanyEmployeeCustomers(h);h.switch();release([row]);
  assert.equal(await pending,null);
});

test("enabled company context never opens legacy customer entry points, even with the viewer flag off",async()=>{
  const {installEmployeeCompanyCustomers}=await import("../platform/employee-company-customers-view.mjs");
  let legacyCalls=0;
  const names=["renderCustomers","renderOwnCustomerHistory","loadAssignments","pendingDot","editOwnCustomer","buildAddForm"];
  const legacy=()=>++legacyCalls;
  const Emp=Object.fromEntries(names.map(name=>[name,legacy]));
  const host={append(){},replaceChildren(){}};
  const windowRef={Emp,document:{getElementById:id=>id==="empCustomersBox"?host:null,
    createElement:()=>({})},addEventListener(){},removeEventListener(){}};
  const provider={enabled:false,getSnapshot:()=>({gate:{}})};
  assert.equal(installEmployeeCompanyCustomers({windowRef,provider,enabled:true}),null);
  assert.equal(Emp.renderCustomers,legacy);
  provider.enabled=true;
  const view=installEmployeeCompanyCustomers({windowRef,provider,enabled:false});
  for(const name of names)await Emp[name]();
  assert.equal(legacyCalls,0);
  view.destroy();
  assert.ok(names.every(name=>Emp[name]===legacy));
});
