import vm from "node:vm";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {loadCompanyEmployeeReports} from "../platform/company-employee-reports-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111",employeeId="22222222-2222-4222-8222-222222222222";
const today="2026-12-11", current={company_id:companyId,employee_id:employeeId,report_date:today};
function fixture() {
  const state={userId:employeeId,company:{active:{id:companyId}},gate:{companyId,role:"member",allowed:true,decision:"open_dashboard"}};
  const log=[], rows={employee_task_settings:{setting_value:true},daily_reports:current,
    ad_campaigns:{company_id:companyId,title:"Chosen company campaign",starts_on:today}};
  const options={contextProvider:{enabled:true,getSnapshot:()=>state},employeeId,today,supabase:{from(table){
    const call={table,args:[]};log.push(call);
    const q={maybeSingle:async()=>({data:rows[table]}),then:resolve=>resolve({data:[{...current,report_date:"2026-12-10"}]})};
    for(const op of ["select","eq","is","lte","lt","order","limit"]) q[op]=(...args)=>(call.args.push([op,...args]),q);
    return q;
  }}};
  return {state,log,rows,options};
}
test("employee views own company reports and only today's company campaign",async()=>{
  const {options,log}=fixture();
  const info=await loadCompanyEmployeeReports(options);
  assert.equal(info.todayReport,current);
  assert.equal(info.history[0].report_date,"2026-12-10");
  assert.equal(info.campaign.title,"Chosen company campaign");
  for(const c of log) {
    assert.ok(c.args.some(a=>a[0]==="eq"&&a[1]==="company_id"&&a[2]===companyId));
    assert.doesNotMatch(c.args[0][1],/\*/);
    if(c.table!=="ad_campaigns") assert.ok(c.args.some(a=>a[0]==="eq"&&a[1]==="employee_id"&&a[2]===employeeId));
  }
  assert.deepEqual(log[1].args.at(-1),["eq","report_date",today]);
  assert.deepEqual(log[2].args.at(-1),["limit",8]);
});
test("not required, switched workspace and an employee identity mismatch never read report rows",async()=>{
  const {options,rows,state,log}=fixture();
  rows.employee_task_settings.setting_value=false;
  assert.equal((await loadCompanyEmployeeReports(options)).required,false);
  assert.equal(log.length,1);
  await assert.rejects(loadCompanyEmployeeReports({...options,employeeId:companyId}),/signed-in employee/);
  assert.equal(log.length,1);
  rows.employee_task_settings.setting_value=true;
  const pending=loadCompanyEmployeeReports(options);
  state.company.active={id:"new"};
  assert.equal(await pending,null);
  assert.equal(log.length,2);
});
test("employee report company entry cannot fall through to legacy submission or customer code",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let employeeCompanyReportView = 0;"),html.indexOf("Emp.renderCustomers = async"));
  assert.match(block,/if \(companyEmployeeReportsEnabled\(\) \|\| provider\?\.enabled === true\) \{[^]*?return renderEmployeeCompanyReports\(box,provider,view\);\s+}\s+if \(!employeeTaskEnabled/);
  assert.doesNotMatch(block.slice(0,block.indexOf("Emp.renderReport = async function")),/\.insert\(|\.update\(|rpSave|A\.campaign/);
  assert.match(block,/box\.onclick = null; box\.replaceChildren\(\)/);
});
test("employee report view opens its own history without creating a submission form",async()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const start=html.indexOf("let employeeCompanyReportView = 0;");
  const end=html.indexOf("  if (!employeeTaskEnabled",html.indexOf("Emp.renderReport = async function",start));
  const code=html.slice(start,end)+"\n};";
  const box={innerHTML:"",textContent:"",replaceChildren(){this.innerHTML="";}};
  const snapshot={company:{active:{id:companyId}}}, listeners={};
  const context={window:{teamHubCompanyContextProvider:{enabled:true,getSnapshot:()=>snapshot},
    addEventListener(type,cb){listeners[type]=cb;}},Emp:{},A:{empTab:"report"},
    $:()=>box,me:()=>employeeId,isPreview:()=>false,companyEmployeeReportsEnabled:()=>true,
    cairoToday:()=>today,getAppLocale:()=>"en",esc:String,num:String,db:{},
    mock:async()=>({required:true,todayReport:{notes:"Today’s own notes"},history:[{report_date:"2026-12-10",notes:"Prior own notes"}],
      campaign:{title:"Selected campaign"},isCurrent:()=>true})};
  vm.runInNewContext(code.replace('import("./platform/company-employee-reports-client.mjs")',
    'Promise.resolve({loadCompanyEmployeeReports:mock})'),context);
  await context.Emp.renderReport();
  assert.match(box.innerHTML,/Today’s own notes/);
  assert.match(box.innerHTML,/Selected campaign/);
  box.onclick({target:{closest:()=>({dataset:{companyReportDay:"2026-12-10"}})}});
  assert.match(box.innerHTML,/Prior own notes/);
  assert.doesNotMatch(box.innerHTML,/Today’s own notes|rpSave/);
  listeners["teamhub:company-context-change"]({detail:{enabled:true,gate:{decision:"select_company"}}});
  assert.equal(box.innerHTML,"");
});
