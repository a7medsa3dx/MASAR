import assert from "node:assert/strict";
import test from "node:test";
import {checkCompanyEmployeeReportCounts} from "../platform/company-employee-report-payload.mjs";
const good={total_messages:10,interested:3,no_reply:4,not_interested:2,with_them:1};
test("accepts only the classified counts, not caller-supplied identity or campaign",()=>{
  assert.deepEqual(checkCompanyEmployeeReportCounts({...good,employee_id:"not accepted",company_id:"not accepted",campaign_id:"not accepted"}),good);
});
test("rejects invalid totals and invalid database integer counts",()=>{
  for (const value of [-1,0.5,NaN,Infinity,"3",2147483648]) {
    assert.throws(()=>checkCompanyEmployeeReportCounts({...good,interested:value}));
  }
  assert.throws(()=>checkCompanyEmployeeReportCounts({...good,total_messages:11}),/add up/);
  assert.throws(()=>checkCompanyEmployeeReportCounts({total_messages:0,interested:0,no_reply:0,not_interested:0,with_them:0}),/positive total/);
});
