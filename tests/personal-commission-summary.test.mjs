import assert from "node:assert/strict";
import {test} from "node:test";
import {projectCommissionSummary} from "../platform/personal-company-commission-summary.mjs";

const company="fixture-company",month="2027-01-01";
const base={company_id:company,month,sales_enabled:true,targets_enabled:false,commissions_enabled:true};
const project=data=>projectCommissionSummary({...base,...data},company,month);

test("commission preview only projects the selected company and month",()=>{
  const input={policy:"flat",effective_month:"2026-12-01",rate:1.25};
  assert.deepEqual(project(input),{flags:[true,false,true],policy:"flat",effectiveMonth:"2026-12",rate:1.25});
  for(const drift of [{company_id:"other"},{month:"2027-02-01"},{effective_month:"2027-03-01"},
    {commissions_enabled:false},{rate:"1.25"},{rate:101}]){
    assert.equal(project({...input,...drift}),null);
  }
});
test("commission preview never renders hidden rates in legacy or sales-only settings",()=>{
  const tiers=[{minimum_percent:70,rate:1}];
  assert.deepEqual(project({policy:"legacy_managed",rate:1,tiers}),{flags:[true,false,true],policy:"legacy_managed"});
  assert.deepEqual(project({policy:"disabled",commissions_enabled:false,rate:1,tiers}),{flags:[true,false,false],policy:"disabled"});
  assert.deepEqual(project({policy:"tiered",effective_month:month,tiers}),{flags:[true,false,true],policy:"tiered",effectiveMonth:"2027-01",tiers});
  assert.equal(project({policy:"tiered",effective_month:month,tiers:[...tiers,{minimum_percent:60,rate:2}]}),null);
});
