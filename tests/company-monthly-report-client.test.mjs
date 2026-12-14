import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyMonthlyReport} from "../platform/company-monthly-report-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111",userId="22222222-2222-4222-8222-222222222222";
const month="2026-12", company={company_id:companyId,month_start:"2026-12-01",total_sales:120};
function fixtures(){
  const state={userId,company:{active:{id:companyId}},gate:{companyId,role:"owner",allowed:true,decision:"open_dashboard"}};
  const log=[];
  const records={attendance:[{
    company_id:companyId,employee_id:"staff",work_date:"2026-12-31",check_in:"2026-12-31T08:00:00Z",
    late_minutes:15,break_start:"2026-12-31T10:00:00Z",break_end:"2026-12-31T10:30:00Z"
  }],monthly_employee_sales_performance:[{...company,employee_id:"staff",achievement_percentage:null}],monthly_company_sales_performance:company};
  const options={contextProvider:{enabled:true,getSnapshot:()=>state},month,loadEmployeeChoices:async a=>{
    assert.equal(a.activeOnly,true);return [{id:"staff"}];
  },supabase:{from(table){
    const c={table,args:[]};log.push(c);
    const q={maybeSingle:async()=>({data:records[table]}),range:async(a,b)=>({data:records[table].slice(a,b+1)})};
    for(const f of ["select","eq","gte","lt","order"]) q[f]=(...args)=>(c.args.push([f,...args]),q);
    return q;
  }}};
  return {options,state,log,records};
}
test("monthly report scopes attendance by Cairo calendar dates and sales by company/month",async()=>{
  const {options,log}=fixtures();
  const r=await loadCompanyMonthlyReport(options);
  for(const call of log) assert.deepEqual(call.args[1],["eq","company_id",companyId]);
  assert.deepEqual(log[0].args.slice(2,4),[["gte","work_date","2026-12-01"],["lt","work_date","2027-01-01"]]);
  assert.deepEqual(log[1].args[2],["eq","month_start","2026-12-01"]);
  assert.deepEqual(log[2].args[2],["eq","month_start","2026-12-01"]);
  assert.deepEqual(r.employees[0].attendance,{days:1,lateMinutes:15,breakMinutes:30,missingCheckout:1});
  assert.equal(r.employees[0].sales.achievement_percentage,null);
});
test("invalid roles or dates fail before requests; switched company results are discarded",async()=>{
  const {options,state,log,records}=fixtures();
  await assert.rejects(loadCompanyMonthlyReport({...options,month:"2026-13"}),/Invalid report month/);
  state.gate.role="member";
  await assert.rejects(loadCompanyMonthlyReport(options),/owner or admin/);
  assert.equal(log.length,0);
  state.gate.role="owner";
  records.attendance[0].work_date="2027-01-01";
  await assert.rejects(loadCompanyMonthlyReport(options),/Invalid monthly report response/);
  const pending=loadCompanyMonthlyReport(options);
  state.company.active={id:"new"};
  assert.equal(await pending,null);
});
test("monthly report UI company entry avoids old export, profile reads and stale month",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let companyMonthlyView = 0"),html.indexOf("async function loadMonthlyReport(){"));
  assert.match(block,/provider\?\.enabled===true[^]*?return renderCompanyMonthlyReport\(sec,provider,view\);\s+}\s+await loadEmployees/);
  const view=block.split("Owner.renderMonthlyReport = async function")[0];
  assert.match(view,/input\.value === month/);
  assert.doesNotMatch(view,/mrExcel|mrPdf|db\.from/);
});
