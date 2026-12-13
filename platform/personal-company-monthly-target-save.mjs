function plainCents(value){
  const match=/^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,2}))?(?![\s\S])/.exec(value);
  if(!match)return null;
  const cents=match[1]+"."+(match[2]??"").padEnd(2,"0");
  return cents==="0.00"?null:cents;
}
export function parseProposedTarget(value){return typeof value==="string"?plainCents(value):null;}

export function projectTargetSaveReceipt(data,scope,expected,proposed){
  if(!data||data.company_id!==scope.company_id||data.month!==scope.month||
    data.employee_id!==scope.employee_id||data.amount!==proposed||data.changed!==(expected!==proposed))return null;
  return {amount:data.amount,changed:data.changed};
}

export function mountPersonalCompanyMonthlyTargetSave({root,supabase,company,date,employee,employeeLabel,baseline,
  locale,isCurrent,sessionToken,pinnedToken,setPending=()=>{},forgetReview=()=>{}}){
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar;
  const title=doc.createElement("h4"),label=doc.createElement("label"),amount=doc.createElement("input");
  const review=doc.createElement("button"),confirm=doc.createElement("button"),cancel=doc.createElement("button"),detail=doc.createElement("p"),status=doc.createElement("p");
  title.textContent=t("راجع تعديل التارجت","Review the target change");
  label.textContent=t("التارجت الجديد","New target");amount.setAttribute("aria-label",label.textContent);
  amount.type="text";amount.inputMode="decimal";amount.maxLength=15;amount.dir="ltr";label.append(amount);
  review.type=confirm.type=cancel.type="button";
  review.textContent=t("راجع الرقم الجديد","Review new amount");confirm.textContent=t("أكّد حفظ التارجت","Confirm target save");
  cancel.textContent=t("إلغاء المراجعة","Cancel review");
  status.setAttribute("role","status");
  root.dataset.personalCompanyTargetSave="";
  root.replaceChildren(title,label,review,detail,cancel,confirm,status);
  const scope=Object.freeze({company_id:company.id.toLowerCase(),month:date,employee_id:employee??null});
  const who=employeeLabel||t("تارجت الشركة الإجمالي","Overall company target");
  let draft=null,closed=false,submitting=false,finished=false;
  const current=()=>!closed&&isCurrent();
  function reset(){
    draft=null;detail.textContent="";confirm.hidden=cancel.hidden=true;
  }
  function finish(text){
    finished=true;reset();amount.disabled=review.disabled=true;status.textContent=text;
    if(current())forgetReview();
  }
  reset();
  amount.oninput=()=>{if(!current()||submitting||finished)return;reset();status.textContent="";};
  cancel.onclick=()=>{if(!current()||submitting||finished)return;reset();status.textContent="";};
  review.onclick=()=>{
    if(!current()||submitting||finished)return;
    reset();status.textContent="";
    const proposed=parseProposedTarget(amount.value);
    if(!proposed){status.textContent=t("اكتب رقم أكبر من صفر بمنزلتين عشريتين بالكتير.","Enter a positive amount with no more than two decimal places.");return;}
    if(proposed===baseline){status.textContent=t("الرقم الجديد هو نفس الرقم الحالي.","The proposed amount matches the current target.");return;}
    draft=Object.freeze({...scope,expected_amount:baseline,proposed_amount:proposed,confirmed:true});
    detail.textContent=t("الشركة: ","Company: ")+company.name+" · "+who+" · "+date.slice(0,7)+
      t(" · الحالي: "," · Current: ")+(baseline??t("مش متحدد","Not set"))+t(" · الجديد: "," · Proposed: ")+proposed;
    confirm.hidden=cancel.hidden=false;
  };
  confirm.onclick=async()=>{
    const requested=draft;
    if(!current()||!requested||submitting||finished||parseProposedTarget(amount.value)!==requested.proposed_amount)return;
    submitting=true;setPending(true);amount.disabled=review.disabled=confirm.disabled=cancel.disabled=true;
    status.textContent=t("بنحفظ التارجت…","Saving the target…");
    try{
      if(await sessionToken()!==pinnedToken){if(current())finish(t("الجلسة اتغيّرت. اعرض التارجت من جديد.","Your session changed. View the target again."));return;}
      if(!current())return;
      const result=await supabase.functions.invoke("company-monthly-target-save",{
        headers:{Authorization:"Bearer "+pinnedToken},body:requested,
      });
      if(!current())return;
      if(await sessionToken()!==pinnedToken){if(current())finish(t("الجلسة اتغيّرت. اعرض التارجت من جديد.","Your session changed. View the target again."));return;}
      if(!current())return;
      if(result.error?.context?.status===409){
        finish(t("التارجت اتغيّر أو الشهر اتقفل. اعرض الرقم الحالي قبل أي محاولة تانية.",
          "The target changed or the month closed. View the current target before trying again."));
        return;
      }
      const receipt=result.error?null:projectTargetSaveReceipt(result.data,scope,baseline,requested.proposed_amount);
      if(!receipt)throw Error("No confirmed target receipt");
      finish(t("اتأكد حفظ التارجت: ","Target save confirmed: ")+receipt.amount);
    }catch{
      if(current())finish(t("مقدرناش نأكد الحفظ. اعرض الرقم الحالي قبل ما تحاول تاني.",
        "Could not confirm the save. View the current target before trying again."));
    }finally{
      if(current())setPending(false);
    }
  };
  return {destroy(){closed=true;reset();root.replaceChildren();}};
}
