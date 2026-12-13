import assert from "node:assert/strict";
import {test} from "node:test";
import {loadEmployeeSaleTerms} from "../platform/company-employee-sale-terms-client.mjs";
const companyId="12345678-0000-4000-8000-000000000001",applicationId="12345678-0000-4000-8000-000000000002";
const scope={companyId,employeeId:"fixture",isCurrent:()=>true};
test("approved sale preflight uses exact company and application, with no inferred type or customer fields",async()=>{
  const session={user:{id:"fixture"},access_token:"synthetic-token"};
  let returned=applicationId;
  const supabase={auth:{getSession:async()=>({data:{session}})},functions:{async invoke(name,options){
    assert.equal(name,"company-pending-sale-terms");
    assert.deepEqual(options,{headers:{Authorization:"Bearer synthetic-token"},
      body:{company_id:companyId,application_id:applicationId,sale_type_id:null}});
    return {data:{company_id:companyId,application:{id:returned,label:"Approved app"},sale_type:null}};
  }}};
  const input={supabase,scope,applicationId};
  assert.deepEqual(await loadEmployeeSaleTerms(input),{label:"Approved app"});
  returned=companyId;
  await assert.rejects(loadEmployeeSaleTerms(input));
  const prior=supabase.functions.invoke;
  supabase.functions.invoke=async(...args)=>{const value=await prior(...args);session.access_token="changed";return value;};
  assert.equal(await loadEmployeeSaleTerms(input),null);
});

test("employee category catalog projects current matching company IDs and nothing else",async()=>{
  const {loadEmployeeSaleCategories}=await import("../platform/company-employee-sale-terms-client.mjs");
  const rows=[{id:applicationId,label:"Retail",rate:99}];
  const supabase={auth:{getSession:async()=>({data:{session:{user:{id:"fixture"},access_token:"synthetic"}}})},
    async rpc(fn,args){
      assert.equal(fn,"read_company_employee_sale_categories");
      assert.deepEqual(args,{p_company:companyId});
      return {data:{company_id:companyId,categories:rows}};
    }};
  const args={scope,supabase};
  assert.deepEqual(await loadEmployeeSaleCategories(args),[{id:applicationId,label:"Retail"}]);
  rows.push({id:applicationId.toUpperCase(),label:"Direct"});
  await assert.rejects(loadEmployeeSaleCategories(args));
});
