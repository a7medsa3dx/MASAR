import assert from "node:assert/strict";
import test from "node:test";
import {loadCompanyHomeReports} from "../platform/company-home-reports-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111", userId="22222222-2222-4222-8222-222222222222";
const campaignId="campaign", workDate="2026-12-11";
const employees=["sent","pending","hidden","not-required","exempt","null-default"].map(id=>({id}));
const campaign={company_id:companyId,campaign_id:campaignId,title:"Current",starts_on:workDate,ends_on:null};
const setting=(employee_id,setting_key,setting_value)=>({employee_id,setting_key,setting_value});
function setup(role="owner") {
  const snapshot={userId,company:{active:{id:companyId}},gate:{companyId,role,allowed:true,decision:"open_dashboard"}};
  const calls=[];
  const rows={
    campaign_summary:campaign,
    employee_task_settings:[
      setting("hidden","reports_visible_to_manager",false),
      setting("hidden","reports_visible_to_manager",true),
      setting("not-required","daily_reports_required",false),
      setting("null-default","daily_reports_required",null)
    ],
    daily_report_exemptions:[{employee_id:"exempt"}],
    daily_reports:["sent","sent","hidden","exempt","other","null-default"].map(employee_id=>({employee_id}))
  };
  const options={workDate,employees,contextProvider:{enabled:true,getSnapshot:()=>snapshot},supabase:{
    from(table){
      const call={table,args:[]};
      calls.push(call);
      const q={};
      for(const method of ["select","eq","is","lte","in","order"]) q[method]=(...args)=>(call.args.push([method,...args]),q);
      q.maybeSingle=async()=>({data:rows[table]});
      q.range=async(start,end)=>({data:rows[table].slice(start,end+1)});
      return q;
    }
  }};
  return {snapshot,calls,rows,options};
}
test("company home reports pins campaign, day and company and excludes ineligible roster members",async()=>{
  const {calls,options}=setup();
  const result=await loadCompanyHomeReports(options);
  assert.equal(result.campaign,campaign);
  assert.deepEqual(result.sent.map(x=>x.id),["sent","null-default"]);
  assert.deepEqual(result.pending.map(x=>x.id),["pending"]);
  for(const c of calls) assert.ok(c.args.some(a=>a[0]==="eq"&&a[1]==="company_id"&&a[2]===companyId));
  assert.deepEqual(calls[3].args.filter(a=>a[0]==="eq"),[
    ["eq","company_id",companyId],["eq","campaign_id",campaignId],["eq","report_date",workDate]
  ]);
  assert.ok(calls[1].args.some(a=>a[0]==="lte"&&a[1]==="effective_from"&&a[2]===workDate));
});
test("no campaign, expired campaign, and lost company context never fetch staff reports",async()=>{
  for(const c of [null,{...campaign,ends_on:"2026-12-10"}]){
    const {calls,rows,options}=setup();
    rows.campaign_summary=c;
    assert.equal((await loadCompanyHomeReports(options)).campaign,null);
    assert.equal(calls.length,1);
  }
  const {snapshot,calls,options}=setup();
  const load=loadCompanyHomeReports(options);
  snapshot.company.active={id:"different"};
  assert.equal(await load,null);
  assert.equal(calls.length,1);
});
test("non-admin cannot start company cards reads",async()=>{
  const {calls,options}=setup("manager");
  await assert.rejects(loadCompanyHomeReports(options),/owner or admin/);
  assert.equal(calls.length,0);
});
