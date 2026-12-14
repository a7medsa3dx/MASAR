import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const EVENT = "teamhub:company-context-change";
const PAGE_SIZE = 25;
const MAX_PAGE = 199;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labels = {lead: ["قائد المشروع", "Project lead"], member: ["عضو", "Member"]};
const exact = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj,key));

function readResponse(response, scope, page) {
  if (!exact(response,["company_id","employee_id","page","items"]) ||
      response.company_id !== scope.companyId || response.employee_id !== scope.employeeId ||
      response.page !== page || !Array.isArray(response.items) || response.items.length > PAGE_SIZE+1) {
    throw new Error("Project response did not match the active workspace.");
  }
  const ids = new Set();
  for (const row of response.items) {
    if (!exact(row,["project_id","name","project_role"]) || typeof row.project_id !== "string" ||
        !UUID.test(row.project_id) || ids.has(row.project_id.toLowerCase()) ||
        typeof row.name !== "string" || !row.name.trim() || row.name.trim().length > 100 ||
        typeof row.project_role !== "string" || !Object.hasOwn(labels,row.project_role)) throw new Error("Invalid project summary.");
    ids.add(row.project_id.toLowerCase());
  }
  return response.items;
}

// The only transport seam is a trusted caller-supplied capability, never a
// window value, URL, local storage, direct DB, or fallback. Bootstrap passes
// no reader in the app; the Chromium fixture injects one explicitly.
export function installEmployeeAssignedProjects({windowRef=globalThis.window,provider,readProjects,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_ASSIGNED_PROJECTS_ENABLED===true}={}) {
  if (enabled!==true || provider?.enabled!==true || typeof readProjects!=="function") return null;
  const doc=windowRef.document, section=doc?.getElementById("employeeDashboardSection");
  const tab=section?.querySelector('.emp-tab[data-tab="today"]');
  if (!tab) return null;
  const el=tag=>doc.createElement(tag);
  const panel=el("details"), heading=el("summary"), status=el("p"), list=el("ul");
  const reload=el("button"), previous=el("button"), next=el("button");
  panel.dataset.employeeAssignedProjects="";
  panel.className="card";
  panel.style.gridColumn="1/-1";
  status.setAttribute("role","status");
  for (const button of [reload,previous,next]) {button.type="button";button.className="btn sec";}
  panel.append(heading,status,list,reload,previous,next);
  tab.append(panel);

  let scope=null, request=null, page=0, destroyed=false, lang=null;
  const locale=()=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?"en":"ar";
  const tr=(ar,en)=>locale()==="en"?en:ar;
  const visible=()=>!section.hidden&&!section.classList.contains("hidden")&&
    tab.classList.contains("on")&&doc.body?.dataset.preview!=="1";
  const eligible=()=>visible()&&scope?.isCurrent()&&provider.getSnapshot().authStatus==="authenticated"&&
    windowRef.APP?.profile?.id===scope.employeeId;
  function clear(){
    const active=request;request=null;active?.abort();
    list.replaceChildren();status.textContent="";
    reload.disabled=false;previous.hidden=next.hidden=true;
  }

  async function load(target){
    clear();
    if (destroyed||!panel.open||!eligible()) return;
    const actor=scope, controller=new AbortController();
    request=controller;
    const current=()=>!destroyed&&panel.open&&eligible()&&request===controller&&scope===actor;
    reload.disabled=true;
    status.textContent=tr("جارٍ تحميل مشاريعك…","Loading your projects…");
    try {
      const response=await readProjects({companyId:actor.companyId, page:target, signal:controller.signal});
      if (!current()) return;
      const rows=readResponse(response,actor,target);
      page=target;
      for (const row of rows.slice(0,PAGE_SIZE)){
        const li=el("li"), name=el("bdi");
        name.textContent=row.name.trim();
        li.append(name," · "+tr(...labels[row.project_role]));
        list.append(li);
      }
      status.textContent=rows.length?"":tr("مفيش مشاريع متكلّف بيها هنا.","No assigned projects here.");
      previous.hidden=page===0;
      next.hidden=page>=MAX_PAGE||rows.length<=PAGE_SIZE;
    } catch {
      if(current()) status.textContent=tr("تعذّر تحميل مشاريع الشركة دي.","Could not load projects for this workspace.");
    } finally {
      if(current()) reload.disabled=false;
    }
  }

  function sync(){
    if(destroyed)return;
    if (!eligible()){
      panel.open=false;page=0;scope=null;clear();
      const employeeId=windowRef.APP?.profile?.id,snap=provider.getSnapshot(),active=snap.company?.active;
      if (visible()&&employeeId&&snap.authStatus==="authenticated") {
        try {
          const candidate=captureCompanyAttendanceScope(provider,employeeId);
          if (active?.actor?.user_id===employeeId&&active.actor.company_id===candidate.companyId&&
              active.actor.role==="member"&&active.company?.id===candidate.companyId) scope=candidate;
        } catch { /* No verified employee scope yet. */ }
      }
    }
    const show=Boolean(eligible());
    panel.hidden=!show;panel.style.display=show?"":"none";
    if(lang!==locale()){
      lang=locale();
      heading.textContent=tr("مشاريعي","My projects");
      reload.textContent=tr("تحديث","Refresh");
      previous.textContent=tr("السابق","Previous");
      next.textContent=tr("التالي","Next");
      if(show&&panel.open)void load(page);
    }
  }
  panel.addEventListener("toggle",()=>{if(panel.open)void load(0);else clear();});
  reload.addEventListener("click",()=>void load(page));
  previous.addEventListener("click",()=>{if(!previous.hidden&&page>0)void load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden&&page<MAX_PAGE)void load(page+1);});
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["hidden","class"]});
  observer?.observe(tab,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(EVENT,sync);
  sync();
  return Object.freeze({destroy(){destroyed=true;clear();observer?.disconnect();panel.remove();windowRef.removeEventListener(EVENT,sync);}});
}
