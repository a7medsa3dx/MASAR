import {captureCompanyAttendanceScope,loadCompanyAttendanceHistoryCalendar,usesCompanyAttendanceWorkDate} from "./company-attendance-client.mjs";
import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";

const LIMIT=10;
const EVENT="teamhub:company-context-change";
const CAIRO="Africa/Cairo";
const validDay=value=>typeof value==="string"&&/^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)&&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const cairoToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:CAIRO,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const timestamp=value=>value==null||typeof value==="string"&&/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value));

export async function loadCompanyEmployeeAttendanceHistory({provider,supabase,employeeId,month,today,before=null,current=()=>true}){
  if(typeof month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!validDay(today))throw new Error("Invalid attendance month.");
  const first=month+"-01", last=new Date(first+"T00:00:00Z");
  if(!validDay(first)||first>today)throw new Error("Invalid attendance month.");
  last.setUTCMonth(last.getUTCMonth()+1,0);
  const end=[today,last.toISOString().slice(0,10)].sort()[0];
  if(before!==null&&(!validDay(before)||before<first||before>end))throw new Error("Invalid attendance history cursor.");
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const isCurrent=()=>{
    const route=resolveTenantDashboardRoute(provider.getSnapshot(),employeeId);
    return current()&&scope.isCurrent()&&route?.shell==="employee"&&route.companyId===scope.companyId;
  };
  if(!isCurrent())return null;
  let q=supabase.from("attendance")
    .select("company_id,employee_id,work_date,attendance_type,check_in,check_out,break_start,break_end")
    .eq("company_id",scope.companyId).eq("employee_id",scope.employeeId)
    .gte("work_date",first).lte("work_date",end);
  if(before!==null)q=q.lt("work_date",before);
  const {data,error}=await q.order("work_date",{ascending:false}).limit(LIMIT+1);
  if(!isCurrent())return null;
  if(error)throw error;
  if(!Array.isArray(data)||data.length>LIMIT+1)throw new Error("Invalid attendance history response.");
  let upper=before;
  const entries=data.map(row=>{
    if(row?.company_id!==scope.companyId||row.employee_id!==employeeId||!validDay(row.work_date)||
      row.work_date<first||row.work_date>end||(upper!==null&&row.work_date>=upper)||
      ![row.check_in,row.check_out,row.break_start,row.break_end].every(timestamp))throw new Error("Attendance history does not match this employee and period.");
    upper=row.work_date;
    return {day:row.work_date,offsite:row.attendance_type==="offsite",inAt:row.check_in??null,
      outAt:row.check_out??null,breakAt:row.break_start??null,returnAt:row.break_end??null};
  });
  return {rows:entries.slice(0,LIMIT),next:entries.length>LIMIT?entries[LIMIT-1].day:null,isCurrent};
}

export function installCompanyEmployeeAttendanceHistory({windowRef=globalThis.window,provider,supabase,
  enabled=()=>windowRef?.TEAMHUB_COMPANY_EMPLOYEE_ATTENDANCE_HISTORY_ENABLED===true}={}){
  if(!enabled()||provider?.enabled!==true||!supabase?.auth?.getSession)return null;
  const companyCalendar=usesCompanyAttendanceWorkDate(windowRef);
  const doc=windowRef.document,dash=doc?.getElementById("employeeDashboardSection");
  const pane=dash?.querySelector('.emp-tab[data-tab="today"]');
  if(!pane)return null;
  const build=tag=>doc.createElement(tag);
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?en:ar;
  const panel=build("details"),summary=build("summary"),company=build("p"),label=build("label"),labelText=build("span"),month=build("input"),
    refresh=build("button"),newer=build("button"),older=build("button"),status=build("p"),list=build("ul");
  month.type="month";month.placeholder="YYYY-MM";label.append(labelText,month);
  for(const b of [refresh,newer,older]){b.type="button";b.className="btn sec";}
  panel.className="card";panel.dataset.companyEmployeeAttendanceHistory="";panel.style.gridColumn="1/-1";
  status.setAttribute("role","status");
  panel.append(summary,company,label,refresh,status,list,newer,older);pane.append(panel);
  let selected=null,revision=0,dead=false,trail=[null],next=null;
  const visible=()=>enabled()&&!dash.hidden&&!dash.classList.contains("hidden")&&pane.classList.contains("on")&&doc.body?.dataset?.preview!=="1";
  function selection(){
    const s=provider.getSnapshot(),id=windowRef.APP?.profile?.id;
    if(visible()&&resolveTenantDashboardRoute(s,id)?.shell==="employee")return {id,active:s.company.active};
    return null;
  }
  function clear(){
    ++revision;trail=[null];next=null;list.replaceChildren();status.textContent="";newer.hidden=older.hidden=true;refresh.disabled=false;
  }
  function sync(){
    if(dead)return;
    const picked=selection();
    if(!picked||picked.active!==selected?.active||picked.id!==selected?.id){
      selected=picked;panel.open=false;clear();
      month.max=companyCalendar?"":cairoToday().slice(0,7);month.value=month.max;
    }
    panel.hidden=!selected;
    summary.textContent=tr("سجل حضوري","My attendance history");
    company.textContent=selected?tr("الشركة: ","Workspace: ")+selected.active.company.name:"";
    labelText.textContent=tr("شهر الحضور ","Attendance month ");
    refresh.textContent=tr("اعرض السجل","Load history");newer.textContent=tr("أيام أحدث","Newer days");older.textContent=tr("أيام أقدم","Older days");
  }
  async function load(wanted=[null]){
    const chosen=selected,ticket=++revision;
    let m=month.value;
    const current=()=>!dead&&panel.open&&revision===ticket&&month.value===m&&chosen?.active===selection()?.active&&
      chosen?.id===selection()?.id&&!!chosen;
    if(!current())return;
    refresh.disabled=true;newer.hidden=older.hidden=true;list.replaceChildren();
    status.textContent=tr("جارٍ تحميل السجل…","Loading attendance…");
    const auth=async()=>{
      const {data,error}=await supabase.auth.getSession();
      if(!current())return false;
      if(error||data?.session?.user?.id!==chosen.id||data.session.user.is_anonymous===true)throw new Error("Sign in again.");
      if(!companyCalendar)return true;
      const token=data.session.access_token;
      if(typeof token!=="string"||!token.trim())throw new Error("Sign in again.");
      return token;
    };
    try{
      const session=await auth();
      if(!session||!current())return;
      let today,timeZone=CAIRO;
      if(companyCalendar){
        const scope=captureCompanyAttendanceScope(provider,chosen.id);
        const calendar=await loadCompanyAttendanceHistoryCalendar({supabase,scope});
        if(!current()||!scope.isCurrent())return;
        if(!calendar||await auth()!==session)throw new Error("Attendance calendar changed. Retry.");
        if(!current())return;
        today=calendar.workDate;timeZone=calendar.timeZone;
        month.max=today.slice(0,7);
        if(!m){m=month.max;month.value=m;}
      }else today=cairoToday();
      const result=await loadCompanyEmployeeAttendanceHistory({provider,supabase,employeeId:chosen.id,month:m,today,before:wanted.at(-1),current});
      if(!result?.isCurrent()||await auth()!==session||!current())return;
      const time=new Intl.DateTimeFormat(tr("ar-EG","en-GB"),{timeZone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
      const format=(stamp,label)=>stamp?label+" "+time.format(new Date(stamp)):"";
      for(const row of result.rows){
        const li=build("li");
        li.textContent=[row.day,row.offsite?tr("مأمورية","Offsite"):"",format(row.inAt,tr("دخول","In")),
          format(row.breakAt,tr("بداية الراحة","Break")),format(row.returnAt,tr("نهاية الراحة","Return")),
          format(row.outAt,tr("انصراف","Out"))].filter(Boolean).join(" · ");
        list.append(li);
      }
      status.textContent=result.rows.length?(companyCalendar?tr("التوقيت المعروض: ","Displayed time zone: ")+timeZone:
        tr("الأوقات بتوقيت القاهرة.","Times are in Cairo time.")):
        tr("مفيش حضور مسجل في الفترة دي.","No attendance recorded for this period.");
      trail=wanted;next=result.next;newer.hidden=trail.length<2;older.hidden=!next;
    }catch{
      if(current()){
        status.textContent=tr("مقدرناش نعرض السجل. راجع الشهر وحاول تاني.","Could not load attendance. Check the month and try again.");
        trail=[null];next=null;
      }
    }finally{if(current())refresh.disabled=false;}
  }
  panel.addEventListener("toggle",()=>panel.open?void load():clear());
  month.addEventListener("input",clear);
  refresh.onclick=()=>{if(!refresh.disabled)void load();};
  newer.onclick=()=>{if(!newer.hidden&&!refresh.disabled)void load(trail.slice(0,-1));};
  older.onclick=()=>{if(!older.hidden&&!refresh.disabled&&next)void load([...trail,next]);};
  const watch=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  watch?.observe(dash,{attributes:true,attributeFilter:["class","hidden"]});
  watch?.observe(pane,{attributes:true,attributeFilter:["class"]});
  if(doc.body)watch?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  watch?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(EVENT,sync);sync();
  return Object.freeze({destroy(){dead=true;clear();watch?.disconnect();panel.remove();windowRef.removeEventListener(EVENT,sync);}});
}
