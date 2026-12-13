import {loadCompanySameDayEdit,updateCompanySameDayEdit} from "./company-employee-same-day-report-edit-client.mjs";
import {createLinkedReportCustomerEditor,loadCompanyReportCatalog} from "./company-linked-report-customer-editor.mjs";
import {checkLinkedReportCustomers} from "./company-linked-report-customer-payload.mjs";
import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {loadCompanyEmployeeReports} from "./company-employee-reports-client.mjs";
import {checkCompanyEmployeeReportCounts} from "./company-employee-report-payload.mjs";
import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";

const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const day=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

export async function submitCompanyInitialReport({supabase,scope,current,token,report}){
  if(!current()||!scope.isCurrent())return null;
  const counts=checkCompanyEmployeeReportCounts(report);
  const company=scope.companyId,campaign=report.campaign_id,date=report.report_date;
  const customers=counts.with_them>0?checkLinkedReportCustomers(report.customers,counts.with_them):null;
  if(typeof token!=="string"||!token.trim()||!ID.test(campaign??"")||!ID.test(company??"")||
    (counts.with_them>0&&!customers)||typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("Check the report context.");
  const {data,error}=await supabase.functions.invoke("company-employee-daily-report",{
    headers:{Authorization:"Bearer "+token},
    body:{company_id:company,campaign_id:campaign,report_date:date,...counts,notes:report.notes,...(customers?{customers}:{})},
  });
  if(!current()||!scope.isCurrent())return null;
  if(error||data?.success!==true||!ID.test(data.report_id??"")||data.company_id!==company||
    data.campaign_id!==campaign||data.report_date!==date||(customers&&data.customer_count!==customers.length))throw new Error("Report was not confirmed.");
  return data.report_id;
}

export function installCompanyEmployeeInitialReport({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_INITIAL_REPORT_ENABLED===true,
  linkedEnabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_LINKED_REPORT_ENABLED===true,
  editEnabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_SAME_DAY_EDIT_ENABLED===true}={}){
  if((enabled!==true&&editEnabled!==true)||provider?.enabled!==true||!supabase?.auth?.getSession)return null;
  const doc=windowRef.document,dashboard=doc?.getElementById("employeeDashboardSection"),
    pane=dashboard?.querySelector('.emp-tab[data-tab="report"]');
  if(!pane)return null;
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?en:ar;
  const el=tag=>doc.createElement(tag);
  const panel=el("details"),title=el("summary"),status=el("p"),campaignLabel=el("p"),form=el("form"),total=el("p"),notes=el("textarea");
  const refresh=el("button"),submit=el("button");
  refresh.type="button";refresh.setAttribute("data-refresh-initial-report","");submit.type="submit";submit.setAttribute("data-confirm-initial-report","");refresh.className=submit.className="btn sec";
  panel.className="card";panel.setAttribute("data-company-employee-initial-report","");
  title.textContent=editEnabled?tr("إرسال أو تعديل تقرير اليوم","Submit or edit today’s report"):tr("إرسال تقرير اليوم الأول","Submit first daily report");status.setAttribute("role","status");
  submit.textContent=tr("راجع وأرسل","Review and submit");refresh.textContent=tr("حدّث التقرير","Refresh report");
  const field=(input,ar,en)=>{const label=el("label");label.textContent=tr(ar,en)+" ";label.append(input);return label;};
  notes.maxLength=4000;
  const definitions=[["interested","مهتم","Interested"],["no_reply","لم يرد","No reply"],["not_interested","غير مهتم","Not interested"]];
  const counts=definitions.map(([key,ar,en])=>{
    const input=el("input");input.type="number";input.min="0";input.max="2147483647";input.step="1";input.dataset.reportCount=key;input.value="0";input.required=true;
    form.append(field(input,ar,en));return {key,input};
  });
  const linked=linkedEnabled===true?createLinkedReportCustomerEditor({doc,tr,onChange:showTotal}):null;
  const lockedCount=el("p");lockedCount.hidden=true;lockedCount.setAttribute("data-report-locked-customer-count","");
  form.append(lockedCount,total,field(notes,"ملاحظات","Notes"));
  if(linked)form.append(linked.host);
  form.append(submit);
  panel.append(title,campaignLabel,status,form,refresh);pane.append(panel);
  let scope=null,active=null,openCampaign=null,openedEdit=null,revision=0,busy=false,closed=false;
  // Only the three numerical fields, and only one exact report per app session.
  // In particular never retain notes, linked customer inputs, or auth material.
  let unsentCounts=null;
  const draftHint=el("p");draftHint.hidden=true;draftHint.dataset.reportCountsRestored="";
  form.prepend(draftHint);
  const visible=()=>!dashboard.hidden&&!dashboard.classList.contains("hidden")&&pane.classList.contains("on")&&doc.body?.dataset?.preview!=="1";
  const current=ticket=>!closed&&ticket===revision&&visible()&&panel.open&&scope?.isCurrent();
  function countValues(){return Object.fromEntries(counts.map(({key,input})=>[key,input.valueAsNumber]));}
  function showTotal(){
    const n=Object.values(countValues()).reduce((sum,value)=>sum+value,openedEdit?.with_them??linked?.size()??0);
    total.textContent=tr("إجمالي الرسائل: ","Total messages: ")+(Number.isSafeInteger(n)?n:"—");
  }
  function draftKey(){
    if(!scope||!openCampaign)return null;
    return [scope.employeeId,scope.companyId,openCampaign.date,openCampaign.id,
      openedEdit?.report_id??"",openedEdit?.revision??""].join(":");
  }
  function restoreCounts(){
    if(!unsentCounts)return;
    if(unsentCounts.key!==draftKey()){unsentCounts=null;return;}
    for(const {key,input} of counts)input.value=unsentCounts.values[key];
    draftHint.textContent=tr("رجّعنا الأعداد اللي ما اتبعتتش. الملاحظات وبيانات العملاء مش محفوظة.","Unsaved counts restored. Notes and customer details weren’t saved.");
    draftHint.hidden=false;showTotal();
  }
  function clear(){
    draftHint.hidden=true;draftHint.textContent="";
    revision++;openCampaign=openedEdit=null;busy=false;form.hidden=true;notes.value="";
    lockedCount.textContent="";lockedCount.hidden=true;submit.textContent=tr("راجع وأرسل","Review and submit");
    for(const {input} of counts)input.value="0";
    linked?.clear();
    showTotal();campaignLabel.textContent="";status.textContent="";refresh.disabled=submit.disabled=false;
  }
  function sync(){
    if(closed)return;
    const snap=provider.getSnapshot(),next=snap.company?.active;
    const verifiedRoute=resolveTenantDashboardRoute(snap,snap.userId);
    if(unsentCounts&&(verifiedRoute?.shell!=="employee"||snap.userId!==unsentCounts.employeeId||
      verifiedRoute.companyId!==unsentCounts.companyId||day()!==unsentCounts.date))unsentCounts=null;
    const route=visible()?verifiedRoute:null;
    if(route?.shell!=="employee"||next!==active){
      panel.open=false;clear();scope=null;active=null;
      if(route?.shell==="employee"){
        try{scope=captureCompanyAttendanceScope(provider,snap.userId);active=next;}catch{ /* Remain closed. */ }
      }
    }
    panel.hidden=!scope||!visible();
  }
  async function session(still,employeeId){
    const {data,error}=await supabase.auth.getSession();
    if(!still())return null;
    const session=data?.session;
    if(error||session?.user?.id!==employeeId||session.user.is_anonymous===true||
      typeof session.access_token!=="string"||!session.access_token)throw new Error("Verify employee session.");
    return session.access_token;
  }
  async function reportModule(still,captured,token){
    const snapshot=provider.getSnapshot(), selected=snapshot.company?.active;
    const company=selected?.company, actor=selected?.actor;
    if(!still()||!token||snapshot.authStatus!=="authenticated"||company?.id!==captured.companyId||
      actor?.user_id!==captured.employeeId||actor.company_id!==captured.companyId||actor.role!=="member"||
      typeof company.slug!=="string"||!company.slug.trim())return null;
    // Match the locked SQL rule for the explicitly verified legacy workspace.
    if(company.slug==="el-lithy-group")return true;
    try{
      const {data,error}=await supabase.from("company_enabled_modules").select("company_id,module_key,enabled")
        .eq("company_id",captured.companyId).eq("module_key","reports").limit(2);
      if(!still()||provider.getSnapshot().company?.active!==selected||
        await session(still,captured.employeeId)!==token||!still())return null;
      if(error||!Array.isArray(data)||data.length>1)return null;
      if(!data.length)return false;
      const row=data[0];
      return row?.company_id===captured.companyId&&row.module_key==="reports"&&typeof row.enabled==="boolean"
        ?row.enabled:null;
    }catch{return null;}
  }
  function showModuleBlocked(enabled){
    unsentCounts=null;clear();
    status.textContent=enabled===false?
      tr("التقارير مقفولة في الشركة دي. تقدر تشوف التقارير القديمة.","Reporting is turned off for this company. You can still view past reports."):
      tr("مقدرناش نتأكد إن التقارير مفعّلة. حدّث التقرير وحاول تاني.","Could not verify reporting is enabled. Refresh and try again.");
  }
  async function load(notice=""){
    if(!current(revision)||busy)return;
    clear();const ticket=revision,captured=scope,date=day();
    const still=()=>current(ticket)&&scope===captured&&day()===date;
    busy=true;refresh.disabled=true;status.textContent=tr("جارٍ مراجعة تقرير اليوم…","Checking today’s report…");
    try{
      const token=await session(still,captured.employeeId);
      if(!token||!still())return;
      if(!notice){
        const permitted=await reportModule(still,captured,token);
        if(!still())return;
        if(permitted!==true){showModuleBlocked(permitted);return;}
      }
      const info=await loadCompanyEmployeeReports({supabase,contextProvider:provider,employeeId:captured.employeeId,today:date});
      if(!still()||!info?.isCurrent()||!await session(still,captured.employeeId)||!still())return;
      if(unsentCounts?.date!==date)unsentCounts=null;
      if(notice){status.textContent=notice;return;}
      if(editEnabled===true&&info.required&&info.todayReport){
        const token=await session(still,captured.employeeId);
        if(!token||!still())return;
        const existing=await loadCompanySameDayEdit({supabase,scope:captured,current:still,token,date});
        if(!await session(still,captured.employeeId)||!still())return;
        if(!existing||existing.report_id!==info.todayReport.id||existing.campaign_id!==info.todayReport.campaign_id){
          unsentCounts=null;status.textContent=tr("تعديل التقرير ده مش متاح.","This report cannot be edited.");return;
        }
        openedEdit=existing;
        openCampaign={id:existing.campaign_id,name:info.todayReport.campaign_title_snapshot||tr("حملة التقرير","Report campaign"),date};
        campaignLabel.textContent=tr("الحملة: ","Campaign: ")+openCampaign.name+" · "+date;
        for(const {key,input} of counts)input.value=String(existing[key]);
        notes.value=existing.notes??"";
        lockedCount.textContent=tr("عملاء التقرير (بدون تعديل): ","Linked customers (read only): ")+existing.with_them;
        lockedCount.hidden=false;showTotal();
        status.textContent=tr("عدّل الأعداد والملاحظات فقط.","Edit counts and notes only.");
        submit.textContent=tr("راجع واحفظ التعديل","Review and save changes");restoreCounts();form.hidden=false;return;
      }
      if(enabled!==true||!info.required||info.todayReport||!ID.test(info.campaign?.id??"")||!info.campaign.title?.trim()){
        unsentCounts=null;
        status.textContent=!info.required?tr("التقرير مش مطلوب.","Report not required."):
          info.todayReport?tr("تقرير اليوم متسجل بالفعل.","Today’s report was already recorded."):
          tr("مفيش حملة مفتوحة ممكن تبعت عليها.","No verified open campaign for submission.");
        return;
      }
      openCampaign={id:info.campaign.id,name:info.campaign.title.trim().slice(0,120),date};
      campaignLabel.textContent=tr("الحملة: ","Campaign: ")+openCampaign.name+" · "+date;
      let applications=null;
      if(linked){
        try{
          const token=await session(still,captured.employeeId);
          if(!token||!still())return;
          applications=await loadCompanyReportCatalog({supabase,scope:captured,current:still,token});
          if(!await session(still,captured.employeeId)||!still())return;
        }catch{if(!still())return;}
      }
      if(applications?.length){linked.enable(applications);status.textContent=tr("أضف العملاء لو موجودين.","Add linked customers if applicable.");}
      else status.textContent=tr("النموذج متاح للتقارير من غير عملاء مرتبطين.","This form is available for reports without linked customers.");
      restoreCounts();
      form.hidden=false;
    }catch{if(still())status.textContent=tr("مقدرناش نحمّل تقرير اليوم. حدّث التقرير.","Could not load today’s report. Refresh and try again.");}
    finally{if(current(ticket)){busy=false;refresh.disabled=false;}}
  }
  async function send(){
    if(!current(revision)||busy||form.hidden||!openCampaign)return;
    if(openCampaign.date!==day()){
      unsentCounts=null;clear();status.textContent=tr("التاريخ اتغيّر. حدّث التقرير.","The date changed. Refresh the report.");return;
    }
    const captured=scope,chosen=openCampaign,editable=openedEdit,ticket=revision;
    const still=()=>current(ticket)&&scope===captured&&openCampaign===chosen&&day()===chosen.date;
    const values=countValues(),customers=editable?[]:(linked?.read()??(linked?null:[]));
    if(!customers){
      status.textContent=tr("راجع بيانات العملاء والأبلكيشنات المعتمدة قبل الإرسال.","Review customer details and approved applications before submitting.");
      return;
    }
    const withThem=editable?.with_them??customers.length;
    const n=Object.values(values).reduce((sum,value)=>sum+value,withThem);
    let report;
    try{report={...checkCompanyEmployeeReportCounts({...values,total_messages:n,with_them:withThem}),
      campaign_id:chosen.id,report_date:chosen.date,notes:notes.value.trim()||null,...(customers.length?{customers}:{})};}
    catch{status.textContent=tr("اكتب أعداد صحيحة وإجمالي أكبر من صفر.","Enter whole numbers with a positive total.");return;}
    const name=active?.company?.name??"";
    const detail=[name,chosen.name,chosen.date,tr("الإجمالي: ","Total: ")+n,tr("العملاء: ","Customers: ")+withThem].join(" · ");
    const intent=editable?tr("تأكيد تعديل: ","Confirm report edit: "):tr("تأكيد إرسال: ","Confirm report submission: ");
    if(!windowRef.confirm(intent+detail)||!still())return;
    unsentCounts=null;draftHint.hidden=true;
    busy=true;submit.disabled=refresh.disabled=true;linked?.setBusy(true);
    status.textContent=editable?tr("جارٍ حفظ التعديل…","Saving report changes…"):tr("جارٍ إرسال التقرير…","Submitting report…");
    try{
      const token=await session(still,captured.employeeId);
      if(!token||!still())return;
      const permitted=await reportModule(still,captured,token);
      if(!still())return;
      if(permitted!==true){showModuleBlocked(permitted);return;}
      const options={supabase,scope:captured,current:still,token};
      const receipt=editable?await updateCompanySameDayEdit({...options,date:chosen.date,opened:editable,counts:report,notes:report.notes}):
        await submitCompanyInitialReport({...options,report});
      if(!receipt||!still()||!await session(still,captured.employeeId)||!still())return;
      clear();
      void windowRef.Emp?.renderReport?.();
      await load(editable?tr("تم تعديل تقرير اليوم.","Today’s report was updated."):tr("تم إرسال تقرير اليوم.","Today’s report was submitted."));
    }catch{
      if(!still())return;
      clear();status.textContent=editable?tr("مقدرناش نأكد التعديل. حدّث التقرير قبل أي محاولة.","Edit unconfirmed. Refresh the report before trying again."):
        tr("مقدرناش نأكد الإرسال. حدّث التقرير قبل أي محاولة.","Submission unconfirmed. Refresh the report before trying again.");
    }finally{
      if(current(ticket)){
        busy=false;submit.disabled=refresh.disabled=false;linked?.setBusy(false);
        if(day()!==chosen.date){clear();status.textContent=tr("التاريخ اتغيّر. حدّث التقرير.","The date changed. Refresh the report.");}
      }
    }
  }
  panel.addEventListener("toggle",()=>panel.open?void load():clear());
  form.addEventListener("submit",event=>{event.preventDefault();void send();});
  form.addEventListener("input",event=>{
    showTotal();
    if(busy||!current(revision)||form.hidden||!openCampaign||day()!==openCampaign.date||
      !counts.some(({input})=>event.target===input))return;
    const values=Object.fromEntries(counts.map(({key,input})=>[key,input.value]));
    if(!Object.values(values).every(value=>/^\d{1,10}$/.test(value)&&Number(value)<=2147483647)){unsentCounts=null;return;}
    unsentCounts={key:draftKey(),employeeId:scope.employeeId,companyId:scope.companyId,date:openCampaign.date,values};
  });
  refresh.addEventListener("click",()=>void load());
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(pane,{attributes:true,attributeFilter:["class"]});
  observer?.observe(dashboard,{attributes:true,attributeFilter:["class","hidden"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  sync();
  return Object.freeze({destroy(){closed=true;unsentCounts=null;clear();observer?.disconnect();panel.remove();
    windowRef.removeEventListener("teamhub:company-context-change",sync);}});
}
