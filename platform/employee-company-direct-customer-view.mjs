import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {createLinkedReportCustomerEditor} from "./company-linked-report-customer-editor.mjs";
import {companyReportAppKey} from "./company-linked-report-customer-payload.mjs";

const cairoDay=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

export function mountEmployeeDirectCustomer({root,doc,tr,windowRef,provider,supabase,employeeId,registration,isCurrent,onReconcile}){
  if(typeof windowRef?.crypto?.randomUUID!=="function"||!supabase?.auth?.getSession)return;
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const active=provider.getSnapshot().company?.active;
  if(active?.actor?.user_id!==scope.employeeId||active.actor.company_id!==scope.companyId||active.company?.id!==scope.companyId)return;
  const el=(tag,copy)=>{const x=doc.createElement(tag);if(copy)x.textContent=copy;return x;};
  const panel=el("section"),status=el("p"),form=el("form");
  const open=el("button",tr("سجّل عميل جديد","Register a customer"));
  const retry=el("button",tr("أعد إرسال نفس الطلب","Retry the same request"));
  const reconcile=el("button",tr("راجع سجل العملاء","Review customer history"));
  const reset=el("button",tr("راجعت السجل، ابدأ طلب جديد","I checked the history; start a new request"));
  const submit=el("button",tr("راجع وسجّل العميل","Review and register"));
  for(const b of [open,retry,reconcile,reset,submit]){b.type="button";b.className="btn sec";}
  submit.type="submit";panel.dataset.employeeDirectCustomer="";panel.className="card";
  status.setAttribute("role","status");panel.append(open,status,form,retry,reconcile,reset);
  root.append(panel);
  const editor=createLinkedReportCustomerEditor({doc,tr,onChange:()=>{},standalone:true});
  form.append(editor.host,submit);
  let busy=false,date=null,applications=null;
  const still=()=>panel.isConnected&&isCurrent()&&scope.isCurrent();
  const attempt=()=>registration.attempt?.scope.isCurrent()?registration.attempt:null;
  const hide=(node,value)=>{node.hidden=value;node.style.display=value?"none":"";};
  const update=()=>{
    const record=attempt();
    hide(open,Boolean(record));open.disabled=busy;
    hide(form,!applications||Boolean(record));editor.setBusy(busy);submit.disabled=busy;
    hide(retry,!record||record.conflict);retry.disabled=busy;
    hide(reconcile,!record?.conflict);reconcile.disabled=busy;
    hide(reset,!record?.conflict||!record.reviewed);reset.disabled=busy;
  };
  const pendingCopy=()=>tr("الحفظ لسه مش مؤكد. أعد نفس الطلب عشان ما يتسجلش العميل مرتين.",
    "Registration is not confirmed. Retry the same request to avoid a duplicate.");
  const conflictCopy=()=>tr("الطلب محتاج مراجعة. راجع سجل العملاء قبل أي تسجيل جديد.",
    "Review this request in customer history before starting a new registration.");
  async function session(){
    const {data,error}=await supabase.auth.getSession();
    if(!still())return null;
    const s=data?.session;
    if(error||s?.user?.id!==scope.employeeId||s.user.is_anonymous===true||typeof s.access_token!=="string"||!s.access_token.trim())
      throw new Error("Verify current employee session.");
    return s.access_token;
  }
  function invoke(token,body){
    return supabase.functions.invoke("company-employee-direct-customer",{headers:{Authorization:"Bearer "+token},body});
  }
  open.onclick=async()=>{
    if(!still()||busy||attempt())return;
    applications=null;editor.clear();date=cairoDay();busy=true;update();
    status.textContent=tr("جارٍ تحميل تطبيقات الشركة…","Loading company applications…");
    try{
      const token=await session();if(!token)return;
      const {data,error}=await invoke(token,{action:"catalog",company_id:scope.companyId});
      if(!still()||!await session())return;
      if(date!==cairoDay()||error||data?.success!==true||data.company_id!==scope.companyId||
        !Array.isArray(data.applications)||data.applications.length>100)throw new Error("Catalog could not be verified.");
      const seen=new Set();
      const rows=data.applications.map(item=>{
        if(!companyReportAppKey(item?.id)||seen.has(item.id.toLowerCase())||typeof item.label!=="string"||
          !item.label.trim()||[...item.label].length>120)throw new Error("Invalid company catalog.");
        seen.add(item.id.toLowerCase());return {id:item.id.toLowerCase(),label:item.label.trim()};
      });
      if(!rows.length){
        status.textContent=tr("مفيش تطبيقات معتمدة للتسجيل في الشركة دي.","No approved registration applications for this company.");return;
      }
      applications=rows;hide(form,false);editor.enable(rows);
      status.textContent=tr("تاريخ التسجيل: ","Registration date: ")+date;
    }catch{
      if(still())status.textContent=tr("مش قادر أتأكد إن التسجيل متاح للشركة دي.","Registration could not be verified for this company.");
    }finally{busy=false;if(still())update();}
  };
  async function send(record){
    if(!still()||busy||record.inFlight||record.conflict||attempt()!==record)return;
    busy=record.inFlight=true;update();
    status.textContent=tr("جارٍ تأكيد تسجيل العميل…","Confirming customer registration…");
    try{
      const token=await session();if(!token)return;
      const {data,error}=await invoke(token,JSON.parse(record.serialized));
      if(!still()||attempt()!==record||!await session())return;
      if(error?.context?.status===409){
        record.conflict=true;status.textContent=conflictCopy();return;
      }
      if(error||data?.success!==true||data.company_id!==scope.companyId||data.request_id!==record.id||
        data.registration_date!==record.date||!companyReportAppKey(data.customer_id)||typeof data.replayed!=="boolean")
        throw new Error("Registration could not be confirmed.");
      registration.attempt=null;applications=null;date=null;editor.clear();
      status.textContent=tr("اتسجّل العميل. حدّث السجل لو عايز تشوفه.","Customer registered. Refresh the history to see it.");
    }catch{
      if(still()&&attempt()===record)status.textContent=pendingCopy();
    }finally{busy=record.inFlight=false;if(still())update();}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    if(!still()||busy||attempt()||!applications)return;
    if(date!==cairoDay()){
      editor.clear();applications=null;update();
      status.textContent=tr("اليوم اتغيّر. افتح التسجيل من جديد.","The day changed. Open registration again.");return;
    }
    const customers=editor.read();
    if(customers?.length!==1){
      status.textContent=tr("راجع رقم العميل أو واتساب والتطبيقات والمبالغ.","Check the customer contact, applications and amounts.");return;
    }
    if(!windowRef.confirm(tr("تأكد تسجيل العميل للشركة الحالية؟","Register this customer for the current company?"))||!still()||date!==cairoDay())return;
    const id=windowRef.crypto.randomUUID();
    const record={scope,id,date,serialized:JSON.stringify({action:"register",company_id:scope.companyId,request_id:id,
      registration_date:date,customer:customers[0]}),inFlight:false,conflict:false};
    registration.attempt=record;applications=null;editor.clear();
    void send(record);
  };
  retry.onclick=()=>{const record=attempt();if(record)void send(record);};
  reconcile.onclick=()=>{
    const record=attempt();
    if(!still()||!record?.conflict)return;
    // A replacement becomes available only after the scoped history is refreshed.
    record.reviewed=true;onReconcile();
  };
  reset.onclick=()=>{
    const record=attempt();
    if(!still()||!record?.conflict||!record.reviewed)return;
    if(!windowRef.confirm(tr("متأكد إن العميل مش موجود في السجل وتبدأ طلب مختلف؟",
      "Confirm the customer is not in history before starting a different request."))||!still())return;
    registration.attempt=null;status.textContent="";update();
  };
  const found=attempt();
  if(found)status.textContent=found.conflict?conflictCopy():pendingCopy();
  update();
}
