import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);
const TYPES={annual_leave:["إجازة سنوية","Annual leave"],weekly_day_off:["إجازة أسبوعية","Weekly day off"]};
const MAX_PAGE=49;
const validDate=value=>typeof value==="string"&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;

export function createCompanyLeaveReviewClient({provider,supabase}){
  const admin=captureCompanyAdminScope(provider),snapshot=provider.getSnapshot(),active=snapshot.company?.active;
  const userId=snapshot.userId,companyId=admin.companyId;
  if(snapshot.authStatus!=="authenticated"||active?.actor?.user_id!==userId||active.actor.company_id!==companyId||
    active.company?.id!==companyId||typeof active.company.name!=="string"||!active.company.name.trim())
    throw new Error("Verify the company leave review scope.");
  const isCurrent=()=>admin.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  let choices=new Set();
  async function invoke(name,body,visible){
    const current=()=>isCurrent()&&visible();
    async function token(){
      if(!current())return null;
      const {data,error}=await supabase.auth.getSession(),session=data?.session;
      if(!current())return null;
      if(error||session?.user?.id!==userId||session.user.is_anonymous===true||
        typeof session.access_token!=="string"||!session.access_token)throw new Error("Verify leave reviewer session.");
      return session.access_token;
    }
    const bearer=await token();
    if(!bearer||!current())return null;
    const {data,error}=await supabase.functions.invoke(name,{
      headers:{Authorization:"Bearer "+bearer},body:{...body,company_id:companyId},
    });
    if(!await token()||!current())return null;
    if(error)throw error;
    if(data?.success!==true||data.company_id!==companyId)throw new Error("Review workspace was not confirmed.");
    return data;
  }
  return Object.freeze({companyName:active.company.name,isCurrent,
    async list(page,visible=()=>true){
      choices.clear();
      if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid review page.");
      const [queue,roster]=await Promise.all([
        invoke("company-leave-request-review",{action:"list",page},visible),
        invoke("company-member-admin-directory",{},visible),
      ]);
      if(!queue||!roster||!visible()||!isCurrent())return null;
      if(queue.page!==page||typeof queue.has_next!=="boolean"||!Array.isArray(queue.requests)||queue.requests.length>20||
        (queue.has_next&&(queue.requests.length!==20||page===MAX_PAGE))||!Array.isArray(roster.employees))
        throw new Error("Invalid leave review queue.");
      const names=new Map(),seen=new Set();
      for(const employee of roster.employees){
        if(!id(employee?.id)||names.has(employee.id)||typeof employee.active!=="boolean")throw new Error("Invalid company roster.");
        const label=[employee.full_name,employee.username,employee.employee_code].find(v=>typeof v==="string"&&v.trim());
        names.set(employee.id,employee.active&&label?label.trim().slice(0,120):null);
      }
      const items=[];
      for(const row of queue.requests){
        if(!id(row?.request_id)||seen.has(row.request_id)||!id(row.employee_id)||!validDate(row.leave_date)||
          !Object.hasOwn(TYPES,row.leave_type))throw new Error("Invalid leave review record.");
        seen.add(row.request_id);
        if(names.get(row.employee_id))items.push(Object.freeze({id:row.request_id,employeeId:row.employee_id,
          name:names.get(row.employee_id),date:row.leave_date,type:row.leave_type}));
      }
      choices=new Set(items);
      return {items,hasNext:queue.has_next,missing:items.length!==queue.requests.length};
    },
    async decide(action,row,visible=()=>true){
      if(!choices.has(row)||!["approve","reject"].includes(action))throw new Error("Review the exact request before deciding.");
      const data=await invoke("company-leave-request-review",{action,request_id:row.id,employee_id:row.employeeId,
        leave_date:row.date,leave_type:row.type},visible);
      if(!data)return null;
      const expected=action==="approve"?"approved":"rejected";
      if(data.request_id!==row.id||data.status!==expected)throw new Error("Leave decision could not be confirmed.");
      choices.delete(row);return expected;
    },
  });
}

export function installCompanyLeaveReview({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_LEAVE_REVIEW_ENABLED===true,
  canApprove=windowRef?.TEAMHUB_COMPANY_LEAVE_APPROVAL_ENABLED===true,onApproved=()=>{}}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document,section=doc?.getElementById("employeeDaysOffSection");
  if(!section||!doc?.createElement)return null;
  const en=()=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en";
  const tr=(ar,english)=>en()?english:ar;
  const el=(tag,copy)=>{const node=doc.createElement(tag);if(copy!==undefined)node.textContent=copy;return node;};
  const button=()=>{const b=el("button");b.type="button";b.className="btn sec";return b;};
  const panel=el("details"),title=el("summary"),workspace=el("p"),status=el("p"),rows=el("ul");
  const previous=button(),next=button(),refresh=button();
  panel.className="card";panel.setAttribute("data-company-leave-review","");
  status.setAttribute("role","status");panel.append(title,workspace,status,rows,previous,next,refresh);section.append(panel);
  let client=null,revision=0,page=0,busy=false,stopped=false,displayed=[];
  const visible=()=>!section.classList.contains("hidden")&&doc.body?.dataset?.preview!=="1";
  const current=ticket=>!stopped&&ticket===revision&&panel.open&&visible()&&client?.isCurrent();
  function clear(){
    ++revision;page=0;busy=false;displayed=[];rows.replaceChildren();status.textContent="";
    previous.hidden=next.hidden=true;previous.disabled=next.disabled=refresh.disabled=false;
  }
  function labels(){
    title.textContent=tr("مراجعة طلبات الإجازة","Review leave requests");
    workspace.textContent=client?tr("الشركة: ","Workspace: ")+client.companyName:"";
    previous.textContent=tr("السابق","Previous");next.textContent=tr("التالي","Next");refresh.textContent=tr("حدّث الطلبات","Refresh requests");
  }
  function sync(){
    if(stopped)return;
    if(!visible()||!client?.isCurrent()){
      client=null;panel.open=false;clear();
      if(visible())try{client=createCompanyLeaveReviewClient({provider,supabase});}catch{ /* Closed to other roles. */ }
    }
    panel.hidden=!visible()||!client;labels();
  }
  async function load(target,notice=""){
    if(!current(revision)||busy)return;
    const ticket=++revision,pinned=client,active=()=>current(ticket)&&client===pinned;
    displayed=[];rows.replaceChildren();previous.hidden=next.hidden=true;refresh.disabled=true;
    const updateStatus=message=>{status.textContent=[notice,message].filter(Boolean).join(" ");};
    updateStatus(tr("جارٍ تحميل الطلبات…","Loading leave requests…"));
    try{
      const data=await pinned.list(target,active);
      if(!active()||!data)return;
      page=target;previous.hidden=page===0;next.hidden=!data.hasNext;
      for(const row of data.items){
        const item=el("li"),detail=el("span",row.name+" · "+row.date+" · "+TYPES[row.type][Number(en())]);
        item.append(detail);
        for(const action of canApprove===true?["approve","reject"]:["reject"]){
          const decision=button();
          decision.textContent=action==="approve"?tr("اعتماد","Approve"):tr("رفض","Reject");
          decision.addEventListener("click",()=>decide(action,row,ticket));displayed.push(decision);item.append(decision);
        }
        rows.append(item);
      }
      status.textContent=[notice,data.missing?tr("بعض الطلبات تحتاج تحديث قائمة الموظفين.","Some requests need the employee roster refreshed."):
        data.items.length?"":tr("مفيش طلبات قيد المراجعة هنا.","No pending requests here.")].filter(Boolean).join(" ");
    }catch{
      if(active())updateStatus(tr("تعذر تحميل الطلبات. حدّث القائمة وحاول تاني.","Could not load leave requests. Refresh the list to try again."));
    }
    finally{if(active())refresh.disabled=false;}
  }
  async function decide(action,row,ticket){
    const pinned=client,active=()=>current(ticket)&&client===pinned;
    if(!active()||busy||(action==="approve"&&canApprove!==true)||typeof windowRef.confirm!=="function")return;
    const copy=(action==="approve"?tr("اعتماد طلب الإجازة؟ ","Approve this leave request? "):tr("رفض طلب الإجازة؟ ","Reject this leave request? "))+
      [pinned.companyName,row.name,row.date,TYPES[row.type][Number(en())]].join(" · ");
    if(!windowRef.confirm(copy)||!active())return;
    busy=true;
    for(const b of [...displayed,previous,next,refresh])b.disabled=true;
    status.textContent=tr("جارٍ حفظ القرار…","Saving decision…");
    try{
      const result=await pinned.decide(action,row,active);
      if(!active()||!result)return;
      if(result==="approved"){
        const readStillCurrent=()=>!stopped&&visible()&&client===pinned&&pinned.isCurrent();
        // A confirmed decision is independent from refreshing the read-only calendar.
        void Promise.resolve().then(()=>{
          if(readStillCurrent())return onApproved({employeeId:row.employeeId,isCurrent:readStillCurrent});
        }).catch(()=>{ /* Do not replace the decision receipt with a read error. */ });
      }
      busy=false;previous.disabled=next.disabled=false;
      await load(0,result==="approved"?tr("تم اعتماد الطلب.","Request approved."):tr("تم رفض الطلب.","Request rejected."));
    }catch{
      if(!active())return;
      // Refresh before another decision. A failed receipt does not mean
      // the server failed to commit, and a larger permission cannot be inferred.
      busy=false;refresh.disabled=false;
      displayed=[];rows.replaceChildren();previous.hidden=next.hidden=true;
      previous.disabled=next.disabled=false;
      status.textContent=tr("مقدرناش نأكد القرار. حدّث الطلبات قبل المحاولة تاني.","Could not confirm the decision. Refresh requests before trying again.");
    }
  }
  panel.addEventListener("toggle",()=>panel.open?load(0):clear());
  refresh.addEventListener("click",()=>load(page));
  previous.addEventListener("click",()=>{if(!previous.hidden)void load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)void load(page+1);});
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  sync();
  return Object.freeze({destroy(){stopped=true;clear();observer?.disconnect();panel.remove();
    windowRef.removeEventListener("teamhub:company-context-change",sync);}});
}
