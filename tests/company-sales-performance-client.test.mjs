import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {COMPANY_SALES_MONTHS,loadCompanySalesPerformance} from "../platform/company-sales-performance-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111";
const userId="22222222-2222-4222-8222-222222222222";
const base={company_id:companyId,month_start:"2026-12-01"};
function fixture() {
  const state={userId,company:{active:{id:companyId}},gate:{companyId,role:"admin",allowed:true,decision:"open_dashboard"}};
  const settings={summary:{...base,company_target:1000},rows:[],error:null};
  const calls=[];
  const options={month:"2026-12",contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{from(view){
    const trace=[view];calls.push(trace);
    const q={
      maybeSingle:async()=>({data:settings.summary,error:settings.error}),
      range:async(a,b)=>{trace.push(["range",a,b]);return {data:settings.rows.slice(a,b+1)};}
    };
    for (const k of ["select","eq","order"]) q[k]=(...args)=>(trace.push([k,...args]),q);
    return q;
  }}};
  return {settings,options,state,calls};
}

test("sales performance loads only explicit company/month aggregate fields and pages the full employee list",async()=>{
  const {settings,options,calls}=fixture();
  settings.rows=Array.from({length:501},(_,i)=>({...base,employee_id:String(i),commission_amount:2}));
  const data=await loadCompanySalesPerformance(options);
  assert.equal(data.summary.company_target,1000);
  assert.equal(data.employees.length,501);
  assert.equal(Object.hasOwn(data.employees[500],"commission_amount"),false);
  assert.deepEqual(calls.map(x=>x[0]),["monthly_company_sales_performance","monthly_employee_sales_performance","monthly_employee_sales_performance"]);
  for (const c of calls) {
    assert.match(c[1][1],/^company_id,month_start,/);
    assert.doesNotMatch(c[1][1],/commission/);
    assert.deepEqual(c.slice(2,4),[["eq","company_id",companyId],["eq","month_start","2026-12-01"]]);
  }
  assert.deepEqual(calls[2].slice(4),[["order","employee_code"],["order","employee_id"],["range",500,999]]);
});

test("sales month picker exposes exactly 2026/27; invalid months and member context do not query",async()=>{
  const {state,options,calls}=fixture();
  assert.equal(COMPANY_SALES_MONTHS.length,24);
  assert.equal(COMPANY_SALES_MONTHS[0],"2026-01");
  assert.equal(COMPANY_SALES_MONTHS.at(-1),"2027-12");
  for (const month of ["2028-01","2027-13","2026-2",null]) await assert.rejects(loadCompanySalesPerformance({...options,month}),/sales month/);
  state.gate.role="member";
  await assert.rejects(loadCompanySalesPerformance(options),/owner or admin/);
  assert.deepEqual(calls,[]);
});

test("unavailable months stay empty; wrong month, duplicate rows, mixed company or data errors are not rendered",async()=>{
  const {settings,options}=fixture();
  settings.summary=null;
  const empty=await loadCompanySalesPerformance(options);
  assert.equal(empty.summary,null);
  assert.deepEqual(empty.employees,[]);
  for (const rows of [
    [{...base,employee_id:"a",month_start:"2027-01-01"}],
    [{...base,employee_id:"a",company_id:"other"}],
    [{...base,employee_id:"a"},{...base,employee_id:"a"}]
  ]) {
    settings.rows=rows;
    await assert.rejects(loadCompanySalesPerformance(options),/Invalid company sales performance/);
  }
  settings.rows=[];
  settings.error=new Error("aggregate unavailable");
  await assert.rejects(loadCompanySalesPerformance(options),/aggregate unavailable/);
});

test("pending company sales response is dropped when company context changes",async()=>{
  const {state,options}=fixture();
  const pending=loadCompanySalesPerformance(options);
  state.company.active={id:"other"};
  assert.equal(await pending,null);
});

test("company Sales & Targets entry and refresh cannot fall through to the legacy ledger and targets",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const ui=html.slice(html.indexOf("function companySalesPerformanceEnabled()"),html.indexOf("// لا يتم تطبيق الشهر أثناء التنقل"));
  assert.match(ui,/event\.detail\?\.enabled!==true[^]*?resetCompanySalesView\(true\);/);
  assert.match(ui,/if \(companySalesPerformanceEnabled\(\)\) \{[^]*?window.showSection\("salesManagementSection"\);\s+return;[^]*?loadSalesList\(\)/);
  assert.match(html,/if \(tenantShellEnabled\(\) && id === "salesManagementSection" && !getCompanySalesRoute\(\)\) return;/);
  assert.match(ui,/id===request/);
  assert.match(ui,/if \(!current\(\) \|\| !data\?\.isCurrent\(\)\) return;/);
  assert.doesNotMatch(ui,/db\.from|sales_transactions|\.upsert\(/);
  assert.match(html,/async function loadSalesList\(\) \{\s*if \(companySalesPerformanceEnabled\(\)\) return;/);
  assert.match(html,/async function loadMonthlySalesPerformance\(\) \{\s*if \(companySalesPerformanceEnabled\(\)\) return refreshCompanySalesPerformance\?\.\(\);/);
  for (const btn of ["companyTargetSaveButton","targetSaveButton"]) {
    assert.match(html,new RegExp(btn+"\\.onclick = async \\(\\) => \\{\\s*if \\(companySalesPerformanceEnabled\\(\\)\\) return;"));
  }
});
