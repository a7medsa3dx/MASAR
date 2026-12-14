import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";

const EVENT="teamhub:company-context-change";
const ROLES=new Set(["owner","admin"]);

export function projectManagerWorkspaceChoices(snapshot,userId) {
  const route=resolveTenantDashboardRoute(snapshot,userId);
  if(route?.shell!=="manager")return null;
  const active=snapshot.company.active.company;
  const available=(snapshot.company.companies??[]).filter(company=>ROLES.has(company.role)&&
    typeof company.id==="string"&&company.id&&typeof company.name==="string"&&company.name.trim());
  const choices=available.filter(company=>company.id!==route.companyId);
  return {active,choices};
}

export function installManagerWorkspacePicker({
  windowRef=globalThis.window,provider,getUser=()=>windowRef.EL?.A?.authUser?.id,
  openHome=()=>windowRef.showSection("dashboardSection"),
  enabled=windowRef?.TEAMHUB_COMPANY_MANAGER_WORKSPACE_PICKER_ENABLED===true
}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef.document,bar=doc?.getElementById("mgrTopbar"),content=doc?.getElementById("mgrContent");
  if(!bar||!content)return null;
  const el=(tag)=>doc.createElement(tag);
  const panel=el("details"),label=el("summary"),menu=el("div"),current=el("p"),status=el("p"),options=el("div");
  panel.setAttribute("data-manager-workspace-picker","");
  menu.className="company-manager-workspace-options";
  status.setAttribute("role","status");
  current.dir="auto";menu.append(current,status,options);panel.append(label,menu);bar.append(panel);
  let stopped=false,pending=null,failure=false,baseline=null,generation=0;
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?en:ar;
  function mask(value){
    if(value&&!baseline){
      baseline={hidden:content.hidden,inert:content.inert};
      content.hidden=content.inert=true;
    }else if(!value&&baseline){
      content.hidden=baseline.hidden;content.inert=baseline.inert;baseline=null;
    }
  }
  function render(){
    if(stopped)return;
    const revision=++generation,user=getUser(),snapshot=provider.getSnapshot();
    const manager=doc.body?.dataset.mode==="manager"&&doc.body?.dataset.preview!=="1";
    if(pending&&(!manager||snapshot.authStatus!=="authenticated"||snapshot.userId!==pending.user||user!==pending.user)){
      pending=null;failure=false;mask(false);
    }
    const projection=manager?projectManagerWorkspaceChoices(snapshot,user):null;
    const checking=pending!==null;
    label.textContent=checking?tr("جارٍ التحقق…","Checking…"):tr("الشركة","Workspace");
    panel.hidden=!checking&&!projection;
    options.replaceChildren();
    current.textContent=checking?"":projection?.active.name??"";
    status.textContent=checking?tr("جارٍ التحقق من الشركة المختارة.","Verifying the selected workspace."):
      failure?tr("ماقدرناش نبدّل الشركة. جرّب تاني.","Could not switch workspaces. Try again."):"";
    if(panel.hidden)panel.open=false;
    if(!projection||checking)return;
    for(const choice of projection.choices){
      const button=el("button");button.type="button";button.className="btn sec";button.dir="auto";button.textContent=choice.name;
      button.onclick=async()=>{
        if(stopped||generation!==revision||pending||!panel.open||getUser()!==user)return;
        const verified=projectManagerWorkspaceChoices(provider.getSnapshot(),user);
        if(!verified||verified.active.id!==projection.active.id||!verified.choices.some(c=>c.id===choice.id))return;
        const run={user};pending=run;failure=false;mask(true);render();
        try{
          openHome();
          await provider.selectCompany(choice.id);
          if(pending===run){
            const selected=projectManagerWorkspaceChoices(provider.getSnapshot(),user);
            failure=selected?.active.id!==choice.id;panel.open=failure;
          }
        }catch{if(pending===run)failure=true;}
        finally{if(pending===run){pending=null;mask(false);render();label.focus();}}
      };
      options.append(button);
    }
  }
  windowRef.addEventListener(EVENT,render);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(render):null;
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-mode","data-preview"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  render();
  return Object.freeze({destroy(){stopped=true;pending=null;mask(false);observer?.disconnect();
    windowRef.removeEventListener(EVENT,render);panel.remove();}});
}
