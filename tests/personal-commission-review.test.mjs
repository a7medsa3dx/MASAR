import assert from "node:assert/strict";
import {test} from "node:test";
import {parseCommissionDraft} from "../platform/personal-company-commission-review.mjs";

test("generic policy draft requires explicit mode and bounded flat percentage",()=>{
  assert.equal(parseCommissionDraft("","5",""),null);
  assert.equal(parseCommissionDraft("legacy","5",""),null);
  assert.deepEqual(parseCommissionDraft("none","5",""),{p_mode:"none",p_rate:null,p_tiers:null});
  assert.deepEqual(parseCommissionDraft("flat","0",""),{p_mode:"flat",p_rate:0,p_tiers:null});
  for(const value of ["","1e2","-1","100.0001","1.00001"])assert.equal(parseCommissionDraft("flat",value,""),null);
});
test("generic policy draft accepts only complete ordered tiers",()=>{
  assert.deepEqual(parseCommissionDraft("tiered","","70:1\n90:1.25"),{p_mode:"tiered",p_rate:null,p_tiers:[
    {minimum_percent:70,rate:1},{minimum_percent:90,rate:1.25},
  ]});
  for(const value of ["","70:1\n70:2","70:1\n60:2","70:","70:2:3","70.001:1","10001:0"]){
    assert.equal(parseCommissionDraft("tiered","",value),null);
  }
});
