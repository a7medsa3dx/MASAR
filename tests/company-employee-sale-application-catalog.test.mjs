import assert from "node:assert/strict";
import {test} from "node:test";
import {installEmployeeSaleApplicationCatalog,loadEmployeeSaleApplications} from "../platform/company-employee-sale-application-catalog.mjs";

const row={company_id:"north",application_type_id:"12",label:"North application"};
function fixture(data=[row]) {
  const traces=[];
  let userId="employee-a",current=true,checks=0;
  const options={scope:{companyId:"north",employeeId:"employee-a",isCurrent:()=>current},
    supabase:{
      auth:{async getSession(){checks++;return {data:{session:{user:{id:userId},access_token:"synthetic"}}};}},
      async rpc(name,payload){traces.push([name,payload]);return {data};},
    },
  };
  return {options,traces,checks:()=>checks,replace:()=>{userId="employee-b";},switchCompany:()=>{current=false;}};
}

test("reads only the initial pending sale application catalog for the exact company",async()=>{
  const a=fixture([{...row,ignored_field:"not whitelisted"}]);
  assert.deepEqual(await loadEmployeeSaleApplications(a.options),[{id:"12",label:"North application"}]);
  assert.deepEqual(a.traces,[["get_company_employee_sale_pending_catalog",{p_company_id:"north"}]]);
  assert.equal(a.checks(),2);
  const empty=fixture([]);
  assert.deepEqual(await loadEmployeeSaleApplications(empty.options),[]);
  assert.equal(empty.traces.length,1);
});
test("denies wrong company, unbounded result, duplicate ID or normalized label",async()=>{
  for(const data of [
    [{...row,company_id:"south"}],Array(101).fill(row),[row,row],
    [row,{...row,application_type_id:"13",label:"NORTH APPLICATION"}],[{...row,label:" "}],
  ])await assert.rejects(loadEmployeeSaleApplications(fixture(data).options));
});
test("old workspace is discarded and a replacement actor cannot reuse a pending result",async()=>{
  for(const key of ["switchCompany","replace"]){
    const f=fixture();
    let release,called;
    const held=new Promise(resolve=>{called=resolve;});
    f.options.supabase.rpc=()=>new Promise(resolve=>{release=resolve;called();});
    const request=loadEmployeeSaleApplications(f.options);
    await held;f[key]();release({data:[row]});
    if(key==="replace")await assert.rejects(request,/Verify employee session/);
    else assert.equal(await request,null);
  }
  const invalid=fixture();invalid.replace();
  await assert.rejects(loadEmployeeSaleApplications(invalid.options),/Verify employee session/);
  assert.equal(invalid.traces.length,0);
});
test("the feature does not mount by default",()=>{
  assert.equal(installEmployeeSaleApplicationCatalog({windowRef:{},provider:{enabled:true},supabase:fixture().options.supabase}),null);
});
