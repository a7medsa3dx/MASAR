import test from "node:test";
import assert from "node:assert/strict";
import {readOwnPublishedEmploymentSummary} from "../supabase/functions/company-employment-terms/own-summary.mjs";

const actor={userId:"fixture employee",companyId:"fixture workspace",role:"member",accountStatus:"active",membershipStatus:"active"};
const setup=()=>{
  const calls=[],state={authorized:true,row:{employee_id:actor.userId,company_id:actor.companyId,status:"published",
    job_title:"Synthetic work",effective_from:"2026-12-01",work_start:"09:00:00",work_end:"18:00:00",break_minutes:30,monthly_salary:1234}};
  const args={actor,requestedCompanyId:actor.companyId,employeeId:actor.userId,
    stillAuthorized:async()=>state.authorized,admin:{from(table){
    calls.push(table);const q={};
    for(const f of ["select","eq","order","limit"])q[f]=(...params)=>(calls.push([f,...params]),q);
    q.maybeSingle=async()=>({data:state.row});return q;
  }}};
  return {calls,state,args};
};
test("read-only own employment summary fetches the exact published row without salary or signatures",async()=>{
  const {calls,args}=setup();
  const r=await readOwnPublishedEmploymentSummary(args);
  assert.equal(r.status,200);
  assert.deepEqual(r.body.summary,{status:"published",job_title:"Synthetic work",effective_from:"2026-12-01",
    work_start:"09:00:00",work_end:"18:00:00",break_minutes:30});
  assert.deepEqual(calls.filter(item=>Array.isArray(item)&&item[0]==="eq"),[
    ["eq","company_id",actor.companyId],["eq","employee_id",actor.userId],["eq","status","published"]
  ]);
  assert.equal(calls[0],"employee_employment_terms");
  assert.doesNotMatch(calls[1][1],/salary|note|signature|\*/);
});
test("mismatched input or suspended actor fails before any agreement lookup",async()=>{
  const {calls,args}=setup();
  for(const override of [{employeeId:"another employee"},{requestedCompanyId:"elsewhere"},{requestedCompanyId:undefined},
    {actor:{...actor,role:"owner"}},{actor:{...actor,membershipStatus:"suspended"}}]){
    assert.equal((await readOwnPublishedEmploymentSummary({...args,...override})).status,403);
  }
  assert.deepEqual(calls,[]);
});
test("revocation or stale read never returns a draft, another workspace, or prior summary",async()=>{
  const {state,args}=setup();
  const row=state.row;
  for(const patch of [{company_id:"other"},{employee_id:"other"},{status:"draft"}]){
    state.row={...row,...patch};
    assert.deepEqual(await readOwnPublishedEmploymentSummary(args),{status:500,body:{code:"EMPLOYMENT_SUMMARY_UNAVAILABLE"}});
  }
  state.row=row;state.authorized=false;
  assert.deepEqual(await readOwnPublishedEmploymentSummary(args),{status:403,body:{code:"EMPLOYMENT_SUMMARY_ACCESS_DENIED"}});
  state.authorized=true;state.row=null;
  assert.equal((await readOwnPublishedEmploymentSummary(args)).body.summary,null);
});
