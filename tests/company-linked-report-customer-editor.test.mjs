import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyReportCatalog} from "../platform/company-linked-report-customer-editor.mjs";
test("company catalog refuses mismatched and late responses rather than using a global fallback",async()=>{
 let valid=true;
 const scope={companyId:"north",isCurrent:()=>valid};
 const make=company_id=>({functions:{async invoke(name,{body,headers}){
   assert.equal(name,"company-employee-daily-report");assert.equal(headers.Authorization,"Bearer fake");
   assert.deepEqual(body,{company_id:"north",action:"catalog"});
   return {data:{success:true,company_id,applications:[{id:"1",label:"Approved",internal:true}]}};
 }}});
 await assert.rejects(loadCompanyReportCatalog({supabase:make("south"),scope,current:()=>true,token:"fake"}),/unavailable/);
 assert.deepEqual(await loadCompanyReportCatalog({supabase:make("north"),scope,current:()=>true,token:"fake"}),[{id:"1",label:"Approved"}]);
 const old={functions:{async invoke(){valid=false;return {data:{success:true}};}}};
 assert.equal(await loadCompanyReportCatalog({supabase:old,scope,current:()=>valid,token:"fake"}),null);
});
