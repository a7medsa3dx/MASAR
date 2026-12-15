import {captureCompanyAdminScope,loadCompanyAttendanceReport} from "./company-attendance-report-client.mjs";
import {loadCompanyMemberAdminRoster} from "./company-member-admin-directory-client.mjs";
import {readCompanyWorkSchedule} from "./company-work-schedule.mjs";
import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";

const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE=30;
const clean=(value,max)=>typeof value==="string"?value.trim().slice(0,max):"";
const CAIRO="Africa/Cairo";
const namedZone=value=>typeof value==="string"&&/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(value);
// No fallback to a browser or Cairo date for unconfirmed company settings.
function managerAttendanceCalendar(provider,snapshot){
  const schedule=readCompanyWorkSchedule(provider,snapshot.userId);
  const slug=snapshot.company?.active?.company?.slug;
  if(!schedule||typeof slug!=="string"||!slug.trim())return null;
  if(slug==="el-lithy-group")return CAIRO;
  return namedZone(schedule.zone)?schedule.zone:null;
}
const zonedDate=(timeZone,now=new Date())=>new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
const dateValid=value=>typeof value==="string"&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;

export function projectManagerOpenShiftReview(data,companyId){
  if(data?.company_id!==companyId||!dateValid(data.work_date))return null;
  const valid=(n,capped)=>Number.isInteger(n)&&n>=0&&n<=500&&typeof capped==="boolean"&&(!capped||n===500);
  if(!valid(data.earlier_open,data.earlier_capped)||!valid(data.unresolved_open,data.unresolved_capped))return null;
  return Object.freeze({workDate:data.work_date,earlier:data.earlier_open,unresolved:data.unresolved_open,
    earlierCapped:data.earlier_capped,unresolvedCapped:data.unresolved_capped});
}

export function projectManagerCompanyAttendance({employees,records,daysOff}){
  const attendance=new Map(),leaves=new Set(),seen=new Set();
  for(const row of records){
    if(!ID.test(row?.employee_id??"")||attendance.has(row.employee_id))throw new Error("Invalid attendance record.");
    attendance.set(row.employee_id,row);
  }
  for(const row of daysOff){
    if(!ID.test(row?.employee_id??""))throw new Error("Invalid leave record.");
    leaves.add(row.employee_id);
  }
  return employees.flatMap(employee=>{
    if(!ID.test(employee?.id??"")||seen.has(employee.id)||typeof employee.active!=="boolean")throw new Error("Invalid staff record.");
    seen.add(employee.id);
    const record=attendance.get(employee.id),hours=value=>typeof value==="string"&&
      /^\d{4}-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value))?value:null;
    const arrival=hours(record?.check_in),departure=hours(record?.check_out),
      rest=hours(record?.break_start),returned=hours(record?.break_end);
    const state=departure?"checked_out":rest&&!returned?"on_break":arrival?
      (record?.attendance_type==="offsite"?"offsite":"present"):leaves.has(employee.id)?"leave":"no_record";
    // Current workspace suspension must not erase attendance already recorded
    // for the selected date, or count suspended staff as missing today.
    if(!employee.active&&state==="no_record")return [];
    return [{name:clean(employee.full_name,120)||clean(employee.employee_code,32),state,arrival,departure,suspended:!employee.active,
      late:arrival&&Number.isInteger(record?.late_minutes)&&record.late_minutes>0?record.late_minutes:0}];
  });
}

export function buildCompanyAttendanceCsv({rows,day,company,labels,headers,yes,no,timeZone=CAIRO}){
  if(!dateValid(day))throw new Error("Invalid attendance export date.");
  const escape=value=>{
    const text=String(value??"").replace(/[\u0000-\u001f\u007f-\u009f]/g," ");
    const safe=/^[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+@-]/u.test(text)?"'"+text:text;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const fmt=new Intl.DateTimeFormat("sv-SE",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const time=value=>value?fmt.format(new Date(value)):"";
  const body=rows.map(row=>[company,day,row.name,labels[row.state],time(row.arrival),time(row.departure),row.late,row.suspended?yes:no]);
  return "\uFEFF"+[headers,...body].map(row=>row.map(escape).join(",")).join("\r\n")+"\r\n";
}

export function installCompanyManagerAttendance({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_MANAGER_ATTENDANCE_ENABLED===true,
  canExport=()=>windowRef?.TEAMHUB_COMPANY_ATTENDANCE_EXPORT_ENABLED===true,
  companyCalendarEnabled=windowRef?.TEAMHUB_COMPANY_MANAGER_ATTENDANCE_CALENDAR_ENABLED===true,
  openShiftReviewEnabled=windowRef?.TEAMHUB_COMPANY_MANAGER_OPEN_SHIFT_REVIEW_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true||!supabase?.auth?.getSession)return null;
  const doc=windowRef.document,section=doc?.getElementById("dashboardSection");
  if(!section)return null;
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?en:ar;
  const build=(tag)=>doc.createElement(tag);
  const panel=build("details"),title=build("summary"),workspace=build("p"),status=build("p"),items=build("ul");
  const label=build("label"),date=build("input"),submit=build("button"),previous=build("button"),next=build("button");
  const download=build("button"),exportStatus=build("p");
  exportStatus.setAttribute("role","status");download.hidden=true;
  date.type="date";date.value=companyCalendarEnabled?"":zonedDate(CAIRO);
  [submit,previous,next,download].forEach(button=>{button.type="button";button.className="btn sec";});
  label.append(tr("تاريخ الحضور ","Attendance date "),date);
  status.setAttribute("role","status");panel.className="card";panel.setAttribute("data-company-manager-attendance","");
  const reviewEnabled=companyCalendarEnabled&&openShiftReviewEnabled;
  const review=nullOrReview();
  function nullOrReview(){
    if(!reviewEnabled)return null;
    const card=build("section"),heading=build("h3"),state=build("p"),list=build("ul"),refresh=build("button");
    card.dataset.companyManagerOpenShiftReview="";card.hidden=true;refresh.type="button";refresh.className="btn sec";
    state.setAttribute("role","status");
    card.append(heading,state,list,refresh);
    return {card,heading,state,list,refresh};
  }
  panel.append(title,workspace,...(review?[review.card]:[]),label,submit,status,items,previous,next,download,exportStatus);section.append(panel);
  let scope=null,version=0,reviewVersion=0,page=0,displayed=[],closed=false,loadedDay=null;
  const visible=()=>!section.hidden&&!section.classList.contains("hidden")&&doc.body?.dataset?.preview!=="1";
  function clear(){
    version++;page=0;displayed=[];loadedDay=null;items.replaceChildren();previous.hidden=next.hidden=download.hidden=true;
    status.textContent=exportStatus.textContent="";submit.disabled=download.disabled=false;
  }
  function sync(){
    if(closed)return;
    if(!visible()||!managerCurrent(scope)){
      scope=null;panel.open=false;clear();clearReview();date.value=companyCalendarEnabled?"":zonedDate(CAIRO);
      if(visible()){
        const snapshot=provider.getSnapshot(),route=resolveTenantDashboardRoute(snapshot,snapshot.userId);
        if(route?.shell==="manager")try{
          const secure=captureCompanyAdminScope(provider);
          const zone=companyCalendarEnabled?managerAttendanceCalendar(provider,snapshot):CAIRO;
          if(secure.isCurrent()){
            scope={secure,userId:snapshot.userId,name:clean(snapshot.company?.active?.company?.name,120),zone,
              legacy:snapshot.company?.active?.company?.slug==="el-lithy-group"};
            if(zone&&companyCalendarEnabled)date.value=zonedDate(zone);
          }
        }catch{ /* Keep closed. */ }
      }
    }
    panel.hidden=!scope||!visible();
    title.textContent=tr("تقرير الحضور اليومي","Daily attendance report");
    workspace.textContent=scope?tr("الشركة: ","Workspace: ")+scope.name:"";
    if(scope&&companyCalendarEnabled)workspace.textContent+=scope.zone
      ? tr(" · التوقيت: "," · Time zone: ")+scope.zone
      : tr(" · توقيت الشركة مش متأكد. اختار يوم العمل؛ الأوقات معروضة بـ UTC."," · Company time zone unconfirmed. Choose the work date; times shown in UTC.");
    download.textContent=tr("نزّل الحضور CSV","Download attendance CSV");
    submit.textContent=tr("اعرض التقرير","Load report");previous.textContent=tr("السابق","Previous");next.textContent=tr("التالي","Next");
  }
  function clearReview(){
    reviewVersion++;
    if(!review)return;
    review.card.hidden=true;review.state.textContent="";review.list.replaceChildren();
    review.refresh.disabled=false;
  }
  async function loadReview(){
    if(!review||closed||!managerCurrent(scope)||!visible()||!panel.open||scope.legacy||!scope.zone||review.refresh.disabled)return;
    const ticket=++reviewVersion,captured=scope;
    const current=()=>!closed&&ticket===reviewVersion&&scope===captured&&managerCurrent(captured)&&visible()&&panel.open;
    const readToken=async()=>{
      const {data,error}=await supabase.auth.getSession();
      const session=data?.session;
      return !error&&current()&&session?.user?.id===captured.userId&&session.user.is_anonymous!==true&&
        typeof session.access_token==="string"&&session.access_token.trim()?session.access_token:null;
    };
    review.heading.textContent=tr("الورديات اللي محتاجة مراجعة","Shifts needing review");
    review.refresh.textContent=tr("حدّث الأعداد الحالية","Refresh current counts");
    review.card.hidden=false;review.list.replaceChildren();review.refresh.disabled=true;
    review.state.textContent=tr("جارٍ التحقق من الورديات…","Checking open shifts…");
    const unavailable=()=>{if(current())review.state.textContent=tr("أعداد الورديات مش متاحة دلوقتي.","Open-shift counts are unavailable.");};
    try{
      const token=await readToken();
      if(!token||!current()){unavailable();return;}
      const {data,error}=await supabase.functions.invoke("company-manager-open-shift-review",{
        headers:{Authorization:"Bearer "+token},body:{company_id:captured.secure.companyId},
      });
      if(!current())return;
      if(await readToken()!==token||!current()){unavailable();return;}
      const result=error?null:projectManagerOpenShiftReview(data,captured.secure.companyId);
      if(!result){unavailable();return;}
      review.state.textContent=tr("يوم العمل الحالي: ","Current work date: ")+result.workDate+
        tr(" · مستقل عن تاريخ التقرير المعروض."," · Independent of the selected report date.");
      const value=(n,capped)=>capped?tr("أكتر من ٥٠٠","More than 500"):String(n);
      const first=build("li"),second=build("li");
      first.textContent=tr("مفتوحة من أيام سابقة: ","Open from earlier dates: ")+value(result.earlier,result.earlierCapped);
      second.textContent=tr("تاريخها محتاج مراجعة: ","Unresolved dates: ")+value(result.unresolved,result.unresolvedCapped);
      review.list.replaceChildren(first,second);
    }catch{unavailable();}
    finally{if(current())review.refresh.disabled=false;}
  }
  const stateLabels=()=>({
      checked_out:tr("انصرف","Checked out"),on_break:tr("في راحة","On break"),offsite:tr("مأمورية","Offsite"),
      present:tr("حاضر","Present"),leave:tr("إجازة","Approved leave"),no_record:tr("بدون تسجيل","No record"),
    });
  function render(){
    const labels=stateLabels();
    const fmt=new Intl.DateTimeFormat(tr("ar-EG","en-GB"),{timeZone:scope?.zone??"UTC",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    items.replaceChildren(...displayed.slice(page*PAGE,(page+1)*PAGE).map(row=>{
      const node=build("li");
      node.textContent=[row.name||tr("موظف","Employee"),labels[row.state],
        row.arrival?tr("دخول ","In ")+fmt.format(new Date(row.arrival)):"",
        row.departure?tr("انصراف ","Out ")+fmt.format(new Date(row.departure)):"",
        row.late?tr(`تأخير ${row.late} د`,`${row.late} min late`):"",
        row.suspended?tr("موقوف حاليًا في الشركة","Currently suspended in workspace"):""].filter(Boolean).join(" · ");
      return node;
    }));
    status.textContent=displayed.length?tr(`${displayed.length} موظف`,`${displayed.length} employees`):
      tr("مفيش موظفين لعرضهم في التاريخ ده.","No staff to show for this date.");
    previous.hidden=page===0;next.hidden=(page+1)*PAGE>=displayed.length;
    download.hidden=!canExport()||!displayed.length||loadedDay!==date.value;
  }
  function managerCurrent(captured){
    if(!captured?.secure.isCurrent())return false;
    const route=resolveTenantDashboardRoute(provider.getSnapshot(),captured.userId);
    return route?.shell==="manager"&&route.companyId===captured.secure.companyId;
  }
  async function verifySession(captured,current){
    const {data,error}=await supabase.auth.getSession();
    if(!current())return false;
    if(error||data?.session?.user?.id!==captured.userId||data.session.user.is_anonymous===true)
      throw new Error("Manager session has changed.");
    return true;
  }
  const read=day=>loadCompanyAttendanceReport({supabase,contextProvider:provider,date:day,verifyRowScope:true,
    loadEmployeeChoices:()=>loadCompanyMemberAdminRoster({supabase,contextProvider:provider})});
  async function load(){
    if(closed||!managerCurrent(scope)||!visible()||!panel.open||submit.disabled)return;
    if(!dateValid(date.value)){
      if(companyCalendarEnabled)status.textContent=tr("اختار تاريخ حضور صحيح.","Choose a valid attendance date.");
      return;
    }
    clear();const ticket=version,day=date.value,captured=scope;
    const current=()=>!closed&&ticket===version&&scope===captured&&managerCurrent(captured)&&panel.open&&visible()&&day===date.value;
    submit.disabled=true;status.textContent=tr("جارٍ تحميل التقرير…","Loading report…");
    try{
      if(!await verifySession(captured,current)||!current())return;
      const result=await read(day);
      if(!current()||!result?.isCurrent()||!await verifySession(captured,current)||!current())return;
      displayed=projectManagerCompanyAttendance(result);loadedDay=day;render();
    }catch{if(current())status.textContent=tr("مقدرناش نحمّل تقرير الشركة. جرّب تاني.","Could not load this workspace’s report. Try again.");}
    finally{if(current())submit.disabled=false;}
  }
  download.addEventListener("click",async()=>{
    const day=loadedDay,captured=scope,ticket=version;
    const current=()=>!closed&&ticket===version&&scope===captured&&managerCurrent(captured)&&panel.open&&visible()&&
      day===loadedDay&&day===date.value&&canExport();
    if(!day||download.hidden||download.disabled||!current())return;
    download.disabled=true;exportStatus.textContent=tr("جارٍ التحقق من التقرير…","Verifying the attendance report…");
    try{
      if(!await verifySession(captured,current)||!current())return;
      // Re-read using the current role and the same company/date; never export a stale screen snapshot.
      const result=await read(day);
      if(!current()||!result?.isCurrent()||!await verifySession(captured,current)||!current())return;
      displayed=projectManagerCompanyAttendance(result);page=0;render();
      if(!displayed.length){
        exportStatus.textContent=tr("مفيش بيانات للتصدير في اليوم ده.","No records to export for this date.");return;
      }
      const timeZone=captured.zone??"UTC";
      const zoneLabel=companyCalendarEnabled?timeZone:tr("القاهرة","Cairo");
      const csv=buildCompanyAttendanceCsv({rows:displayed,day,company:captured.name,labels:stateLabels(),yes:tr("نعم","Yes"),no:tr("لا","No"),timeZone,
        headers:tr(["الشركة","التاريخ","الموظف","الحالة",`الدخول (${zoneLabel})`,`الانصراف (${zoneLabel})`,"دقائق التأخير","موقوف حاليًا"],
          ["Workspace","Date","Employee","Status",`In (${zoneLabel})`,`Out (${zoneLabel})`,"Minutes late","Currently suspended"])});
      const url=windowRef.URL.createObjectURL(new windowRef.Blob([csv],{type:"text/csv;charset=utf-8"}));
      const link=build("a");link.href=url;link.download="attendance-"+day+".csv";link.hidden=true;
      panel.append(link);
      try{link.click();}finally{link.remove();windowRef.setTimeout(()=>windowRef.URL.revokeObjectURL(url),1000);}
      exportStatus.textContent=tr("ملف الحضور اتجهّز للتنزيل.","Attendance download started.");
    }catch{
      if(current())exportStatus.textContent=tr("مقدرناش نتحقق من الحضور للتصدير.","Could not verify attendance for export.");
    }finally{if(current())download.disabled=false;}
  });
  panel.addEventListener("toggle",()=>{
    if(panel.open){void load();void loadReview();}
    else{clear();clearReview();}
  });
  review?.refresh.addEventListener("click",()=>void loadReview());
  submit.addEventListener("click",()=>void load());
  date.addEventListener("change",clear);
  previous.addEventListener("click",()=>{if(panel.open&&visible()&&scope?.secure.isCurrent()&&!previous.hidden){page--;render();}});
  next.addEventListener("click",()=>{if(panel.open&&visible()&&scope?.secure.isCurrent()&&!next.hidden){page++;render();}});
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class","hidden"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  windowRef.addEventListener("teamhub:company-context-change",sync);sync();
  return Object.freeze({destroy(){closed=true;clear();clearReview();observer?.disconnect();panel.remove();
    windowRef.removeEventListener("teamhub:company-context-change",sync);}});
}
