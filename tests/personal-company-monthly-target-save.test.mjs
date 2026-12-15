import test from "node:test";
import assert from "node:assert/strict";
import {parseProposedTarget,projectTargetSaveReceipt} from "../platform/personal-company-monthly-target-save.mjs";

test("new target normalizes only plain positive decimal amounts without conversion through Number",()=>{
  for(const [value,cents] of [["1","1.00"],["42.7","42.70"],["0.01","0.01"],["999999999999.99","999999999999.99"]])
    assert.equal(parseProposedTarget(value),cents);
  for(const bad of [null,12,""," 1.25","1.25\n","0.00","1.123","1e4","-5","1000000000000.00","1,25","00.10"])
    assert.equal(parseProposedTarget(bad),null);
});

test("confirmed target receipt must match exact scope, amount and change flag",()=>{
  const scope={company_id:"fixture",month:"2027-01-01",employee_id:null};
  const valid={...scope,amount:"2.01",changed:true};
  assert.deepEqual(projectTargetSaveReceipt(valid,scope,null,"2.01"),{amount:"2.01",changed:true});
  for(const mismatch of [{company_id:"another"},{month:"2027-02-01"},{employee_id:"another"},{amount:2.01},{changed:false}]){
    assert.equal(projectTargetSaveReceipt({...valid,...mismatch},scope,null,"2.01"),null);
  }
});
