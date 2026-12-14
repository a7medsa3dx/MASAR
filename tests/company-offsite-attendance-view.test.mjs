import test from "node:test";
import assert from "node:assert/strict";
import {checkCompanyOffsiteAvailability,installCompanyOffsiteAttendance} from "../platform/company-offsite-attendance-view.mjs";
const day="2026-12-11",companyId="fixture-company";
test("offsite needs a positive, date- and workspace-matching response",async()=>{
  const scope={companyId,isCurrent:()=>true},live={success:true,company_id:companyId,work_date:day,offsite_check_in_available:true};
  for(const [data,allowed] of [[live,true],[{...live,work_date:"2026-12-12"},false],
    [{...live,company_id:"other"},false],[{...live,offsite_check_in_available:"true"},false],[null,false]]){
    const supabase={functions:{invoke:async(name,{body})=>{
      assert.equal(name,"employee-attendance");
      assert.deepEqual(body,{company_id:companyId,action:"status"});
      return {data};
    }}};
    assert.equal(await checkCompanyOffsiteAvailability({supabase,scope,workDate:day}),allowed);
  }
});
test("late permission after a scope change stays closed; feature is off by default",async()=>{
  let active=true;
  const scope={companyId,isCurrent:()=>active};
  const supabase={functions:{invoke:async()=>{active=false;return {data:{
    success:true,company_id:companyId,work_date:day,offsite_check_in_available:true
  }};}}};
  assert.equal(await checkCompanyOffsiteAvailability({supabase,scope,workDate:day}),false);
  assert.equal(installCompanyOffsiteAttendance({provider:{enabled:true},windowRef:{},supabase}),null);
});
