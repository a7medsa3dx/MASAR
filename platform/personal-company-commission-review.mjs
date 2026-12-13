const decimal=(value,places,max)=>{
  if(typeof value!=="string"||!new RegExp("^\\d{1,5}(?:\\.\\d{1,"+places+"})?$").test(value.trim()))return null;
  const number=Number(value);
  return number<=max?number:null;
};

export function parseCommissionDraft(mode,rateText,tiersText){
  if(mode==="none")return {p_mode:mode,p_rate:null,p_tiers:null};
  if(mode==="flat"){
    const rate=decimal(rateText,4,100);
    return rate===null?null:{p_mode:mode,p_rate:rate,p_tiers:null};
  }
  if(mode!=="tiered"||typeof tiersText!=="string"||tiersText.length>480)return null;
  const lines=tiersText.trim().split(/\r?\n/);
  if(lines.length>12)return null;
  const tiers=[];
  let previous=-1;
  for(const line of lines){
    const pair=line.split(":");
    if(pair.length!==2)return null;
    const minimum=decimal(pair[0],2,10000),rate=decimal(pair[1],4,100);
    if(minimum===null||minimum<=previous||rate===null)return null;
    previous=minimum;tiers.push({minimum_percent:minimum,rate});
  }
  return {p_mode:mode,p_rate:null,p_tiers:tiers};
}

export function mountCommissionReview({root,supabase,company,date,baseline,locale,isCurrent,sessionToken,pinnedToken}){
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar;
  function node(tag,text){const e=doc.createElement(tag);if(text)e.textContent=text;return e;}
  function button(text){const b=node("button",text);b.type="button";return b;}
  function field(label,input){input.setAttribute("aria-label",label);const wrapper=node("label",label);wrapper.append(input);return wrapper;}
  const title=node("h4",t("سياسة عمولات جديدة","New commission policy"));
  const selector=node("select"),rate=node("input"),tiers=node("textarea"),review=button(t("راجع السياسة","Review policy"));
  const submit=button(t("أكّد وحفّظ السياسة","Confirm and save policy"));
  const output=node("p"),notice=node("p");
  notice.setAttribute("role","status");
  const modes={none:t("بدون عمولات","No commissions"),flat:t("نسبة ثابتة","Flat rate"),tiered:t("شرائح","Tiers")};
  selector.append(node("option",t("اختار نظام العمولات","Choose a commission policy")));
  selector.options[0].value="";
  for(const [value,label] of Object.entries(modes)){const option=node("option",label);option.value=value;selector.append(option);}
  rate.inputMode="decimal";rate.maxLength=10;tiers.maxLength=480;tiers.rows=3;
  const rateField=field(t("النسبة المئوية","Rate as a percentage"),rate);
  const tiersField=field(t("كل شريحة في سطر: نسبة التارجت:نسبة العمولة","One tier per line: achievement:commission"),tiers);
  const configured=node("p",t("الشهر الجديد: ","New effective month: ")+date.slice(0,7)+
    (baseline?t("، آخر نسخة سارية من: ",", previous version from: ")+baseline.slice(0,7):t("، مفيش نسخة سابقة",", no previous version")));
  root.replaceChildren(title,configured,field(t("نوع السياسة الجديدة","New policy type"),selector),rateField,tiersField,review,output,submit,notice);
  let snapshot=null,finished=false;
  function clear(){
    snapshot=null;output.textContent="";submit.hidden=true;
    rateField.hidden=selector.value!=="flat";tiersField.hidden=selector.value!=="tiered";
    notice.textContent="";
  }
  function terminal(message){
    finished=true;snapshot=null;selector.disabled=rate.disabled=tiers.disabled=review.disabled=submit.disabled=true;
    submit.hidden=true;notice.textContent=message;
  }
  selector.onchange=rate.oninput=tiers.oninput=clear;
  clear();
  review.onclick=()=>{
    if(finished||!isCurrent())return;
    clear();
    const change=parseCommissionDraft(selector.value,rate.value,tiers.value);
    if(!change){notice.textContent=t("راجع القيم المدخلة.","Check the entered values.");return;}
    snapshot={p_company:company.id,p_month:date,p_expected_effective_month:baseline,...change};
    let details=company.name+" · "+date.slice(0,7)+" · "+modes[change.p_mode];
    if(change.p_mode==="flat")details+=" · "+change.p_rate+"%";
    if(change.p_mode==="tiered")details+=" · "+change.p_tiers.map(x=>x.minimum_percent+"%: "+x.rate+"%").join("، ");
    output.textContent=details+t("، من غير تشغيل التارجت تلقائيًا.",". Targets won't be enabled automatically.");
    submit.hidden=false;
  };
  submit.onclick=async()=>{
    if(finished||!snapshot||!isCurrent())return;
    const change=snapshot;
    terminal(t("بنتأكد من الحفظ…","Confirming save…"));
    try{
      if(await sessionToken()!==pinnedToken||!isCurrent()){
        if(isCurrent())notice.textContent=t("الجلسة اتغيّرت. حدّث الإعدادات أولًا.","Session changed. Refresh the settings first.");
        return;
      }
      const {data,error}=await supabase.rpc("append_reviewed_company_commission_policy",change);
      if(!isCurrent()||await sessionToken()!==pinnedToken||!isCurrent())return;
      if(error?.code==="PT409"){
        notice.textContent=t("السياسة اتغيّرت أو الشهر مقفول. حدّث الإعدادات وراجعها من جديد.","Policy changed or a month is closed. Refresh settings before reviewing again.");
        return;
      }
      if(!error&&data?.company_id===company.id&&data.effective_month===date&&data.policy===change.p_mode){
        notice.textContent=t("تم حفظ السياسة الجديدة. حدّث الإعدادات علشان تعرضها.","New policy saved. Refresh settings to show it.");
        return;
      }
    }catch{/* No automatic retry for uncertain writes. */}
    if(isCurrent())notice.textContent=t("ما اتأكدش الحفظ. حدّث الإعدادات قبل أي محاولة تانية.","Save not confirmed. Refresh the settings before another attempt.");
  };
}
