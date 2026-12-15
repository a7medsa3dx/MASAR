const MONTH=/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const FLAGS=["sales_enabled","targets_enabled","commissions_enabled"];
const LABELS={
  disabled:["العمولات غير مفعّلة","Commissions are disabled"],
  unconfigured:["مفيش سياسة عمولات للشهر ده","No commission policy for this month"],
  none:["السياسة: بدون عمولات","Policy: no commissions"],
  flat:["السياسة: نسبة ثابتة","Policy: flat rate"],
  tiered:["السياسة: شرائح حسب التارجت","Policy: achievement tiers"],
  legacy_managed:["سياسة قديمة خاصة بالشركة","Private legacy policy"],
};
const bounded=(n,max)=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=max;
export function projectCommissionSummary(data,companyId,month){
  if(!data||Array.isArray(data)||data.company_id!==companyId||data.month!==month||
     !FLAGS.every(flag=>typeof data[flag]==="boolean")||!Object.hasOwn(LABELS,data.policy)||
     (data.policy==="disabled")!==(!data.sales_enabled||!data.commissions_enabled))return null;
  const view={flags:FLAGS.map(key=>data[key]),policy:data.policy};
  // Legacy and no-policy responses do not expose any fields beyond status.
  if(["none","flat","tiered"].includes(data.policy)){
    if(typeof data.effective_month!=="string"||!data.effective_month.endsWith("-01")||
      !MONTH.test(data.effective_month.slice(0,-3))||data.effective_month>month)return null;
    view.effectiveMonth=data.effective_month.slice(0,-3);
  }
  if(view.policy==="flat"){
    if(!bounded(data.rate,100))return null;
    view.rate=data.rate;
  }
  if(view.policy==="tiered"){
    if(!Array.isArray(data.tiers)||data.tiers.length<1||data.tiers.length>12)return null;
    let previous=-1;
    view.tiers=[];
    for(const row of data.tiers){
      if(!bounded(row?.minimum_percent,10000)||!bounded(row?.rate,100)||row.minimum_percent<=previous)return null;
      previous=row.minimum_percent;
      view.tiers.push({minimum_percent:row.minimum_percent,rate:row.rate});
    }
  }
  return view;
}

export function mountPersonalCompanyCommissionSummary({root,supabase,company,locale,isCurrent,sessionToken,mountReview}){
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar;
  const heading=doc.createElement("h3"),label=doc.createElement("label"),month=doc.createElement("input");
  const status=doc.createElement("p"),rows=doc.createElement("ul"),retry=doc.createElement("button");
  heading.textContent=t("إعدادات العمولات: ","Commission settings: ")+company.name;
  label.textContent=t("شهر سياسة العمولات","Commission policy month");
  month.type="month";
  const now=Object.fromEntries(new Intl.DateTimeFormat("en",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit"})
    .formatToParts().map(({type,value})=>[type,value]));
  month.value=now.year+"-"+now.month;
  label.append(month);status.setAttribute("role","status");
  retry.type="button";retry.textContent=t("حدّث إعدادات العمولات","Refresh commission settings");
  const editor=doc.createElement("section");
  root.replaceChildren(heading,label,retry,status,rows,...(mountReview?[editor]:[]));
  let generation=0,closed=false,pinnedToken=null;
  const clear=()=>{++generation;rows.replaceChildren();editor.replaceChildren();};
  const unavailable=()=>{status.textContent=t("إعدادات العمولات مش متاحة. جرّب تاني.","Commission settings are unavailable. Try again.");};
  async function read(){
    clear();
    const key=generation,value=month.value,date=value+"-01";
    const current=()=>!closed&&isCurrent()&&generation===key&&month.value===value;
    if(!current())return;
    if(!MONTH.test(value)){status.textContent=t("اختار شهر.","Choose a month.");return;}
    status.textContent=t("بنحمّل إعدادات العمولات…","Loading commission settings…");
    let data;
    try{
      const token=await sessionToken();
      if(!current())return;
      if(!token){unavailable();return;}
      pinnedToken=token;
      const result=await supabase.rpc("read_company_commission_policy_summary",{p_company:company.id,p_month:date});
      if(!current())return;
      if(await sessionToken()!==token){if(current())unavailable();return;}
      if(!current())return;
      if(!result.error)data=projectCommissionSummary(result.data,company.id,date);
    }catch{/* Keep the cleared state. */}
    if(!current())return;
    if(!data){unavailable();return;}
    status.textContent=t("للقراءة فقط. دي سياسة الشهر، مش تقرير المبالغ.","Read only. This is the monthly policy, not an amounts report.");
    const li=text=>{const node=doc.createElement("li");node.textContent=text;rows.append(node);};
    [t("المبيعات","Sales"),t("التارجت","Targets"),t("العمولات","Commissions")].forEach((name,index)=>
      li(name+": "+(data.flags[index]?t("مفعّل","Enabled"):t("غير مفعّل","Disabled"))));
    li(t(...LABELS[data.policy]));
    if(data.effectiveMonth)li(t("سارية من: ","Effective from: ")+data.effectiveMonth);
    if(data.policy==="flat")li(t("النسبة: ","Rate: ")+data.rate+"%");
    if(data.policy==="tiered")for(const tier of data.tiers)li(t("من تحقيق ","From achievement ")+tier.minimum_percent+"%: "+tier.rate+"%");
    if(mountReview&&data.flags[0]&&data.flags[2]&&data.policy!=="legacy_managed"&&data.effectiveMonth!==value){
      mountReview({root:editor,supabase,company,date,baseline:data.effectiveMonth?data.effectiveMonth+"-01":null,
        locale,isCurrent:current,sessionToken,pinnedToken});
    }
  }
  const subscription=supabase.auth.onAuthStateChange?.((event,session)=>{
    if(event==="INITIAL_SESSION"||closed||!isCurrent())return;
    if(event==="SIGNED_OUT"||event==="USER_UPDATED"||pinnedToken&&session?.access_token!==pinnedToken){
      pinnedToken=null;clear();unavailable();
    }
  });
  month.oninput=retry.onclick=()=>void read();
  void read();
  return {destroy(){closed=true;clear();subscription?.data?.subscription?.unsubscribe();root.replaceChildren();}};
}
