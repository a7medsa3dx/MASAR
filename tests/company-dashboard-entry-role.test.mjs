import assert from "node:assert/strict";
import test from "node:test";
import {resolveTenantDashboardRoute} from "../platform/company-dashboard-entry.mjs";

function snapshot(role){
  return {userId:"fixture-user",authStatus:"authenticated",gate:{allowed:true,decision:"open_dashboard",companyId:"A",role},company:{active:{
    actor:{user_id:"fixture-user",company_id:"A",role,employee_code:"A-001"},company:{id:"A"},
  }}};
}
test("only trusted supported tenant roles route, independently of a global legacy role",()=>{
  assert.deepEqual(resolveTenantDashboardRoute({...snapshot("member"),profile:{role:"owner"}},"fixture-user"),
    {shell:"employee",role:"member",companyId:"A",employeeCode:"A-001",jobTitle:""});
  for(const role of ["owner","admin"])assert.equal(resolveTenantDashboardRoute(snapshot(role),"fixture-user")?.shell,"manager");
  for(const role of ["manager","team_leader","platform_admin","untrusted"])assert.equal(resolveTenantDashboardRoute(snapshot(role),"fixture-user"),null);
});
test("rejects an injected role, actor or company mismatch",()=>{
  const s=snapshot("member");
  assert.equal(resolveTenantDashboardRoute({...s,gate:{...s.gate,role:"owner"}},"fixture-user"),null);
  assert.equal(resolveTenantDashboardRoute({...s,gate:{...s.gate,companyId:"B"}},"fixture-user"),null);
  assert.equal(resolveTenantDashboardRoute({...s,authStatus:"unauthenticated"},"fixture-user"),null);
  assert.equal(resolveTenantDashboardRoute(s,"someone-else"),null);
});


test("optional team leader shell never routes a different role into the leader view",()=>{
  const lead=snapshot("team_leader"),options={teamLeaderEnabled:true};
  assert.equal(resolveTenantDashboardRoute(lead,"fixture-user"),null);
  assert.equal(resolveTenantDashboardRoute(lead,"fixture-user",options)?.shell,"team_leader");
  assert.equal(resolveTenantDashboardRoute(snapshot("manager"),"fixture-user",options),null);
  assert.equal(resolveTenantDashboardRoute(snapshot("owner"),"fixture-user",options)?.shell,"manager");
  assert.equal(resolveTenantDashboardRoute(lead,"different-user",options),null);
});

test("uses only the job title of the verified active membership",()=>{
  const state=snapshot("member");
  state.profile={job_title:"Personal headline",employee_code:"global"};
  state.company.active.available_companies=[{id:"B",job_title:"Other company"}];
  state.company.active.company.job_title="  North sales  ";
  assert.equal(resolveTenantDashboardRoute(state,"fixture-user").jobTitle,"North sales");
  for(const job_title of [null,undefined,3,"   "]){
    state.company.active.company.job_title=job_title;
    assert.equal(resolveTenantDashboardRoute(state,"fixture-user").jobTitle,"");
  }
  state.company.active.company={id:"B",job_title:"Other company"};
  assert.equal(resolveTenantDashboardRoute(state,"fixture-user"),null);
});
