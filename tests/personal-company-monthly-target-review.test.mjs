import test from "node:test";
import assert from "node:assert/strict";
import {projectCompanyMonthlyTargetReview} from "../platform/personal-company-monthly-target-review.mjs";

const id="00000000-0000-4000-8000-000000000001",month="2027-01";
const valid={company_id:id,month:month+"-01",employee_id:null,state:"ready",amount:"999999999999.99"};
test("company monthly target projection keeps exact decimal text and discards unrelated fields",()=>{
  assert.deepEqual(projectCompanyMonthlyTargetReview({...valid,legacy:"never show"},id,month),
    {state:"ready",amount:"999999999999.99"});
  for(const state of ["unset","closed","unavailable"]){
    assert.deepEqual(projectCompanyMonthlyTargetReview({...valid,state,amount:null},id,month),{state,amount:null});
  }
});
test("wrong company, month, employee or ambiguous amounts are not displayed",()=>{
  for(const change of [{amount:1200},{amount:"1.00\n"},{amount:"0.00"},{amount:"1.001"},{amount:"001.00"},{state:"closed"},
    {employee_id:id},{company_id:id.replace(/1$/,"2")},{month:"2027-02-01"},{state:"unexpected"}]){
    assert.equal(projectCompanyMonthlyTargetReview({...valid,...change},id,month),null);
  }
});
