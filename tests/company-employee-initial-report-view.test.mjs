import test from "node:test";
import assert from "node:assert/strict";
import {submitCompanyInitialReport,installCompanyEmployeeInitialReport} from "../platform/company-employee-initial-report-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const initial={campaign_id:id(2),report_date:"2026-12-11",notes:null,
  total_messages:5,interested:2,no_reply:2,not_interested:1,with_them:0};
test("initial report publishes only exact reviewed values through the scoped Edge service",async()=>{
  const scope={companyId:id(1),isCurrent:()=>true};
  const supabase={functions:{async invoke(name,{headers,body}){
    assert.equal(name,"company-employee-daily-report");
    assert.equal(headers.Authorization,"Bearer synthetic");
    assert.deepEqual(body,{company_id:scope.companyId,...initial});
    return {data:{success:true,company_id:id(1),report_id:id(3),campaign_id:id(2),report_date:initial.report_date}};
  }}};
  assert.equal(await submitCompanyInitialReport({supabase,scope,current:()=>true,token:"synthetic",report:initial}),id(3));
});
test("scope changes ignore old receipts, and initial reports are disabled by default",async()=>{
  let current=true;
  const scope={companyId:id(1),isCurrent:()=>current};
  const supabase={functions:{async invoke(){current=false;return {data:{success:true,report_id:id(3)}};}}};
  assert.equal(await submitCompanyInitialReport({supabase,scope,current:()=>current,token:"synthetic",report:initial}),null);
  assert.equal(installCompanyEmployeeInitialReport({windowRef:{},provider:{enabled:true},supabase}),null);
});

test("linked report requires the exact returned customer count",async()=>{
  const scope={companyId:id(1),isCurrent:()=>true};
  const report={...initial,total_messages:6,with_them:1,customers:[{phone:"01000000001",whatsapp_username:null,
    notes:null,is_foreign:false,apps:[{application_type_id:"2",amount:25.5}]}]};
  const supabase={functions:{async invoke(_name,{body}){
    assert.deepEqual(body.customers,report.customers);
    return {data:{success:true,report_id:id(3),company_id:id(1),campaign_id:id(2),report_date:initial.report_date,customer_count:0}};
  }}};
  await assert.rejects(submitCompanyInitialReport({supabase,scope,current:()=>true,token:"synthetic",report}),/not confirmed/);
});
