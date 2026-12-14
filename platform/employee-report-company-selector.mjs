const EVENT="teamhub:company-context-change";

/**
 * Scoped to the employee report pane. It presents server-offered member
 * companies, never delegates other legacy screens to this selector, and does
 * not persist companies or grants. The provider and report client authorize.
 */
export function installEmployeeReportCompanySelector({
  windowRef=globalThis.window,provider,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_REPORT_COMPANY_SELECTOR_ENABLED===true,
  pane="report",
}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document;
  if(!["report","customers"].includes(pane))throw new TypeError("Unsupported employee company pane");
  const report=doc?.getElementById(pane==="report"?"empReportBox":"empCustomersBox");
  if(!report?.parentNode||!doc?.createElement)return null;
  const create=(tag,text)=>{
    const el=doc.createElement(tag);
    if(text!==undefined)el.textContent=text;
    return el;
  };
  const panel=create("section"),heading=create("h3"),status=create("p"),choices=create("div");
  const initialHidden=report.hidden,initialInert=report.inert;
  panel.className="card";
  panel.setAttribute("data-employee-"+pane+"-company-selector","");
  heading.id="employee-"+pane+"-company-selector-title";
  panel.setAttribute("aria-labelledby",heading.id);
  status.setAttribute("role","status");
  choices.className="row";
  panel.append(heading,status,choices);
  report.parentNode.insertBefore(panel,report);

  let disposed=false,revision=0,pending=null,failed=false;
  function render(){
    if(disposed)return;
    const generation=++revision;
    const snap=provider.getSnapshot();
    const user=snap.authStatus==="authenticated"?snap.userId:null;
    const gate=snap.gate;
    const active=snap.company?.active;
    const offered=snap.company?.companies??[];
    const en=(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en";
    const tr=(ar,eng)=>en?eng:ar;
    const preview=doc.body?.dataset?.preview==="1";
    const open=Boolean(user&&!preview&&gate?.decision==="open_dashboard"&&gate.allowed===true&&gate.role==="member"&&
      active?.actor?.user_id===user&&active.actor.company_id===gate.companyId&&active.company?.id===gate.companyId);
    if(pending&&pending.user!==user){pending=null;failed=false;}
    panel.hidden=!user||preview;
    report.hidden=!open;report.inert=!open;
    if(!open){report.onclick=null;report.replaceChildren();}
    heading.textContent=pane==="report"?tr("شركة التقرير","Report workspace"):tr("شركة العملاء","Customer workspace");
    choices.replaceChildren();
    if(panel.hidden){status.textContent="";return;}
    const options=offered.filter(company=>company.role==="member");
    const loading=snap.company?.status==="loading"||pending!==null;
    status.textContent=open?
      tr("الشركة الحالية: ","Current workspace: ")+active.company.name :
      loading?tr("جارٍ التحقق من الشركة…","Checking workspace…"):
        snap.company?.status==="selection_required"?tr("اختار الشركة اللي عايز تعرض بياناتك فيها.","Choose a workspace to see your records."):
          tr("مفيش شركة متاحة للعرض دلوقتي.","No workspace is available for these records.");
    if(failed||snap.company?.status==="error"){
      status.textContent=tr("اختيار الشركة ما تمّش. حدّث الصفحة وحاول تاني.","Could not select the workspace. Refresh the page and try again.");
    }
    if(snap.company?.status!=="selection_required"&&!open&&!loading)return;
    for(const company of options){
      const button=create("button",company.name);
      button.type="button";button.className="btn sec";
      const selected=open&&company.id===gate.companyId;
      button.disabled=loading||selected;
      button.setAttribute("aria-pressed",String(selected));
      button.addEventListener("click",async()=>{
        if(disposed||generation!==revision||pending||button.disabled)return;
        const current=provider.getSnapshot();
        if(current.authStatus!=="authenticated"||current.userId!==user||
          !current.company?.companies?.some(item=>item.id===company.id&&item.role==="member"))return;
        const choosing={user};
        pending=choosing;failed=false;render();
        try{await provider.selectCompany(company.id);}
        catch{if(pending===choosing)failed=true;}
        finally{if(pending===choosing){pending=null;render();}}
      });
      choices.append(button);
    }
  }
  windowRef.addEventListener(EVENT,render);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(render):null;
  if(doc.documentElement)observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  render();
  return Object.freeze({destroy(){
    disposed=true;++revision;pending=null;
    windowRef.removeEventListener(EVENT,render);observer?.disconnect();
    panel.remove();report.hidden=initialHidden;report.inert=initialInert;
  }});
}
