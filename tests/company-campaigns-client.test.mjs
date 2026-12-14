import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyCampaigns} from "../platform/company-campaigns-client.mjs";
const company="11111111-1111-4111-8111-111111111111",user="22222222-2222-4222-8222-222222222222";
const sample={company_id:company,campaign_id:"fixture",title:"Fixture",status:"open",starts_on:"2026-12-01",ends_on:null,archived_at:null};
function fixture(){
  const state={userId:user,company:{active:{id:company}},gate:{companyId:company,role:"admin",allowed:true,decision:"open_dashboard"}};
  const log=[], settings={data:[sample],error:null};
  const supabase={from(table){
    log.push(table);
    const q={};
    for(const f of ["select","eq","is","not","order"]) q[f]=(...args)=>(log.push([f,...args]),q);
    q.range=async(...args)=>(log.push(["range",...args]),settings);
    return q;
  }};
  return {state,settings,log,options:{supabase,contextProvider:{enabled:true,getSnapshot:()=>state}}};
}

test("campaigns reads only the company and typed status, no KPIs, with stable bounded pages",async()=>{
  const {options,settings,log}=fixture();
  settings.data=Array.from({length:41},(_,i)=>({...sample,campaign_id:String(i)}));
  const r=await loadCompanyCampaigns({...options,page:1});
  assert.equal(r.hasNext,true);assert.equal(r.campaigns.length,40);
  assert.deepEqual(log,["campaign_summary",["select","company_id,campaign_id,title,status,starts_on,ends_on,archived_at"],
    ["eq","company_id",company],["is","archived_at",null],["eq","status","open"],
    ["order","starts_on",{ascending:false}],["order","campaign_id",{ascending:false}],["range",40,80]]);
});
test("archive and closed filters are distinct and report an empty list without fallback",async()=>{
  const {options,settings,log}=fixture();
  settings.data=[{...sample,status:"closed",archived_at:"2026-12-05T11:00:00+00:00"}];
  assert.equal((await loadCompanyCampaigns({...options,category:"archived"})).campaigns.length,1);
  assert.deepEqual(log[3],["not","archived_at","is",null]);
  settings.data=[];
  log.length=0;
  const r=await loadCompanyCampaigns({...options,category:"closed"});
  assert.deepEqual(r.campaigns,[]);
  assert.equal(r.hasNext,false);
  assert.deepEqual(log.slice(3,5),[["is","archived_at",null],["eq","status","closed"]]);
});
test("campaigns requires an active owner/admin before fetching and ignores old requests after a company switch",async()=>{
  const {options,state,log}=fixture();
  await assert.rejects(loadCompanyCampaigns({...options,category:"all"}),/Invalid campaign filters/);
  await assert.rejects(loadCompanyCampaigns({...options,page:-1}),/Invalid campaign filters/);
  state.gate.role="member";
  await assert.rejects(loadCompanyCampaigns(options),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  const pending=loadCompanyCampaigns(options);
  state.company.active={id:"elsewhere"};
  assert.equal(await pending,null);
});
test("campaigns does not render rows outside selected company/status or duplicates",async()=>{
  const {options,settings}=fixture();
  for(const invalid of [{company_id:user},{status:"closed"},{archived_at:"2026-12-06"},{starts_on:null}]){
    settings.data=[{...sample,...invalid}];
    await assert.rejects(loadCompanyCampaigns(options),/Invalid company campaign response/);
  }
  settings.data=[sample,sample];
  await assert.rejects(loadCompanyCampaigns(options),/Invalid company campaign response/);
});
test("company manager navigation renders a distinct read-only view without global campaign stats or data writes",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const ui=html.slice(html.indexOf("let companyCampaignView"),html.indexOf("Owner.renderCampaigns = async"));
  assert.match(ui,/section\.replaceChildren\(\)/);
  assert.match(ui,/filter\.value===category/);
  assert.match(ui,/!current\(\) \|\| !data\?\.isCurrent\(\)/);
  assert.doesNotMatch(ui,/A\.campaign\s*=|campaignStatsWithoutExcludedEmployee|\.insert\(|\.update\(|\.delete\(/);
  assert.match(html,/if \(companyCampaignMode\(\)\) \{[^]*?!canOpenTenantManagerCustomerView\("campaigns"\)[^]*?return renderCompanyCampaigns\(sec, version\);[^]*?db\.from\('campaign_summary'\)/);
});

test("campaign metrics requests only IDs on the visible page, preserves hidden and missing stats",async()=>{
  const {options,state}=fixture();
  const id="33333333-3333-4333-8333-333333333333",other="44444444-4444-4444-8444-444444444444";
  const metric={company_id:company,campaign_id:id,reports_count:"0",total_messages:0,interested:0,no_reply:0,not_interested:0,with_them:0};
  let rows=[metric];
  const log=[];
  options.supabase={from(table) {
    log.push(table);
    const q={select:s=>(log.push(s),q),eq:(...args)=>(log.push(args),q),
      in:async(...args)=>(log.push(args),{data:rows})};
    return q;
  }};
  const {loadCompanyCampaignReportMetrics}=await import("../platform/company-campaigns-client.mjs");
  const filters={...options,companyId:company,campaignIds:[id,other,id]};
  const r=await loadCompanyCampaignReportMetrics(filters);
  assert.deepEqual(log,["company_campaign_report_metrics",
    "company_id,campaign_id,reports_count,total_messages,interested,no_reply,not_interested,with_them",
    ["company_id",company],["campaign_id",[id,other]]]);
  assert.equal(r.byId.get(id),metric);
  assert.equal(r.byId.has(other),false);
  rows=[{...metric,total_messages:null}];
  await assert.rejects(loadCompanyCampaignReportMetrics(filters),/Invalid campaign metrics/);
  rows=[{...metric,company_id:user}];
  await assert.rejects(loadCompanyCampaignReportMetrics(filters),/Invalid campaign metrics/);
  rows=[{...metric,campaign_id:company}];
  await assert.rejects(loadCompanyCampaignReportMetrics(filters),/Invalid campaign metrics/);
  const pending=loadCompanyCampaignReportMetrics(filters);
  state.company.active={id:"changed"};
  assert.equal(await pending,null);
});
test("metrics view keeps exact company/campaign joins, current visibility and minimal aggregate projection",()=>{
  const sql=readFileSync(new URL("../supabase/drafts/20261211_company_campaign_report_metrics.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/with \(security_invoker = true\)/);
  assert.match(sql,/where r\.company_id = c\.company_id and r\.campaign_id = c\.id/);
  assert.match(sql,/r\.report_date >= c\.starts_on/);
  assert.match(sql,/m\.company_id = r\.company_id and m\.user_id = r\.employee_id/);
  assert.match(sql,/r\.company_id,r\.employee_id,'reports_visible_to_manager',\s*\(now\(\) at time zone 'Africa\/Cairo'\)::date/);
  assert.match(sql,/private\.has_company_role\(c\.company_id,array\['owner','admin'\]::text\[\]\)/);
  assert.doesNotMatch(sql,/customer_id|employee_customers|phone|\br\.notes\b/);
});
