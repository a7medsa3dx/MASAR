import { captureCompanyAttendanceScope, loadCompanyAttendanceStatus, usesCompanyAttendanceWorkDate, companyPriorShiftReviewMessage } from "./company-attendance-client.mjs";
import { resolveTenantDashboardRoute } from "./company-dashboard-entry.mjs";

const cairoDate=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

export async function checkCompanyOffsiteAvailability({supabase,scope,workDate}){
  if(!scope.isCurrent()||!/^\d{4}-\d{2}-\d{2}$/.test(workDate))return false;
  const {data,error}=await supabase.functions.invoke("employee-attendance",{body:{action:"status",company_id:scope.companyId}});
  return !error&&scope.isCurrent()&&data?.success===true&&data.company_id===scope.companyId&&
    data.work_date===workDate&&data.offsite_check_in_available===true;
}

export function installCompanyOffsiteAttendance({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_OFFSITE_ATTENDANCE_ENABLED===true}={}){
  const calendar=usesCompanyAttendanceWorkDate(windowRef);
  if((enabled!==true&&!calendar)||provider?.enabled!==true||typeof supabase?.functions?.invoke!=="function")return null;
  const doc=windowRef.document,dashboard=doc?.getElementById("employeeDashboardSection"),button=doc?.getElementById("offsiteCheckInButton");
  const today=dashboard?.querySelector('.emp-tab[data-tab="today"]');
  if(!dashboard||!button||!today)return null;
  const checkIn=doc.getElementById("checkInButton");
  const review=calendar?doc.createElement("p"):null;
  if(review){
    review.dataset.companyPriorShiftReview="";review.setAttribute("role","status");review.hidden=true;
    checkIn?.parentElement?.insertAdjacentElement("afterend",review);
  }
  let pending=null,last=null,closed=false,ownsDisabled=false;
  const setReview=blocked=>{
    if(!review)return;
    review.hidden=!blocked;
    review.textContent=blocked?companyPriorShiftReviewMessage(windowRef.getAppLocale?.()??doc.documentElement.lang):"";
    if(!checkIn)return;
    if(blocked&&!checkIn.disabled){ownsDisabled=true;checkIn.disabled=true;}
    if(!blocked&&ownsDisabled){ownsDisabled=false;checkIn.disabled=false;}
  };
  const setVisible=show=>{button.style.display=show?"block":"none";};
  const isVisible=()=>!dashboard.hidden&&!dashboard.classList.contains("hidden")&&today.classList.contains("on")&&
    doc.body?.dataset?.preview!=="1"&&doc.visibilityState!=="hidden";
  async function sync(){
    if(closed)return;
    const snapshot=provider.getSnapshot(),id=snapshot.userId,active=snapshot.company?.active;
    if(!isVisible()||resolveTenantDashboardRoute(snapshot,id)?.shell!=="employee"){
      last=pending=null;setVisible(false);setReview(false);return;
    }
    const useServerDate=usesCompanyAttendanceWorkDate(windowRef);
    const date=useServerDate?null:cairoDate();
    if(pending?.active===active&&pending.date===date)return;
    if(last?.active===active&&last.date===date&&Date.now()-last.time<3000)return;
    setVisible(false);
    if(last?.active!==active||!useServerDate)setReview(false);
    const current={active,date};pending=current;
    try{
      const scope=captureCompanyAttendanceScope(provider,id);
      const status=useServerDate?await loadCompanyAttendanceStatus({supabase,scope}):null;
      const allowed=useServerDate ? status?.offsiteAvailable===true
        : enabled===true&&await checkCompanyOffsiteAvailability({supabase,scope,workDate:date});
      if(pending!==current||closed||!isVisible()||!scope.isCurrent()||(!useServerDate&&cairoDate()!==date))return;
      if(useServerDate&&!status){setReview(false);return;}
      last={active,date,time:Date.now()};
      setReview(status?.priorShiftReview===true);
      setVisible(enabled===true&&allowed&&!button.disabled);
    }catch{if(pending===current){setVisible(false);setReview(false);}}
    finally{if(pending===current)pending=null;}
  }
  const click=()=>{setVisible(false);last=pending=null;};
  const status=doc.getElementById("attendanceStatus");
  const afterStatus=()=>{
    const message=status?.textContent?.trim();
    if(message?.startsWith("✅"))click();
    if(message?.startsWith("❌"))void sync();
  };
  setVisible(false);
  windowRef.addEventListener("teamhub:company-context-change",sync);
  windowRef.addEventListener("focus",sync);
  doc.addEventListener("visibilitychange",sync);
  button.addEventListener("click",click);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(dashboard,{attributes:true,attributeFilter:["class","hidden"]});
  observer?.observe(today,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  const actionObserver=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(afterStatus):null;
  if(status)actionObserver?.observe(status,{childList:true,characterData:true,subtree:true});
  void sync();
  return Object.freeze({destroy(){
    closed=true;pending=last=null;setVisible(false);setReview(false);review?.remove();observer?.disconnect();actionObserver?.disconnect();
    windowRef.removeEventListener("teamhub:company-context-change",sync);windowRef.removeEventListener("focus",sync);
    doc.removeEventListener("visibilitychange",sync);button.removeEventListener("click",click);
  }});
}
