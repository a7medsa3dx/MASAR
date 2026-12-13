import {createEmployeePendingSaleSubmit,normalizeEmployeePendingSale} from "./company-employee-pending-sale-submit-client.mjs";

export const PENDING_SALE_CONFIRMED="teamhub:company-pending-sale-confirmed";

export function installEmployeePendingSaleForm({windowRef,host,supabase,tr,enabled,getReview,reviewCurrent}) {
  const doc=host.ownerDocument;
  const el=name=>doc.createElement(name),form=el("form"),heading=el("p"),status=el("p"),confirm=el("input"),consent=el("label"),send=el("button");
  form.dataset.employeePendingSaleForm="";
  status.setAttribute("role","status");
  confirm.type="checkbox";confirm.required=true;
  send.type="submit";send.className="btn";
  const labels={};
  const fields={};
  for(const [key,type] of [["saleDate","date"],["amount","text"],["phone","tel"],["whatsapp","text"],["customerName","text"],["note","textarea"]]){
    const label=el("label"),copy=el("span"),input=el(type==="textarea"?"textarea":"input");
    if(type!=="textarea")input.type=type;
    input.autocomplete="off";
    label.append(copy,input);form.append(label);labels[key]=copy;fields[key]=input;
  }
  fields.amount.inputMode="decimal";
  for(const [key,max] of Object.entries({amount:15,phone:32,whatsapp:128,customerName:200,note:2000}))fields[key].maxLength=max;
  fields.saleDate.required=true;fields.amount.required=true;
  const consentText=el("span");consent.append(confirm,consentText);
  form.prepend(heading);
  form.append(consent,send,status);
  form.hidden=true;form.style.display="none";
  host.append(form);
  const api=createEmployeePendingSaleSubmit({supabase,enabled,getStorage:()=>windowRef.sessionStorage,
    newId:()=>windowRef.crypto.randomUUID()});
  let generation=0,isSending=false;
  function translate(){
    heading.textContent=tr("إرسال طلب معلّق للمراجعة، مش تسجيل بيعة.","Send a pending request for review. This does not record a sale.");
    labels.saleDate.textContent=tr("تاريخ البيع","Sale date");labels.amount.textContent=tr("المبلغ","Amount");
    labels.phone.textContent=tr("رقم التليفون","Phone number");
    labels.whatsapp.textContent=tr("اسم واتساب","WhatsApp handle");
    labels.customerName.textContent=tr("اسم العميل (اختياري)","Customer name (optional)");
    labels.note.textContent=tr("ملاحظة (اختياري)","Note (optional)");
    send.textContent=tr("أرسل للمراجعة","Send for review");
    consentText.textContent=tr("راجعت التطبيق وبيانات الطلب وبأكد إرساله.","I reviewed the application and request details and confirm submission.");
  }
  function setDisabled(value){
    for(const input of [...Object.values(fields),confirm,send])input.disabled=value;
  }
  function clear(){
    ++generation;api.clear();form.reset();form.hidden=true;form.style.display="none";status.textContent="";
    isSending=false;setDisabled(false);
  }
  function show(){
    const review=getReview();
    if(enabled()!==true||!reviewCurrent(review))return;
    translate();form.hidden=false;form.style.display="";
    if(api.hasPending(review.scope))status.textContent=tr("في محاولة إرسال سابقة غير مؤكدة. لو هتعيدها، اكتب نفس بيانات الطلب.",
      "A previous attempt is unconfirmed. If you retry, enter exactly the same request details.");
  }
  form.addEventListener("input",event=>{if(event.target!==confirm)confirm.checked=false;});
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const review=getReview(),ticket=generation;
    const current=()=>ticket===generation&&!form.hidden&&reviewCurrent(review);
    if(isSending||!current()||!confirm.checked)return;
    const values=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value]));
    if(!normalizeEmployeePendingSale(values)){
      status.textContent=tr("راجع المبلغ وتاريخ البيع، واكتب رقم أو اسم واتساب صالح.","Check the sale date and amount, and enter a valid phone or WhatsApp handle.");
      return;
    }
    isSending=true;setDisabled(true);
    status.textContent=tr("جارٍ إرسال الطلب للمراجعة…","Sending the request for review…");
    const response=await api.submit({scope:review.scope,review,fields:values,confirmed:true,current});
    if(!current())return;
    isSending=false;setDisabled(false);confirm.checked=false;
    if(response.state==="submitted"){
      form.reset();
      status.textContent=tr("اتأكد وصول طلب البيع للمراجعة.","Sale request received for review.");
      windowRef.dispatchEvent(new windowRef.CustomEvent(PENDING_SALE_CONFIRMED,{detail:{
        companyId:review.scope.companyId,employeeId:review.scope.employeeId
      }}));
    }else if(response.state==="storage-unavailable"){
      status.textContent=tr("ماقدرناش نحفظ معرّف المحاولة في التبويب. المحاولة دي ما اتبعتتش.","Could not store the attempt ID in this tab. This attempt was not sent.");
    }else if(response.state==="retry-original"){
      status.textContent=tr("في محاولة سابقة مش مؤكدة. أعد المحاولة بنفس البيانات بس.","A previous attempt is unconfirmed. Retry only with the original details.");
    }else{
      status.textContent=tr("وصول الطلب لسه مش مؤكد. راجع سجل الطلبات، ولو أعدت المحاولة استخدم نفس البيانات.",
        "Receipt is unconfirmed. Check request history. If you retry, use exactly the same details.");
    }
  });
  translate();
  return Object.freeze({clear,show,translate});
}
