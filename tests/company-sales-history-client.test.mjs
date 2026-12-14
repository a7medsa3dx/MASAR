import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanySalesHistory} from "../platform/company-sales-history-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111",employeeId="22222222-2222-4222-8222-222222222222";
const row={id:"1",company_id:companyId,employee_id:employeeId,sale_date:"2026-12-31",sale_type:"plus",amount:"149.50"};
function fixture() {
  const state={userId:employeeId,company:{active:{id:companyId}},gate:{companyId,role:"owner",allowed:true,decision:"open_dashboard"}};
  const settings={rows:[row],error:null};
  const log=[];
  const options={companyId,employeeId,month:"2026-12",contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{
    from(view) {
      log.push(view);
      const q={};
      for (const fn of ["select","eq","gte","lt","order"]) q[fn]=(...args)=>(log.push([fn,...args]),q);
      q.range=async (...args)=>(log.push(["range",...args]),{data:settings.rows,error:settings.error});
      return q;
    }
  }};
  return {options,settings,state,log};
}
test("ledger reads a bounded page, through the narrow view only, with explicit company, employee, dates and stable order",async()=>{
  const {options,settings,log}=fixture();
  settings.rows=Array.from({length:51},(_,i)=>({...row,id:String(100-i)}));
  const result=await loadCompanySalesHistory({...options,page:1});
  assert.deepEqual(log,["company_sales_history",["select","id,company_id,employee_id,sale_date,sale_type,amount"],
    ["eq","company_id",companyId],["eq","employee_id",employeeId],["gte","sale_date","2026-12-01"],
    ["lt","sale_date","2027-01-01"],["order","sale_date",{ascending:false}],["order","id",{ascending:false}],["range",50,100]]);
  assert.equal(result.rows.length,50);
  assert.equal(result.hasNext,true);
  assert.equal(result.page,1);
});
test("unmatched company, foreign month, invalid filters or non-admin access are refused",async()=>{
  const {options,state,log}=fixture();
  assert.equal(await loadCompanySalesHistory({...options,companyId:"other"}),null);
  for(const extra of [{employeeId:"bad"},{month:"2028-01"},{page:2000},{page:-1}]) {
    await assert.rejects(loadCompanySalesHistory({...options,...extra}),/Invalid sales history filters/);
  }
  state.gate.role="member";
  await assert.rejects(loadCompanySalesHistory(options),/owner or admin/);
  assert.deepEqual(log,[]);
});
test("ledger rejects invalid company, employee, date, duplicated row or unknown type in the results",async()=>{
  const {options,settings}=fixture();
  for (const invalid of [{company_id:"other"},{employee_id:"other"},{sale_date:"2027-01-01"},
    {sale_type:"unknown"},{amount:"bad"}]) {
    settings.rows=[{...row,...invalid}];
    await assert.rejects(loadCompanySalesHistory(options),/Invalid company sales history response/);
  }
  settings.rows=[row,row];
  await assert.rejects(loadCompanySalesHistory(options),/Invalid company sales history response/);
});
test("the ledger drops pending pages on context change and shows an empty page without fetching older months",async()=>{
  const {options,settings,state}=fixture();
  settings.rows=[];
  const result=await loadCompanySalesHistory(options);
  assert.deepEqual(result.rows,[]);
  assert.equal(result.hasNext,false);
  const pending=loadCompanySalesHistory(options);
  state.company.active={id:"switched"};
  assert.equal(await pending,null);
});
test("manager history reuses applied month, resets rows on each refresh, and offers no edit action",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const ui=html.slice(html.indexOf("async function mountCompanySalesPerformance"),html.indexOf("// لا يتم تطبيق الشهر أثناء التنقل"));
  assert.match(ui,/companySalesLedgerResult"\)\.replaceChildren\(\)/);
  assert.match(ui,/requestId===ledgerRequest && staff\.value===employeeId/);
  assert.match(ui,/loadCompanySalesHistory\(\{supabase:db,contextProvider:provider,companyId,employeeId,month:selectedMonth,page\}\)/);
  assert.match(ui,/if \(!employees\.some\(p=>p\.employee_id===employeeId\)\) return/);
  assert.doesNotMatch(ui,/customer_phone|\.upsert\(|\.delete\(|\.insert\(/);
});
