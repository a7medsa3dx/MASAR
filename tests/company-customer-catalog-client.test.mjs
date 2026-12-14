import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyCustomerCatalog} from "../platform/company-customer-catalog-client.mjs";
const companyId="11111111-1111-4111-8111-111111111111",userId="22222222-2222-4222-8222-222222222222";
const sample={company_id:companyId,application_type_id:1,app_name:"Offer",customers_count:"1",application_rows_count:2,registered_amount:"101.25"};
function fixture(){
  const state={userId,company:{active:{id:companyId}},gate:{companyId,role:"admin",allowed:true,decision:"open_dashboard"}};
  const settings={data:[sample]},log=[];
  const options={contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{from(table){
    log.push(table);
    const q={};
    for(const f of ["select","eq","is","order"])q[f]=(...args)=>(log.push([f,...args]),q);
    q.range=async(...args)=>(log.push(["range",...args]),settings);
    q.limit=async(...args)=>(log.push(["limit",...args]),settings);
    return q;
  }}};
  return {state,settings,options,log};
}
test("overview selects aggregate columns only with scoped and bounded deterministic paging",async()=>{
  const {settings,options,log}=fixture();
  settings.data=Array.from({length:41},(_,i)=>({...sample,application_type_id:i+1}));
  const r=await loadCompanyCustomerCatalog({...options,page:2});
  assert.deepEqual(log,["company_customer_catalog_metrics",["select","company_id,application_type_id,app_name,customers_count,application_rows_count,registered_amount"],
    ["eq","company_id",companyId],["order","app_name"],["order","application_type_id"],["range",80,120]]);
  assert.equal(r.hasNext,true);
  assert.equal(r.items.length,40);
});
test("no request with invalid page or unauthorized role, and pending results stop on context changes",async()=>{
  const {state,options,log}=fixture();
  await assert.rejects(loadCompanyCustomerCatalog({...options,page:500}),/Invalid customer overview page/);
  state.gate.role="member";
  await assert.rejects(loadCompanyCustomerCatalog(options),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  const pending=loadCompanyCustomerCatalog(options);
  state.company.active={id:"changed"};
  assert.equal(await pending,null);
});
test("invalid tenant, duplicate catalog rows and bad counts are not presented",async()=>{
  const {settings,options}=fixture();
  for(const patch of [{company_id:userId},{customers_count:3},{registered_amount:"  "},{application_type_id:null}]){
    settings.data=[{...sample,...patch}];
    await assert.rejects(loadCompanyCustomerCatalog(options),/Invalid company customer overview response/);
  }
  settings.data=[sample,sample];
  await assert.rejects(loadCompanyCustomerCatalog(options),/Invalid company customer overview response/);
});
test("manager customer entry and child legacy tabs cannot use global tables in company mode",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const ui=html.slice(html.indexOf("let companyCustomerView"),html.indexOf("Owner.renderCustomers = async"));
  assert.match(ui,/section\.replaceChildren\(\)/);
  assert.match(ui,/Owner\.master=\[\]; Owner\.inbox=\[\]; Owner\.follow=\[\];/);
  assert.doesNotMatch(ui,/\.from\(|\.insert\(|masterModal|cuBody"/);
  assert.match(html,/if \(companyCustomerMode\(\)\) \{[^]*?!canOpenTenantManagerCustomerView\("customers"\)[^]*?return renderCompanyCustomerOverview\(sec,version\);[^]*?await Promise\.all\(\[loadTypes\(\), loadEmployees\(\)\]\)/);
  for(const fn of ["inboxTab","masterTab","followTab"])assert.ok(html.includes(`async function ${fn}() {\n  const legacyBody=legacyCustomerBody();\n  if (!legacyBody) return;`));
  assert.match(html,/table:'customer_sale_executions'\},\(\)=>\{if\(owner\(\)&&Owner\.cTab==='master'&&window\.teamHubCompanyContextBootstrapEnabled!==true&&window\.teamHubCompanyContextProvider\?\.enabled!==true\)masterTab\(\)/);
});
test("view scope joins canonical catalog records to a same-company parent, without identifiers from that parent",()=>{
  const sql=readFileSync(new URL("../supabase/drafts/20261211_company_customer_catalog_metrics.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/security_invoker = true/);
  assert.match(sql,/c\.company_id = a\.company_id and c\.id = a\.master_customer_id/);
  assert.match(sql,/private\.has_company_role\(a\.company_id,array\['owner','admin'\]::text\[\]\)/);
  assert.doesNotMatch(sql,/phone|username|notes|employee_customers|customer_sale_executions/);
});

test("completed sales table reads only chosen company/month, never registered amounts, and validates returned rows",async()=>{
  const {settings,options,log,state}=fixture();
  const {loadCompanyCustomerExecutions}=await import("../platform/company-customer-catalog-client.mjs");
  const row={company_id:companyId,month_start:"2026-12-01",app_name:null,execution_count:1,executed_amount:850};
  settings.data=[row];
  const params={...options,month:"2026-12"};
  const data=await loadCompanyCustomerExecutions(params);
  assert.deepEqual(data.items,[row]);
  assert.deepEqual(log,["company_customer_execution_metrics",["select","company_id,month_start,app_name,execution_count,executed_amount"],
    ["eq","company_id",companyId],["eq","month_start","2026-12-01"],["order","app_name",{nullsFirst:false}],["range",0,40]]);
  for(const patch of [{company_id:userId},{month_start:"2027-01-01"},{execution_count:0},{executed_amount:-1}]) {
    settings.data=[{...row,...patch}];
    await assert.rejects(loadCompanyCustomerExecutions(params),/Invalid company customer execution response/);
  }
  await assert.rejects(loadCompanyCustomerExecutions({...params,month:"2028-01"}),/Invalid executions filter/);
  const pending=loadCompanyCustomerExecutions(params);
  state.company.active={id:"changed"};
  assert.equal(await pending,null);
});
test("execution draft verifies all linked rows and exposes approved catalog labels only",()=>{
  const sql=readFileSync(new URL("../supabase/drafts/20261211_company_customer_execution_metrics.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/with \(security_invoker = true\)/);
  for(const [alias,key] of [["c","master_customer_id"],["r","sale_request_id"],["t","sales_transaction_id"]]) {
    assert.ok(sql.includes(`${alias}.company_id = e.company_id and ${alias}.id = e.${key}`));
  }
  assert.match(sql,/r\.status = 'recorded' and r\.employee_id = e\.employee_id/);
  assert.match(sql,/left join supported_apps a on a\.app_key = lower\(btrim\(e\.application\)\)/);
  assert.match(sql,/sum\(e\.amount\) as executed_amount/);
  assert.doesNotMatch(sql,/customer_phone|username|notes|registered_amount/);
});

test("completed sales app choices use scoped canonical execution labels only",async()=>{
  const {settings,options,log,state}=fixture();
  const {loadCompanyCustomerExecutionApps}=await import("../platform/company-customer-catalog-client.mjs");
  const row={company_id:companyId,month_start:"2026-12-01",app_name:"Klivvr"};
  const input={...options,month:"2026-12"};
  settings.data=[row,{...row,app_name:null}];
  assert.deepEqual((await loadCompanyCustomerExecutionApps(input)).apps,["Klivvr",null]);
  assert.deepEqual(log,["company_customer_execution_metrics",["select","company_id,month_start,app_name"],
    ["eq","company_id",companyId],["eq","month_start","2026-12-01"],["order","app_name",{nullsFirst:false}],["limit",201]]);
  for(const patch of [{company_id:userId},{month_start:"2026-11-01"},{app_name:"  "},{}]){
    settings.data=[row,{...row,...patch}];
    await assert.rejects(loadCompanyCustomerExecutionApps(input),/Invalid execution apps response/);
  }
  settings.data=Array.from({length:201},(_,i)=>({...row,app_name:"App "+i}));
  assert.deepEqual((await loadCompanyCustomerExecutionApps(input)).apps,[]);
  const pending=loadCompanyCustomerExecutionApps(input);
  state.company.active={id:"different"};
  assert.equal(await pending,null);
});

test("completed sales app filter is exact, supports null, and rejects mismatched results",async()=>{
  const {settings,options,log}=fixture();
  const {loadCompanyCustomerExecutions}=await import("../platform/company-customer-catalog-client.mjs");
  const row={company_id:companyId,month_start:"2026-12-01",app_name:"Aman",execution_count:1,executed_amount:850};
  settings.data=[row];
  const input={...options,month:"2026-12"};
  assert.deepEqual((await loadCompanyCustomerExecutions({...input,app:"Aman"})).items,[row]);
  assert.ok(log.some(x=>Array.isArray(x)&&x[0]==="eq"&&x[1]==="app_name"&&x[2]==="Aman"));
  await assert.rejects(loadCompanyCustomerExecutions({...input,app:"Klivvr"}),/Invalid company customer execution response/);
  settings.data=[{...row,app_name:null}];
  assert.equal((await loadCompanyCustomerExecutions({...input,app:null})).items[0].app_name,null);
  assert.ok(log.some(x=>Array.isArray(x)&&x[0]==="is"&&x[1]==="app_name"&&x[2]===null));
  const count=log.length;
  await assert.rejects(loadCompanyCustomerExecutions({...input,app:""}),/Invalid executions filter/);
  assert.equal(log.length,count);
});
