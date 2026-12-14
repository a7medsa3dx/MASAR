import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const uuid=value=>typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export function mountCompanyReportCancellation({items,deferrals,exemptions,provider,supabase,date,current,
  formatDeadline,tr,status,refresh}){
  if(!current()||items.length!==deferrals.length+exemptions.length)return;
  let scope;
  try{scope=captureCompanyAdminScope(provider);}catch{return;}
  const initial=provider.getSnapshot(), active=initial.company.active, user=initial.userId, company=scope.companyId;
  if(initial.authStatus!=="authenticated"||active.ok!==true||active.company?.id!==company||
    !active.company.name||active.actor?.user_id!==user||active.actor.company_id!==company||
    active.actor.role!==initial.gate.role)return;

  const still=()=>current()&&scope.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  const session=async()=>{
    const {data,error}=await supabase.auth.getSession();
    if(!still())return false;
    const s=data?.session;
    if(error||s?.user?.id!==user||s.user.is_anonymous===true||
      typeof s.access_token!=="string"||!s.access_token.trim())throw new Error("Could not verify login.");
    return true;
  };
  let pending=false, attempted=false;
  const buttons=[];
  const update=()=>buttons.forEach(b=>{b.disabled=pending||attempted;});
  const rows=[...deferrals.map(row=>({row,defers:true})),...exemptions.map(row=>({row,defers:false}))];
  rows.forEach(({row,defers},index)=>{
    if(!row.identifiable||!uuid(row.employeeId)||!uuid(row.revision))return;
    const item=items[index], doc=item.ownerDocument;
    const button=doc.createElement("button");
    button.type="button";button.className="mini danger";
    const label=defers?tr("إلغاء التأجيل","Cancel deferral"):tr("إلغاء الإعفاء","Cancel exemption");
    button.textContent=label;
    button.setAttribute("aria-label",label+" · "+row.employeeName);
    item.append(" ",button);buttons.push(button);
    button.onclick=async()=>{
      if(pending||attempted||!still()||!button.isConnected)return;
      const details=[active.company.name,row.employeeName,date,...(defers?[formatDeadline(row)]:[])].join(" · ");
      if(!doc.defaultView.confirm(label+"؟ "+details)||!still()||!button.isConnected)return;
      pending=true;update();
      status(tr("جارٍ إلغاء الإجراء…","Cancelling the record…"));
      let sent=false;
      try{
        if(!await session()||!still()||!button.isConnected)return;
        sent=true;attempted=true;
        const result=await supabase.rpc("write_company_report_control",{
          p_company_id:company,p_employee_id:row.employeeId,p_report_date:date,
          p_action:defers?"remove_deferral":"remove_exemption",p_deadline_at:null,p_expected_revision:row.revision,
        });
        if(!still()||!await session()||!still())return;
        if(result.error||typeof result.data!=="boolean")throw new Error("Cancellation was not confirmed.");
        status(result.data?
          tr("تم إلغاء الإجراء.","Record cancelled."):
          tr("السجل اتغيّر أو اتلغى بالفعل. راجع القائمة بعد التحديث.","The record changed or was already cancelled. Review the refreshed list."));
        void refresh();
      }catch{
        if(!still())return;
        status(sent?
          tr("الإلغاء ما اتأكدش. راجع القائمة بعد التحديث.","Cancellation was not confirmed. Review the refreshed list."):
          tr("تعذّر التحقق من تسجيل الدخول.","Could not verify sign-in."));
        if(sent)void refresh();
      }finally{
        pending=false;
        if(still())update();
      }
    };
  });
}
