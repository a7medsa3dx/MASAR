import test from "node:test";
import assert from "node:assert/strict";
import {captureEmploymentTermsPresentation,paintEmploymentTermsFinance,employmentTermsRatePayload} from "../platform/company-employment-terms-presentation.mjs";

const state={authStatus:"authenticated",userId:"user",gate:{allowed:true,decision:"open_dashboard",companyId:"a",role:"owner"},
  company:{active:{actor:{user_id:"user",company_id:"a",role:"owner"},company:{id:"a",slug:"el-lithy-group"}}}};
const make=()=>({enabled:true,getSnapshot:()=>structuredClone(state)});
test("legacy rates shown only for verified legacy or explicit standalone; other company inputs and payload are blank",()=>{
  const baseline=make().getSnapshot();
  const p={enabled:true,getSnapshot:()=>baseline};
  const nodes=new Map(),find=id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);};
  const legacy=captureEmploymentTermsPresentation({provider:p});
  paintEmploymentTermsFinance(find,legacy,{tier1_total_sales_rate:0,break_minutes:0});
  assert.equal(find("employmentLegacyFinanceFields").hidden,false);
  assert.equal(find("termsTier1Min").value,70);
  assert.equal(find("termsTier1Rate").value,0);
  assert.equal(find("termsBreakMinutes").value,0);
  baseline.company.active={...baseline.company.active,company:{...baseline.company.active.company,slug:"neutral"}};
  assert.equal(legacy.isCurrent(),false);
  assert.throws(()=>employmentTermsRatePayload(legacy,()=>0),/changed/);
  const neutral=captureEmploymentTermsPresentation({provider:p});
  paintEmploymentTermsFinance(find,neutral,{tier1_total_sales_rate:12});
  assert.equal(find("employmentLegacyFinanceFields").disabled,true);
  assert.equal(find("termsTier1Rate").value,"");
  assert.equal(find("termsBreakMinutes").value,"");
  assert.deepEqual(employmentTermsRatePayload(neutral,()=>{throw Error("must not read legacy fields");}),{});
  assert.equal(captureEmploymentTermsPresentation({allowStandaloneLegacy:true}).legacyFinance,true);
});

test("missing, mismatched, or denied tenant context never becomes legacy presentation",()=>{
  assert.throws(()=>captureEmploymentTermsPresentation(),/not verified/);
  for(const change of [
    s=>s.company.active.company.slug=null,
    s=>s.company.active.actor.company_id="b",
    s=>s.company.active.actor.user_id="other",
    s=>s.gate.allowed=false,
  ]){
    const next=make().getSnapshot();change(next);
    assert.throws(()=>captureEmploymentTermsPresentation({provider:{enabled:true,getSnapshot:()=>next},allowStandaloneLegacy:true}),/not verified/);
  }
});
