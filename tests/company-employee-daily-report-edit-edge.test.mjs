import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyDailyReportEditHandler} from "../supabase/functions/company-employee-daily-report-edit/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),day="2026-12-11";
const request=body=>new Request("http://127.0.0.1/edit",{method:"POST",headers:{Authorization:"Bearer fixture"},body:JSON.stringify(body)});
const patch={action:"update",company_id:id(1),report_date:day,report_id:id(2),campaign_id:id(3),revision:"4",
 total_messages:4,interested:1,no_reply:1,not_interested:1,notes:null};
test("report edit refuses extra identity fields and never accepts an unrelated receipt",async()=>{
 let invokes=0;
 const handler=buildCompanyDailyReportEditHandler({enabled:()=>true,
  getUserClient:()=>({auth:{async getUser(){return {data:{user:{id:id(4)}}};}}}),
  getServiceClient:()=>({async rpc(_name,args){invokes++;assert.equal(args.p_actor,id(4));assert.equal(args.p_revision,"4");
    return {data:[{company_id:id(1),report_id:id(99),campaign_id:id(3),report_date:day,revision:5}]};}})
 });
 assert.equal((await handler(request({...patch,employee_id:id(9)}))).status,400);
 assert.equal((await handler(request({...patch,revision:"0004"}))).status,400);
 assert.equal(invokes,0);
 assert.equal((await handler(request(patch))).status,500);
 assert.equal(invokes,1);
});
