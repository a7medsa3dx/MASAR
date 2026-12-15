const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const utc=/^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/;

export function projectReportsSetting(data,companyId){
  if(!data||data.company_id!==companyId||data.module_key!=="reports")return null;
  if(data.enabled===null&&data.changed_at===null)return Object.freeze({enabled:null,at:null});
  if(typeof data.enabled!=="boolean"||typeof data.changed_at!=="string")return null;
  const match=utc.exec(data.changed_at);
  if(!match||new Date(match[1]+"T00:00:00Z").toISOString().slice(0,10)!==match[1])return null;
  return Object.freeze({enabled:data.enabled,at:data.changed_at});
}

export function mountPersonalCompanyReportsSetting({root,supabase,company,locale,isCurrent,sessionToken}){
  if(typeof company?.id!=="string"||!uuid.test(company.id)||!company.name?.trim())return null;
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar,el=tag=>doc.createElement(tag);
  const heading=el("h3"),currentText=el("p"),effect=el("p"),status=el("p"),detail=el("p");
  const review=el("button"),confirm=el("button"),cancel=el("button"),refresh=el("button");
  for(const button of [review,confirm,cancel,refresh])button.type="button";
  heading.textContent=t("إعداد التقارير: ","Reports setting: ")+company.name;
  effect.textContent=t("الإعداد بيغيّر إتاحة إرسال وتعديل التقارير للموظفين. التقارير القديمة بتفضل للعرض.",
    "This setting controls employee report submission and editing. Existing reports stay available to read.");
  status.setAttribute("role","status");detail.dataset.reportsSettingReview="";
  confirm.textContent=t("أكّد حفظ الإعداد","Confirm setting change");cancel.textContent=t("إلغاء المراجعة","Cancel review");
  refresh.textContent=t("حدّث حالة التقارير","Refresh Reports status");
  const companyId=company.id.toLowerCase();
  let closed=false,busy=false,pinned=null,snapshot=null,draft=null;
  const current=()=>!closed&&isCurrent();
  const label=state=>state===null?t("مش متضبط","Not configured"):
    state?t("مفعّل","Enabled"):t("متوقف","Disabled");
  function render(){
    currentText.hidden=!snapshot;
    currentText.textContent=snapshot?t("الحالة الحالية: ","Current state: ")+label(snapshot.enabled):"";
    review.textContent=snapshot?.enabled===true?t("راجع إيقاف التقارير","Review turning Reports off"):
      t("راجع تشغيل التقارير","Review turning Reports on");
    effect.hidden=!snapshot;
    review.hidden=!snapshot||!!draft;
    detail.hidden=confirm.hidden=cancel.hidden=!draft;
    detail.textContent=draft?company.name+" · "+label(snapshot.enabled)+" → "+label(draft.enabled):"";
    for(const button of [review,confirm,cancel,refresh])button.disabled=busy;
  }
  async function invoke(token,body){
    return supabase.functions.invoke("company-reports-setting",{headers:{Authorization:"Bearer "+token},body});
  }
  async function read(token){
    const result=await invoke(token,{action:"read",company_id:companyId});
    if(!current()||await sessionToken()!==token||!current())return null;
    return result.error?null:projectReportsSetting(result.data,companyId);
  }
  async function load(){
    if(!current()||busy)return;
    busy=true;draft=snapshot=pinned=null;render();
    status.textContent=t("بنراجع حالة التقارير…","Checking Reports status…");
    try{
      const token=await sessionToken();
      if(!current())return;
      const verified=token?await read(token):null;
      if(!current())return;
      if(!verified){status.textContent=t("حالة التقارير مش متاحة للشركة دي.","Reports settings are not available for this company.");return;}
      snapshot=verified;pinned=token;status.textContent="";
    }catch{if(current())status.textContent=t("مقدرناش نراجع الحالة. حدّثها وحاول تاني.","Could not check Reports status. Refresh and try again.");}
    finally{if(current()){busy=false;render();}}
  }
  review.onclick=()=>{
    if(!current()||busy||!snapshot||draft)return;
    draft=Object.freeze({action:"save",company_id:companyId,expected_enabled:snapshot.enabled,
      expected_changed_at:snapshot.at,enabled:snapshot.enabled!==true,confirmed:true});
    status.textContent="";render();
  };
  cancel.onclick=()=>{if(current()&&!busy){draft=null;render();}};
  confirm.onclick=async()=>{
    if(!current()||busy||!snapshot||!draft||!pinned)return;
    const request=draft,token=pinned;
    busy=true;render();status.textContent=t("بنحفظ إعداد التقارير…","Saving Reports settings…");
    // After a submitted attempt, only a verified reload can unlock review.
    const unsure=t("الحفظ مش متأكد. حدّث الحالة قبل أي محاولة تانية.",
      "Save not confirmed. Refresh Reports status before trying again.");
    function block(message){snapshot=draft=pinned=null;status.textContent=message;}
    try{
      if(await sessionToken()!==token){if(current())block(unsure);return;}
      if(!current())return;
      const result=await invoke(token,request);
      if(!current())return;
      if(await sessionToken()!==token){if(current())block(unsure);return;}
      if(!current())return;
      if(result.error?.context?.status===409){
        block(t("الإعداد اتغيّر. حدّث الحالة وراجعها من جديد.","The setting changed. Refresh and review it again."));return;
      }
      const receipt=result.error?null:projectReportsSetting(result.data,companyId);
      if(!receipt||receipt.enabled!==request.enabled||!receipt.at||result.data.changed!==true){block(unsure);return;}
      const readback=await read(token);
      if(!current())return;
      if(!readback||readback.enabled!==receipt.enabled||readback.at!==receipt.at){block(unsure);return;}
      snapshot=readback;draft=null;status.textContent=t("اتأكد حفظ إعداد التقارير.","Reports setting saved and verified.");
    }catch{if(current())block(unsure);}
    finally{if(current()){busy=false;render();}}
  };
  refresh.onclick=()=>void load();
  root.dataset.personalCompanyReportsSetting="";
  root.replaceChildren(heading,currentText,effect,status,review,detail,confirm,cancel,refresh);
  render();void load();
  return {destroy(){closed=true;snapshot=pinned=draft=null;delete root.dataset.personalCompanyReportsSetting;root.replaceChildren();}};
}
