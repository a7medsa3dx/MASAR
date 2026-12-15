const legacySlug="el-lithy-group";
export const legacyEmploymentRateFields=Object.freeze({
  termsTier1Min:["tier1_min_target_percent",70],
  termsTier1Rate:["tier1_total_sales_rate",0.5],
  termsTier2Min:["tier2_min_target_percent",100],
  termsTripleZeroRate:["tier2_triple_zero_rate",0.5],
  termsPlusRate:["tier2_plus_rate",1],
});

export function captureEmploymentTermsPresentation({provider,allowStandaloneLegacy=false}={}){
  if(provider?.enabled!==true){
    if(allowStandaloneLegacy!==true)throw Error("Company selection is not verified.");
    return Object.freeze({legacyFinance:true,isCurrent:()=>provider?.enabled!==true});
  }
  const before=provider.getSnapshot(),active=before.company?.active,gate=before.gate;
  if(before.authStatus!=="authenticated"||gate?.allowed!==true||gate.decision!=="open_dashboard"||
    !before.userId||!gate.companyId||active?.actor?.user_id!==before.userId||active.actor.role!==gate.role||
    active.actor.company_id!==gate.companyId||active.company?.id!==gate.companyId||
    typeof active.company.slug!=="string"||!active.company.slug.trim())throw Error("Company selection is not verified.");
  function isCurrent(){
    const current=provider.getSnapshot();
    return provider.enabled===true&&current.authStatus==="authenticated"&&current.userId===before.userId&&
      current.company?.active===active&&current.gate?.allowed===true&&current.gate.decision==="open_dashboard"&&
      current.gate.companyId===gate.companyId&&current.gate.role===gate.role;
  }
  return Object.freeze({companyId:gate.companyId,legacyFinance:active.company.slug===legacySlug,isCurrent});
}

export function paintEmploymentTermsFinance(find,presentation,terms=null){
  const legacy=presentation?.legacyFinance===true&&presentation.isCurrent();
  const group=find("employmentLegacyFinanceFields");
  group.hidden=group.disabled=!legacy;
  for(const [id,[key,initial]] of Object.entries(legacyEmploymentRateFields)){
    find(id).value=legacy?(terms?.[key]??initial):"";
  }
  find("termsBreakMinutes").value=terms?.break_minutes??(legacy?60:"");
}

export function employmentTermsRatePayload(presentation,read){
  if(!presentation?.isCurrent())throw Error("The selected company changed.");
  if(!presentation.legacyFinance)return {};
  return Object.fromEntries(Object.entries(legacyEmploymentRateFields).map(([id,[key,initial]])=>[key,read(id,initial)]));
}
