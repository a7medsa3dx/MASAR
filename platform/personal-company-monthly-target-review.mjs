const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const MONTH=/^202[67]-(?:0[1-9]|1[0-2])(?![\s\S])/;
const EXACT_AMOUNT=/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}(?![\s\S])/;
const STATES=new Set(["ready","unset","closed","unavailable"]);

export function projectCompanyMonthlyTargetReview(data,companyId,month){
  if(!data||!UUID.test(companyId)||!MONTH.test(month)||data.company_id!==companyId.toLowerCase()||
    data.month!==month+"-01"||data.employee_id!==null||!STATES.has(data.state))return null;
  if(data.state==="ready"){
    if(typeof data.amount!=="string"||!EXACT_AMOUNT.test(data.amount)||data.amount==="0.00")return null;
  }else if(data.amount!==null)return null;
  return {state:data.state,amount:data.amount};
}

export function mountPersonalCompanyMonthlyTargetReview({root,supabase,company,locale,isCurrent,sessionToken}){
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar;
  const panel=doc.createElement("section"),heading=doc.createElement("h3"),label=doc.createElement("label"),month=doc.createElement("input");
  const retry=doc.createElement("button"),status=doc.createElement("p"),note=doc.createElement("p");
  panel.dataset.personalCompanyTargetReview="";
  heading.textContent=t("تارجت الشركة: ","Company target: ")+company.name;
  label.textContent=t("شهر التارجت","Target month");month.type="month";month.min="2026-01";month.max="2027-12";label.append(month);
  retry.type="button";retry.textContent=t("اعرض التارجت","View target");
  note.textContent=t("عرض فقط. مفيش تعديل من الشاشة دي.","Read only. This screen does not change targets.");
  status.setAttribute("role","status");
  panel.replaceChildren(heading,label,retry,note,status);root.replaceChildren(panel);
  let closed=false,version=0,pinnedToken=null;
  const missing=()=>{status.textContent=t("عرض التارجت مش متاح للشركة والشهر دول.","Target review is unavailable for this company and month.");};
  const choose=()=>{status.textContent=t("اختار شهر التارجت.","Choose a target month.");};
  async function read(){
    const value=month.value,ticket=++version;
    const current=()=>!closed&&isCurrent()&&version===ticket&&month.value===value;
    if(!current())return;
    status.textContent="";retry.disabled=false;
    if(!MONTH.test(value)){choose();return;}
    retry.disabled=true;status.textContent=t("بنحمّل تارجت الشركة…","Loading the company target…");
    try{
      const token=await sessionToken();
      if(!current())return;
      if(!token){missing();return;}
      pinnedToken=token;
      const result=await supabase.functions.invoke("company-monthly-target-review",{headers:{Authorization:"Bearer "+token},
        body:{company_id:company.id,month:value+"-01"}});
      if(!current())return;
      if(await sessionToken()!==token){if(current())missing();return;}
      if(!current())return;
      const data=result.error?null:projectCompanyMonthlyTargetReview(result.data,company.id,value);
      if(!data||data.state==="unavailable"){missing();return;}
      if(data.state==="closed"){status.textContent=t("الشهر ده مقفول.","This month is closed.");return;}
      if(data.state==="unset"){status.textContent=t("مفيش تارجت متحدد للشهر ده.","No target set for this month.");return;}
      status.textContent=t("التارجت الحالي: ","Current target: ");
      const amount=doc.createElement("bdi");amount.dir="ltr";amount.textContent=data.amount;status.append(amount);
    }catch{if(current())missing();}
    finally{if(current())retry.disabled=false;}
  }
  month.oninput=()=>{++version;retry.disabled=false;choose();};
  retry.onclick=()=>void read();
  choose();
  const subscription=supabase.auth.onAuthStateChange?.((event,session)=>{
    if(closed||!isCurrent()||event==="INITIAL_SESSION")return;
    if(event==="SIGNED_OUT"||event==="USER_UPDATED"||(pinnedToken&&session?.access_token!==pinnedToken)){
      pinnedToken=null;++version;retry.disabled=false;missing();
    }
  });
  return {destroy(){closed=true;++version;subscription?.data?.subscription?.unsubscribe();panel.remove();}};
}
