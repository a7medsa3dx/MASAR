import {mountEmployeeDirectCustomer} from "./employee-company-direct-customer-view.mjs";
import {loadCompanyEmployeeCustomers} from "./company-employee-customers-client.mjs";
import {mountEmployeePendingAssignments} from "./company-employee-pending-assignments.mjs";
import {installEmployeeReportCompanySelector} from "./employee-report-company-selector.mjs";

const EVENT="teamhub:company-context-change";
export function installEmployeeCompanyCustomers({
  windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_COMPANY_CUSTOMERS_ENABLED===true,
  registrationEnabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_DIRECT_CUSTOMER_ENABLED===true,
  assignmentResponseEnabled=windowRef?.TEAMHUB_COMPANY_EMPLOYEE_ASSIGNMENT_RESPONSE_ENABLED===true,
  assignmentsEnabled=windowRef?.TEAMHUB_EMPLOYEE_PENDING_ASSIGNMENTS_ENABLED===true,
}={}){
  if(provider?.enabled!==true)return null;
  const doc=windowRef?.document,emp=windowRef?.Emp,host=doc?.getElementById("empCustomersBox");
  if(!host||!emp||!doc?.createElement)return null;
  // Replace only employee-customer entry points while company context is
  // active. With the viewer flag off this tab is closed, never legacy fallback.
  const selector=installEmployeeReportCompanySelector({windowRef,provider,enabled,pane:"customers"});
  const methodNames=["renderCustomers","renderOwnCustomerHistory","loadAssignments","pendingDot","editOwnCustomer","buildAddForm"];
  const legacy=Object.fromEntries(methodNames.map(name=>[name,emp[name]]));
  const registration={attempt:null};
  let revision=0,stopped=false,page=0;
  const text=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  const add=(parent,tag,copy)=>{
    const node=doc.createElement(tag);
    if(copy!==undefined)node.textContent=copy;
    parent.append(node);return node;
  };

  function clear(){
    ++revision;
    if(registration.attempt&&!registration.attempt.scope.isCurrent())registration.attempt=null;
    host.onclick=null;host.replaceChildren();
    doc.getElementById("empCustDot")?.classList.add("hide-me");
  }
  async function render(target=0){
    clear();const generation=revision;
    const snap=provider.getSnapshot();
    const employeeId=windowRef.APP?.profile?.id;
    const isPreview=()=>doc.body?.dataset?.preview==="1";
    const current=()=>!stopped&&!isPreview()&&revision===generation&&windowRef.APP?.profile?.id===employeeId;
    if(!current())return;
    if(!selector){
      add(host,"p",text("سجل العملاء لسه مش متاح في وضع الشركات.","Customer history is not available in company mode yet."));
      return;
    }
    if(!employeeId||snap.gate?.decision!=="open_dashboard"||snap.gate?.role!=="member")return;
    const status=add(host,"p",text("جارٍ تحميل سجل العملاء…","Loading customer history…"));
    status.setAttribute("role","status");
    try{
      const result=await loadCompanyEmployeeCustomers({supabase,provider,employeeId,page:target});
      if(!current()||!result?.isCurrent())return;
      page=target;host.replaceChildren();
      add(host,"h3",text("العملاء اللي سجلتهم","Customers you registered"));
      if(registrationEnabled===true){
        mountEmployeeDirectCustomer({root:host,doc,tr:text,windowRef,provider,supabase,employeeId,registration,
          isCurrent:()=>current()&&result.isCurrent()&&windowRef.APP?.empTab==="customers",
          onReconcile:()=>render(0),
        });
      }else add(host,"p",text("عرض فقط. تسجيل العملاء وتعديلهم مش متاحين هنا لسه.",
        "Read only. Customer registration and editing are not available here yet."));
      if(!result.items.length)add(host,"p",text("مفيش عملاء في الصفحة دي.","No customers on this page."));
      const list=add(host,"ul");
      for(const row of result.items){
        const contact=[row.phone,row.whatsapp_username].filter(Boolean).join(" · ");
        const item=add(list,"li",[contact||"—",row.report_date].join(" · "));
        item.setAttribute("dir","auto");
      }
      const nav=add(host,"div");nav.className="row";
      const button=(copy,destination)=>{
        const b=add(nav,"button",copy);b.type="button";b.className="btn sec";
        b.addEventListener("click",()=>{if(current()&&result.isCurrent())return render(destination);});
      };
      if(page>0)button(text("السابق","Previous"),page-1);
      if(result.hasNext)button(text("التالي","Next"),page+1);
      button(text("تحديث","Refresh"),page);
      if(assignmentsEnabled===true)mountEmployeePendingAssignments({
        root:host,add,text,provider,supabase,employeeId,windowRef,responseEnabled:assignmentResponseEnabled,
        isCurrent:()=>current()&&result.isCurrent()&&windowRef.APP?.empTab==="customers",
      });
    }catch{
      if(current())status.textContent=text("تعذر عرض عملاء الشركة.","Company customers could not load.");
    }
  }
  const onContext=()=>{
    clear();
    const snap=provider.getSnapshot();
    if(windowRef.APP?.empTab==="customers"&&snap.authStatus==="authenticated")void render();
  };
  emp.renderCustomers=()=>render();
  emp.renderOwnCustomerHistory=()=>render();
  for(const method of ["loadAssignments","pendingDot","editOwnCustomer","buildAddForm"]){
    emp[method]=()=>{doc.getElementById("empCustDot")?.classList.add("hide-me");};
  }
  windowRef.addEventListener(EVENT,onContext);
  return Object.freeze({destroy(){
    stopped=true;registration.attempt=null;clear();selector?.destroy();
    windowRef.removeEventListener(EVENT,onContext);
    for(const name of methodNames)emp[name]=legacy[name];
  }});
}
