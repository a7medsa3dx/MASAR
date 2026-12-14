import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyTeamOverview} from "../platform/company-team-overview-client.mjs";
const id=i=>"01111111-1111-4111-8111-"+String(i).padStart(12,"0");
const company=id(1),user=id(2),row={company_id:company,id:id(3),name:"Support",description:null,member_count:"2",has_leader:true};
function fixture(){
  const state={userId:user,company:{active:{id:company}},gate:{companyId:company,role:"admin",allowed:true,decision:"open_dashboard"}};
  const log=[],result={data:[row]};
  const args={contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{from(table){
    log.push(table);const q={};
    for(const f of ["select","eq","order"]) q[f]=(...a)=>(log.push([f,...a]),q);
    q.range=async (...a)=>(log.push(["range",...a]),result);return q;
  }}};
  return {args,log,result,state};
}
test("company teams list only active assignment summary via a bounded scoped view",async()=>{
  const {args,log,result}=fixture();
  result.data=Array.from({length:31},(_,i)=>({...row,id:id(i+3)}));
  const out=await loadCompanyTeamOverview({...args,page:1});
  assert.equal(out.rows.length,30);
  assert.equal(out.hasNext,true);
  assert.deepEqual(log,["company_team_overview",["select","company_id,id,name,description,member_count,has_leader"],
    ["eq","company_id",company],["order","name",{ascending:true}],["order","id",{ascending:true}],["range",30,60]]);
});
test("company teams discard stale or malformed results and reject other roles",async()=>{
  const {args,state,log,result}=fixture();
  state.gate.role="team_leader";
  await assert.rejects(loadCompanyTeamOverview(args),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  for(const data of [[row,row],[{...row,company_id:id(4)}],[{...row,member_count:"-1"}],[{...row,has_leader:"true"}]]){
    result.data=data;await assert.rejects(loadCompanyTeamOverview(args),/Invalid company team response/);
  }
  result.data=[row];const pending=loadCompanyTeamOverview(args);state.gate.allowed=false;
  assert.equal(await pending,null);
});
test("company teams reuse a dedicated manager route with no direct mutations or fallback",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const panel=readFileSync(new URL("../platform/company-teams-view.mjs",import.meta.url),"utf8");
  assert.match(html,/TEAMHUB_COMPANY_TEAMS_NAV_ENABLED === true && canOpenTenantManagerReportRoute/);
  assert.match(panel,/loadCompanyTeamOverview/);
  assert.match(panel,/!result\?\.isCurrent\(\)/);
  assert.match(panel,/esc\(team\.name\)/);
  assert.doesNotMatch(panel,/team-manage|db\.from|employee_code|stCustom\(/);
  assert.match(html,/\['custom','teams'\]\.includes\(Owner\.sTab\)/);
});
