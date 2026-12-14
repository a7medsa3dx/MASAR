import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanySameDayEdit,updateCompanySameDayEdit} from "../platform/company-employee-same-day-report-edit-client.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),date="2026-12-11";
const company_id=id(1),opened={report_id:id(2),campaign_id:id(3),revision:"9007199254740993",
 total_messages:4,interested:1,no_reply:1,not_interested:1,with_them:1,notes:null};
const ctx={scope:{companyId:company_id,isCurrent:()=>true},token:"fixture",current:()=>true,date};
test("edit read projects exact fields and rejects other company",async()=>{
 const make=company=>({functions:{async invoke(){return {data:{success:true,report_date:date,company_id:company,report:{...opened,customers:[{}]}}};}}});
 assert.deepEqual(await loadCompanySameDayEdit({...ctx,supabase:make(company_id)}),opened);
 await assert.rejects(loadCompanySameDayEdit({...ctx,supabase:make(id(9))}),/Could not confirm/);
});
test("edit pins precise revision, verifies receipt and never submits linked data",async()=>{
 const counts={total_messages:5,interested:2,no_reply:1,not_interested:1};
 const supabase={functions:{async invoke(name,{body,headers}){
   assert.equal(name,"company-employee-daily-report-edit");
   assert.equal(headers.Authorization,"Bearer fixture");
   assert.deepEqual(body,{action:"update",company_id,report_date:date,report_id:opened.report_id,campaign_id:opened.campaign_id,
     revision:opened.revision,...counts,notes:"Fixture edit"});
   return {data:{success:true,report_date:date,company_id,report:{report_id:opened.report_id,campaign_id:opened.campaign_id,revision:"9007199254740994"}}};
 }}};
 assert.equal(await updateCompanySameDayEdit({...ctx,supabase,opened,counts,notes:"Fixture edit"}),opened.report_id);
});
