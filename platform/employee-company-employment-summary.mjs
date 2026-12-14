import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {sessionFor} from "./employee-company-account-view.mjs";

const EVENT="teamhub:company-context-change";
const day=value=>value===null||(typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value);
const clock=value=>value===null||(typeof value==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value));
const keys=["status","job_title","effective_from","work_start","work_end","break_minutes"];

export async function loadEmployeeEmploymentSummary({supabase,scope,current=()=>true}){
  const still=()=>current()&&scope.isCurrent();
  const session=await sessionFor(supabase,scope.employeeId,still);
  if(!session||!still())return undefined;
  const {data,error}=await supabase.functions.invoke("company-employment-terms",{
    headers:{Authorization:"Bearer "+session.access_token},
    body:{action:"read_own_published_summary",company_id:scope.companyId,employee_id:scope.employeeId}
  });
  if(!await sessionFor(supabase,scope.employeeId,still)||!still())return undefined;
  if(error||data?.success!==true||data.company_id!==scope.companyId||data.employee_id!==scope.employeeId){
    throw new Error("Could not confirm employment summary scope.");
  }
  const item=data.summary;
  if(item===null)return null;
  if(!item||typeof item!=="object"||Object.keys(item).length!==keys.length||
      !keys.every(key=>Object.hasOwn(item,key))||item.status!=="published"||
      !(item.job_title===null||typeof item.job_title==="string"&&item.job_title.length<=250)||
      !day(item.effective_from)||!clock(item.work_start)||!clock(item.work_end)||
      !(item.break_minutes===null||Number.isInteger(item.break_minutes)&&item.break_minutes>=0&&item.break_minutes<=1440)){
    throw new Error("Invalid employment summary.");
  }
  return item;
}

export function installEmployeeEmploymentSummary({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_EMPLOYMENT_SUMMARY_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true||typeof supabase?.auth?.getSession!=="function"||
      typeof supabase?.functions?.invoke!=="function")return null;
  const doc=windowRef.document,section=doc?.getElementById("employeeDashboardSection");
  const tab=section?.querySelector('.emp-tab[data-tab="account"]');
  if(!tab)return null;
  const el=tag=>doc.createElement(tag),panel=el("details"),heading=el("summary"),status=el("p"),facts=el("dl");
  panel.className="card";panel.dataset.employeeEmploymentSummary="";
  status.setAttribute("role","status");panel.append(heading,status,facts);tab.append(panel);
  let scope=null,ticket=0,language=null,closed=false;
  const en=()=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en";
  const tr=(ar,english)=>en()?english:ar;
  const visible=()=>!section.hidden&&!section.classList.contains("hidden")&&tab.classList.contains("on")&&doc.body?.dataset.preview!=="1";
  const eligible=()=>visible()&&scope?.isCurrent()&&provider.getSnapshot().authStatus==="authenticated"&&
    windowRef.APP?.profile?.id===scope.employeeId;
  function clear(){++ticket;status.textContent="";facts.replaceChildren();}
  async function load(){
    clear();
    if(closed||!panel.open||!eligible())return;
    const id=ticket,active=scope;
    const current=()=>!closed&&panel.open&&id===ticket&&active===scope&&eligible();
    status.textContent=tr("جارٍ تحميل ملخص الاتفاق…","Loading agreement summary…");
    try{
      const item=await loadEmployeeEmploymentSummary({supabase,scope:active,current});
      if(!current()||item===undefined)return;
      if(item===null){status.textContent=tr("مفيش اتفاق منشور لحسابك.","No published agreement for your account.");return;}
      status.textContent="";
      const show=(label,value)=>{
        if(value===null||value==="")return;
        const term=el("dt"),text=el("dd");
        term.textContent=label;text.textContent=value;text.dir="auto";facts.append(term,text);
      };
      show(tr("الحالة","Status"),tr("منشور","Published"));
      show(tr("المسمى الوظيفي","Job title"),item.job_title);
      show(tr("ساري من","Effective from"),item.effective_from);
      show(tr("بداية الدوام","Shift start"),item.work_start?.slice(0,5)??null);
      show(tr("نهاية الدوام","Shift end"),item.work_end?.slice(0,5)??null);
      show(tr("الاستراحة بالدقائق","Break (minutes)"),item.break_minutes);
    }catch{
      if(current())status.textContent=tr("تعذر تحميل ملخص الاتفاق.","Agreement summary could not load.");
    }
  }
  function sync(){
    if(closed)return;
    if(!eligible()){
      panel.open=false;clear();scope=null;
      const snap=provider.getSnapshot(),active=snap.company?.active,employee=windowRef.APP?.profile?.id;
      if(visible()&&employee&&snap.authStatus==="authenticated"){
        try{
          const candidate=captureCompanyAttendanceScope(provider,employee);
          if(active?.actor?.user_id===employee&&active.actor.role==="member"&&
              active.actor.company_id===candidate.companyId&&active.company?.id===candidate.companyId)scope=candidate;
        }catch{ /* No confirmed scope. */ }
      }
    }
    const show=Boolean(eligible());
    panel.hidden=!show;panel.style.display=show?"":"none";
    if(language!==en()){
      language=en();heading.textContent=tr("ملخص اتفاق العمل","Employment agreement summary");
      if(show&&panel.open)void load();
    }
  }
  panel.ontoggle=()=>{if(panel.open)void load();else clear();};
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class","hidden"]});
  observer?.observe(tab,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(EVENT,sync);sync();
  return {destroy(){closed=true;clear();observer?.disconnect();panel.remove();windowRef.removeEventListener(EVENT,sync);}};
}
