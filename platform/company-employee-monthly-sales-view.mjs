import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {EmployeeSalesModuleDisabled,loadCompanyEmployeeMonthlySales} from "./company-employee-monthly-sales-client.mjs";
import {COMPANY_SALES_MONTHS} from "./company-sales-performance-client.mjs";

const EVENT="teamhub:company-context-change";

export function installCompanyEmployeeMonthlySales({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_MONTHLY_SALES_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true||!supabase?.auth?.getSession)return null;
  const doc=windowRef.document,section=doc?.getElementById("employeeDashboardSection");
  const pane=section?.querySelector('.emp-tab[data-tab="today"]');
  if(!pane)return null;
  const el=(tag,copy)=>{const x=doc.createElement(tag);if(copy!==undefined)x.textContent=copy;return x;};
  const locale=()=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?"en":"ar";
  const tr=(ar,en)=>locale()==="en"?en:ar;
  const panel=el("details"),heading=el("summary"),monthLabel=el("label"),monthText=el("span"),select=el("select"),
    reload=el("button"),status=el("p"),results=el("dl");
  panel.dataset.employeeMonthlySales="";panel.hidden=true;panel.className="card";
  panel.style.gridColumn="1/-1";
  heading.style.cursor="pointer";
  status.setAttribute("role","status");reload.type="button";reload.className="btn sec";
  monthLabel.append(monthText,select);panel.append(heading,monthLabel,reload,status,results);pane.append(panel);
  let scope=null,generation=0,stopped=false,lastLocale=null,scopeSnapshot=null;
  const visible=()=>!section.hidden&&!section.classList.contains("hidden")&&pane.classList.contains("on")&&doc.body?.dataset?.preview!=="1";
  const eligible=()=>visible()&&scope?.isCurrent()&&provider.getSnapshot()?.authStatus==="authenticated"&&
    windowRef.APP?.profile?.id===scope.employeeId;
  const setVisible=value=>{panel.hidden=!value;panel.style.display=value?"":"none";};
  const clear=()=>{++generation;status.textContent="";results.replaceChildren();reload.disabled=false;};
  const cairoMonth=()=>{
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit"}).formatToParts(new Date());
    return parts.find(p=>p.type==="year").value+"-"+parts.find(p=>p.type==="month").value;
  };
  function refreshLabels(){
    const value=select.value||cairoMonth();
    heading.textContent=tr("مبيعاتي والتارجت الشهري","My sales and monthly target");
    monthText.textContent=tr("شهر المبيعات ","Sales month ");
    reload.textContent=tr("حدّث الملخص","Refresh sales summary");
    select.replaceChildren(el("option",tr("اختار شهر","Choose a month")));
    select.options[0].value="";
    const format=new Intl.DateTimeFormat(locale(),{month:"long",year:"numeric",timeZone:"UTC",calendar:"gregory"});
    for(const month of COMPANY_SALES_MONTHS){
      const option=el("option",format.format(new Date(month+"-01T12:00:00Z")));
      option.value=month;select.append(option);
    }
    select.value=COMPANY_SALES_MONTHS.includes(value)?value:"";
  }
  function summary(row){
    const n=(value,suffix="")=>value===null?"—":value+suffix;
    const amount=value=>n(value,tr(" جنيه"," EGP"));
    const entries=[
      ["total",tr("إجمالي مبيعاتي","My total sales"),amount(row.total_sales)],
      ["plus","Plus",amount(row.plus_sales)+" · "+row.plus_count],
      ["triple_zero","Triple Zero",amount(row.triple_zero_sales)+" · "+row.triple_zero_count],
      ["target",tr("التارجت","Target"),!row.target_enabled?tr("التارجت مش مفعّل","Target disabled"):
        row.target_amount===null?tr("مفيش تارجت متحدد","No target set"):amount(row.target_amount)],
      ["achievement",tr("نسبة التحقيق","Achievement"),n(row.achievement_percentage,"%")],
    ];
    for(const [key,label,value] of entries){
      const term=el("dt",label),detail=el("dd",value);
      detail.dataset.employeeSalesMetric=key;detail.setAttribute("dir","auto");results.append(term,detail);
    }
    status.textContent=row.plus_count==="0"&&row.triple_zero_count==="0"?
      tr("مفيش مبيعات متسجلة في الشهر ده.","No recorded sales this month."):"";
  }
  async function load(){
    clear();
    if(stopped||!panel.open||!eligible())return;
    const month=select.value;
    if(!COMPANY_SALES_MONTHS.includes(month)){
      status.textContent=tr("اختار شهر علشان تشوف مبيعاتك.","Choose a month to view your sales.");return;
    }
    const ticket=generation,actor=scope.employeeId,active=scope;
    const current=()=>!stopped&&panel.open&&eligible()&&scope===active&&ticket===generation&&select.value===month;
    reload.disabled=true;status.textContent=tr("جارٍ تحميل ملخص الشهر…","Loading monthly sales…");
    try{
      const row=await loadCompanyEmployeeMonthlySales({supabase,provider,employeeId:actor,month,current});
      if(current()&&row?.isCurrent())summary(row);
    }catch(error){
      if(current())status.textContent=error instanceof EmployeeSalesModuleDisabled
        ?tr("المبيعات مش مفعّلة للشركة دي.","Sales is disabled for this company.")
        :tr("تعذر تحميل ملخص المبيعات للشركة دي.","Could not load the sales summary for this workspace.");
    }finally{if(current())reload.disabled=false;}
  }
  function sync(){
    if(stopped)return;
    const snap=provider.getSnapshot(),active=snap.company?.active,lang=locale();
    if(!visible()||snap.authStatus!=="authenticated"||!windowRef.APP?.profile?.id){
      panel.open=false;setVisible(false);clear();scope=scopeSnapshot=null;return;
    }
    if(scopeSnapshot!==active||!eligible()){
      scope=scopeSnapshot=null;panel.open=false;clear();
      try{
        const candidate=captureCompanyAttendanceScope(provider,windowRef.APP.profile.id);
        if(active?.actor?.user_id===candidate.employeeId&&active.actor.company_id===candidate.companyId&&
          active.company?.id===candidate.companyId){scope=candidate;scopeSnapshot=active;}
      }catch{ /* Stay closed until a verified employee context is available. */ }
      select.value="";
      refreshLabels();lastLocale=lang;
    }else if(lang!==lastLocale){refreshLabels();lastLocale=lang;if(panel.open)void load();}
    setVisible(Boolean(scope));
  }
  panel.addEventListener("toggle",()=>{if(panel.open)void load();else clear();});
  select.addEventListener("change",load);reload.addEventListener("click",load);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class","hidden"]});
  observer?.observe(pane,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(EVENT,sync);sync();
  return Object.freeze({destroy(){stopped=true;clear();observer?.disconnect();panel.remove();windowRef.removeEventListener(EVENT,sync);}});
}
