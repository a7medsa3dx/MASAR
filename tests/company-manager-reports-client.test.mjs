import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {loadCompanyManagerReports,loadCompanyManagerReportDetail,companyDailyReportExportRows} from "../platform/company-manager-reports-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111", userId="22222222-2222-4222-8222-222222222222";
const day="2026-12-10", today="2026-12-11";
function setup() {
  const snapshot={userId,company:{active:{id:companyId}},gate:{companyId,role:"owner",allowed:true,decision:"open_dashboard"}};
  const calls=[], rows={employee_task_settings:[
    {company_id:companyId,employee_id:"hidden",setting_value:false},{company_id:companyId,employee_id:"hidden",setting_value:true},
    {company_id:companyId,employee_id:"shown",setting_value:null}
  ],daily_reports:[{id:"1",company_id:companyId,employee_id:"shown",report_date:day,campaign_title_snapshot:"Campaign A"}]};
  const options={date:day,policyDate:today,contextProvider:{enabled:true,getSnapshot:()=>snapshot},
    loadEmployeeChoices:async ({activeOnly})=>{
      assert.equal(activeOnly,false);
      return [{id:"shown",full_name:"Former member"},{id:"hidden",full_name:"Hidden"}];
    },
    supabase:{from(table){
      const c={table,args:[]};calls.push(c);
      const q={};
      for(const name of ["select","eq","lte","in","order","limit"]) q[name]=(...args)=>(c.args.push([name,...args]),q);
      q.maybeSingle=async()=>({data:rows[table][0]??null});
      q.range=async(start,end)=>({data:rows[table].slice(start,end+1)});
      return q;
    }}};
  return {snapshot,calls,rows,options};
}
test("filters company reporting visibility before reading only date-scoped rows, including inactive company employees",async()=>{
  const {calls,options}=setup();
  const r=await loadCompanyManagerReports(options);
  assert.equal(r.rows.length,1);
  assert.equal(r.rows[0].employeeName,"Former member");
  assert.equal(r.rows[0].campaign_title_snapshot,"Campaign A");
  assert.deepEqual(calls.map(x=>x.table),["employee_task_settings","daily_reports"]);
  for(const x of calls) assert.deepEqual(x.args.find(a=>a[0]==="eq"&&a[1]==="company_id"),["eq","company_id",companyId]);
  assert.ok(calls[0].args.some(a=>a[0]==="lte"&&a[2]===today));
  assert.deepEqual(calls[1].args.find(a=>a[0]==="in"),["in","employee_id",["shown"]]);
  assert.deepEqual(calls[1].args.find(a=>a[0]==="eq"&&a[1]==="report_date"),["eq","report_date",day]);
  assert.doesNotMatch(calls[1].args[0][1],/\*|notes|phone/);
});
test("future dates and non-admin roles fail before reading; a changed active company stops report retrieval",async()=>{
  const {snapshot,calls,options}=setup();
  await assert.rejects(loadCompanyManagerReports({...options,date:"2026-12-12"}),/Invalid report date/);
  snapshot.gate.role="member";
  await assert.rejects(loadCompanyManagerReports(options),/owner or admin/);
  assert.equal(calls.length,0);
  snapshot.gate.role="owner";
  const pending=loadCompanyManagerReports(options);
  snapshot.company.active={id:"other"};
  assert.equal(await pending,null);
  assert.deepEqual(calls.map(x=>x.table),["employee_task_settings"]);
});
test("selected company report navigation renders read-only summaries and drops earlier date results",async()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let ownerReportsLoadId = 0;"),html.indexOf("async function loadReports()"));
  const input={isConnected:true,value:today}, results={textContent:"",innerHTML:""};
  const sec={classList:{contains:()=>false},innerHTML:"",replaceChildren(){this.innerHTML="";input.isConnected=false;}};
  const el={reportsSection:sec,rpCompanyDate:input,rpCompanyResults:results};
  const pending=[];
  const snapshot={company:{active:{id:companyId}}};
  const ctx={window:{addEventListener(){},teamHubCompanyContextProvider:{enabled:true,getSnapshot:()=>snapshot}},
    A:{activeNav:"reports"},canOpenTenantManagerReports:()=>true,Owner:{},$:id=>el[id],db:{from(){throw Error("Legacy read");}},cairoToday:()=>today,
    getAppLocale:()=>"en",esc:String,num:String,pageHead:(title)=>title,console:{warn(){}},
    loadEmployeeChoices(){},loadCompanyAdminEmployeeChoices(){},mockLoad:args=>new Promise(resolve=>pending.push({args,resolve}))};
  vm.runInNewContext(block.replace('import("./platform/company-manager-reports-client.mjs")',
    'Promise.resolve({loadCompanyManagerReports:mockLoad})'),ctx);
  const older=ctx.Owner.renderReports("legacy-report-link");
  await new Promise(setImmediate);
  input.value=day;
  const newer=input.onchange();
  await new Promise(setImmediate);
  assert.equal(pending[0].args.date,today);
  assert.equal(pending[1].args.date,day);
  const rows=name=>({rows:[{employeeName:name}],isCurrent:()=>true});
  pending[1].resolve(rows("New date"));await newer;
  pending[0].resolve(rows("Old date"));await older;
  assert.match(results.innerHTML,/New date/);
  assert.doesNotMatch(results.innerHTML,/Old date|data-open-report/);
  assert.doesNotMatch(sec.innerHTML,/rpExport/);
});


const reportId="33333333-3333-4333-8333-333333333333", employeeId="44444444-4444-4444-8444-444444444444";
function detailSetup() {
  const state=setup();
  state.options={...state.options,reportId,employeeId,loadEmployeeChoices:async()=>[{id:employeeId,full_name:"Staff"}]};
  state.rows.daily_reports=[{company_id:companyId,employee_id:employeeId,id:reportId,report_date:day,notes:"Private report notes"}];
  state.rows.employee_task_settings=[{company_id:companyId,employee_id:employeeId,setting_value:true}];
  return state;
}
test("detail rechecks visibility and scopes notes to the exact company, report, employee and day",async()=>{
  const {options,calls}=detailSetup();
  const result=await loadCompanyManagerReportDetail(options);
  assert.equal(result.report.notes,"Private report notes");
  assert.equal(result.report.employeeName,"Staff");
  assert.deepEqual(calls[1].args.filter(a=>a[0]==="eq"),[
    ["eq","company_id",companyId],["eq","id",reportId],["eq","employee_id",employeeId],["eq","report_date",day]
  ]);
  assert.doesNotMatch(calls[1].args[0][1],/\*|phone/);
});
test("hidden member, departed scope and unavailable roster cannot trigger a detail read",async()=>{
  const hidden=detailSetup();
  hidden.rows.employee_task_settings=[{company_id:companyId,employee_id:employeeId,setting_value:false}];
  assert.equal((await loadCompanyManagerReportDetail(hidden.options)).report,null);
  assert.deepEqual(hidden.calls.map(c=>c.table),["employee_task_settings"]);
  const stale=detailSetup();
  const pending=loadCompanyManagerReportDetail(stale.options);
  stale.snapshot.company.active={id:"different"};
  assert.equal(await pending,null);
  assert.deepEqual(stale.calls.map(c=>c.table),["employee_task_settings"]);
  const missing=detailSetup();
  assert.equal((await loadCompanyManagerReportDetail({...missing.options,loadEmployeeChoices:async()=>[]})).report,null);
  assert.equal(missing.calls.length,1);
});
test("detail UI opens only a listed report and clears notes when a different date is selected",async()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let ownerReportsLoadId = 0;"),html.indexOf("async function loadReports()"));
  const input={isConnected:true,value:today}, list={textContent:"",innerHTML:""};
  const detail={innerHTML:"",hidden:true,replaceChildren(){this.innerHTML="";}};
  const els={reportsSection:{classList:{contains:()=>false}},rpCompanyDate:input,rpCompanyResults:list,rpCompanyDetail:detail};
  let resolveDetail;
  const requests=[];
  const snapshot={company:{active:{id:companyId}}};
  const ctx={window:{addEventListener(){},teamHubCompanyContextProvider:{enabled:true,getSnapshot:()=>snapshot}},
    A:{activeNav:"reports"},canOpenTenantManagerReports:()=>true,Owner:{},$:id=>els[id],db:{from(){throw Error("Legacy read");}},cairoToday:()=>today,
    getAppLocale:()=>"en",esc:String,num:String,pageHead:(title)=>title,console:{warn(){}},
    loadCompanyAdminEmployeeChoices(){},
    mockList:async()=>({rows:[{id:reportId,employee_id:employeeId,employeeName:"Staff"}],isCurrent:()=>true}),
    mockDetail:args=>{requests.push(args);return new Promise(resolve=>{resolveDetail=resolve;});},
    mockCustomers:async()=>({customers:[{phone:"Synthetic contact",notes:"Linked customer"}],isCurrent:()=>true})};
  vm.runInNewContext(block.replace('import("./platform/company-manager-reports-client.mjs")',
    'Promise.resolve({loadCompanyManagerReports:mockList,loadCompanyManagerReportDetail:mockDetail,loadCompanyManagerReportCustomers:mockCustomers})'),ctx);
  await ctx.Owner.renderReports();
  const click=id=>list.onclick({target:{closest:()=>({dataset:{companyReport:id}})}});
  click("not-listed");
  assert.equal(requests.length,0);
  click(reportId);
  assert.equal(requests.length,1);
  assert.equal(requests[0].date,today);
  resolveDetail({report:{notes:"Visible notes",report_date:today},isCurrent:()=>true});
  await new Promise(setImmediate);
  assert.match(detail.innerHTML,/Visible notes/);
  assert.match(detail.innerHTML,/Linked customer/);
  click(reportId);
  input.value=day;
  await input.onchange();
  resolveDetail({report:{notes:"Stale notes",report_date:today},isCurrent:()=>true});
  await new Promise(setImmediate);
  assert.equal(detail.hidden,true);
  assert.equal(detail.innerHTML,"");
});

test("customer details request only the report association view and exact day, report and company", async()=>{
  const {loadCompanyManagerReportCustomers}=await import("../platform/company-manager-reports-client.mjs");
  const {options,snapshot}=detailSetup();
  const resultRow={company_id:companyId,report_id:reportId,report_date:day,customer_id:"synthetic"};
  const calls=[];
  const client={from(table){
    assert.equal(table,"company_report_linked_customers");
    const q={select:()=>q,eq:(...args)=>(calls.push(args),q),order:()=>q,
      limit:async count=>{assert.equal(count,101);return {data:Array(101).fill(resultRow)};}};
    return q;
  }};
  const args={...options,supabase:client};
  const shown=await loadCompanyManagerReportCustomers(args);
  assert.equal(shown.customers.length,100);
  assert.equal(shown.truncated,true);
  assert.deepEqual(calls,[["company_id",companyId],["report_id",reportId],["report_date",day]]);
  const pending=loadCompanyManagerReportCustomers(args);
  snapshot.company.active={id:"other"};
  assert.equal(await pending,null);
});

test("manager report list and detail fail closed if response scopes don't match",async()=>{
  const otherCompany="99999999-9999-4999-8999-999999999999";
  const listState=setup();
  listState.rows.daily_reports[0].company_id=otherCompany;
  await assert.rejects(loadCompanyManagerReports(listState.options),/Invalid company reports result/);
  const policyState=setup();
  policyState.rows.employee_task_settings[0].company_id=otherCompany;
  await assert.rejects(loadCompanyManagerReports(policyState.options),/Invalid company report visibility/);
  assert.deepEqual(policyState.calls.map(x=>x.table),["employee_task_settings"]);
  const detailState=detailSetup();
  detailState.rows.employee_task_settings[0].employee_id=otherCompany;
  await assert.rejects(loadCompanyManagerReportDetail(detailState.options),/Invalid company report visibility/);
  assert.deepEqual(detailState.calls.map(x=>x.table),["employee_task_settings"]);
});

test("daily report export quotes spreadsheet formulas and excludes notes, contacts and internal identifiers",()=>{
  const rows=companyDailyReportExportRows([{report_date:day,employeeName:"\u200e  =1+1",
    campaign_title_snapshot:"@Formula",total_messages:"12",no_reply:"=SUM(2)",with_them:3,
    notes:"Do not export",customerPhone:"Do not export",company_id:companyId}],day,true);
  assert.deepEqual(rows[1],[day,"'\u200e  =1+1","'@Formula",12,"","","",3]);
  assert.doesNotMatch(JSON.stringify(rows),/Do not export|11111111/);
  assert.throws(()=>companyDailyReportExportRows([{report_date:"2026-12-09"}],day),/one selected date/);
});

test("manager report renderer issues no data reads when the opt-in or visible route is closed", async()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let ownerReportsLoadId = 0;"),html.indexOf("async function loadReports()"));
  let enabled=false,hidden=false;
  const section={classList:{contains:()=>hidden},set innerHTML(_){assert.fail("rendered closed report screen");}};
  const ctx={window:{addEventListener(){},teamHubCompanyContextProvider:{enabled:true}},Owner:{},
    A:{activeNav:"reports"},canOpenTenantManagerReports:()=>enabled,$:()=>section,db:{from(){assert.fail("queried closed report screen");}}};
  vm.runInNewContext(block,ctx);
  await ctx.Owner.renderReports("legacy-link");
  enabled=true;hidden=true;
  await ctx.Owner.renderReports("legacy-link");
});
