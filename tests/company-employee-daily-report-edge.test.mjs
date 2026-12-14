import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyEmployeeDailyReportHandler} from "../supabase/functions/company-employee-daily-report/handler.mjs";
const uid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const day="2026-12-11",company=uid(1),campaign=uid(2),report=uid(3),actor=uid(4);
const request=(body={},origin="https://fixture.example.invalid")=>new Request("http://127.0.0.1/employee",{
 method:"POST",headers:{Authorization:"Bearer fixture",Origin:origin},body:JSON.stringify({
  company_id:company,campaign_id:campaign,report_date:day,total_messages:3,interested:1,no_reply:1,not_interested:1,with_them:0,notes:null,...body
 })
});
test("the initial report Edge handler defaults off and rejects nonmatching receipts",async()=>{
 let authorized=0,enabled=false,mismatch=false;
 const handler=buildCompanyEmployeeDailyReportHandler({enabled:()=>enabled,allowedOrigins:["https://fixture.example.invalid"],
  getUserClient:()=>({auth:{async getUser(){authorized++;return {data:{user:{id:actor}}};}}}),
  getServiceClient:()=>({async rpc(name,args){
   assert.equal(name,"submit_employee_daily_report_initial");assert.equal(args.p_actor,actor);
   return {data:[{report_id:report,company_id:company,campaign_id:campaign,report_date:mismatch?"2026-12-12":day}]};
  }})
 });
 assert.equal((await handler(request())).status,403);
 enabled=true;
 assert.equal((await handler(request({},"https://unexpected.invalid"))).status,403);
 assert.equal(authorized,0);
 mismatch=true;
 assert.equal((await handler(request())).status,500);
 mismatch=false;
 const accepted=await handler(request());assert.equal(accepted.status,201);
 assert.deepEqual(await accepted.json(),{success:true,report_id:report,company_id:company,campaign_id:campaign,report_date:day});
});
