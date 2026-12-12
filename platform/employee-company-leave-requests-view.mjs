import {captureUpcomingLeaveScope} from "./employee-company-upcoming-leaves.mjs";

const TYPES={annual_leave:["إجازة سنوية","Annual leave"],weekly_day_off:["إجازة أسبوعية","Weekly day off"]};
const STATES={pending:["قيد المراجعة","Pending review"],approved:["معتمد","Approved"],
  rejected:["مرفوض","Rejected"],withdrawn:["مسحوب","Withdrawn"]};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_PAGE=49;
const validId=value=>typeof value==="string"&&UUID.test(value);
const validDate=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
export function leaveRequestDateBounds(){
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",
    month:"2-digit",day:"2-digit"}).formatToParts().map(({type,value})=>[type,value]));
  const min=[p.year,p.month,p.day].join("-");
  return {min,max:new Date(Date.parse(min+"T00:00:00Z")+365*864e5).toISOString().slice(0,10)};
}
function project(row){
  if(!validId(row?.request_id)||!validDate(row.leave_date)||!Object.hasOwn(TYPES,row.leave_type)||!Object.hasOwn(STATES,row.status))
    throw new Error("Invalid leave receipt.");
  return {id:row.request_id,date:row.leave_date,type:row.leave_type,status:row.status};
}
export function createEmployeeLeaveRequestsClient({supabase,scope}){
  const intents=new WeakSet();
  async function invoke(body,visible){
    const current=()=>visible()&&scope.isCurrent();
    const token=async()=>{
      if(!current())return null;
      const {data,error}=await supabase.auth.getSession(),session=data?.session;
      if(!current())return null;
      if(error||session?.user?.id!==scope.employeeId||session.user.is_anonymous===true||
        typeof session.access_token!=="string"||!session.access_token)throw new Error("Verify leave request session.");
      return session.access_token;
    };
    const bearer=await token();
    if(!bearer||!current())return null;
    const {data,error}=await supabase.functions.invoke("company-employee-leave-requests",{
      headers:{Authorization:"Bearer "+bearer},body:{...body,company_id:scope.companyId},
    });
    if(!await token()||!current())return null;
    if(error)throw error;
    if(data?.success!==true||data.company_id!==scope.companyId)throw new Error("Leave request scope not confirmed.");
    return data;
  }
  return Object.freeze({
    prepare({id,date,type,note}){
      const {min,max}=leaveRequestDateBounds();
      if(!scope.isCurrent()||!validId(id)||!validDate(date)||date<min||date>max||!Object.hasOwn(TYPES,type)||
        typeof note!=="string"||[...note].length>500||note.includes("\u0000"))throw new Error("Invalid leave request.");
      const intent=Object.freeze({id,date,type,note:note.trim()||null});
      intents.add(intent);return intent;
    },
    async submit(intent,visible=()=>true){
      if(!intents.has(intent))throw new Error("Review this leave request before sending.");
      const data=await invoke({action:"submit",request_id:intent.id,leave_date:intent.date,leave_type:intent.type,note:intent.note},visible);
      if(!data)return null;
      const receipt=project(data.request);
      if(receipt.date!==intent.date||receipt.type!==intent.type)throw new Error("Leave request receipt did not match.");
      return receipt;
    },
    async list(page,visible=()=>true){
      if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid history page.");
      const data=await invoke({action:"list",page},visible);
      if(!data)return null;
      if(data.page!==page||typeof data.has_next!=="boolean"||!Array.isArray(data.requests)||data.requests.length>20||
        (data.has_next&&(data.requests.length!==20||page>=MAX_PAGE)))throw new Error("Invalid leave request history.");
      const requests=data.requests.map(project);
      if(new Set(requests.map(row=>row.id)).size!==requests.length)throw new Error("Invalid leave request history.");
      return {requests,hasNext:data.has_next};
    },
  });
}

export function installEmployeeCompanyLeaveRequests({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_LEAVE_REQUESTS_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document,dashboard=doc?.getElementById("employeeDashboardSection"),section=doc?.getElementById("employeeLeavesSection");
  const tab=dashboard?.querySelector('.emp-tab[data-tab="today"]');
  if(!tab||!section||!doc.createElement)return null;
  const lang=()=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?1:0;
  const tr=(ar,en)=>lang()?en:ar;
  const el=(tag,copy)=>{const item=doc.createElement(tag);if(copy!==undefined)item.textContent=copy;return item;};
  const panel=el("details"),title=el("summary"),workspace=el("p"),form=el("form"),status=el("p");
  const day=el("input"),type=el("select"),note=el("textarea"),preview=el("button");
  const dateLabel=el("label"),typeLabel=el("label"),noteLabel=el("label"),review=el("div"),summary=el("p"),reviewNote=el("p");
  const confirm=el("button"),back=el("button"),history=el("div"),historyStatus=el("p"),previous=el("button"),next=el("button"),refresh=el("button");
  panel.setAttribute("data-employee-company-leave-requests","");
  status.setAttribute("role","status");history.setAttribute("aria-live","polite");
  historyStatus.setAttribute("role","status");historyStatus.dataset.leaveHistoryStatus="";
  day.type="date";day.required=type.required=true;note.rows=2;note.maxLength=1000;
  preview.type="submit";
  for(const b of [confirm,back,previous,next,refresh]){b.type="button";b.className="btn sec";}
  for(const value of Object.keys(TYPES)){const option=el("option");option.value=value;type.append(option);}
  form.append(dateLabel,typeLabel,noteLabel,preview);review.append(summary,reviewNote,confirm,back);
  panel.append(title,workspace,form,review,status,historyStatus,history,previous,next,refresh);section.append(panel);

  let stopped=false,version=0,busy=false,historyLoad=0,scope=null,client=null,intent=null,attempted=false,page=0;
  let historyPending=false,historyReceipt=null;
  const visible=()=>!dashboard.hidden&&!section.hidden&&!dashboard.classList.contains("hidden")&&tab.classList.contains("on")&&doc.body?.dataset?.preview!=="1";
  const current=ticket=>!stopped&&ticket===version&&panel.open&&visible()&&scope?.isCurrent()&&
    windowRef.APP?.profile?.id===scope.employeeId;
  const labels=()=>{
    title.textContent=tr("طلبات الإجازة","Leave requests");
    dateLabel.textContent=tr("تاريخ الإجازة","Leave date");dateLabel.append(day);
    typeLabel.textContent=tr("نوع الإجازة","Leave type");typeLabel.append(type);
    noteLabel.textContent=tr("ملاحظة اختيارية","Optional note");noteLabel.append(note);
    for(const option of type.options)option.textContent=TYPES[option.value][lang()];
    preview.textContent=tr("راجع الطلب","Review request");
    confirm.textContent=attempted?tr("أعد إرسال نفس الطلب","Retry the same request"):tr("أكد إرسال الطلب","Confirm request");
    back.textContent=tr("رجوع","Back");
    previous.textContent=tr("السابق","Previous");next.textContent=tr("التالي","Next");refresh.textContent=tr("حدّث سجل الطلبات","Refresh request history");
  };
  function controls(){
    labels();
    form.hidden=!!intent;review.hidden=!intent;
    confirm.disabled=busy;back.disabled=busy||attempted;
    refresh.disabled=previous.disabled=next.disabled=busy||historyPending;
    summary.textContent=intent?workspace.textContent+" · "+intent.date+" · "+TYPES[intent.type][lang()]+" · "+
      tr("هيتسجل قيد المراجعة، مش إجازة معتمدة.","This is a pending request, not approved leave."):"";
    reviewNote.textContent=intent?.note??"";
  }
  function reset(removeIntent){
    ++version;++historyLoad;busy=historyPending=false;historyReceipt=null;
    history.replaceChildren();historyStatus.textContent="";
    previous.hidden=next.hidden=true;status.textContent="";
    if(removeIntent){intent=null;attempted=false;day.value=note.value="";type.selectedIndex=0;page=0;}
    controls();
  }
  function sync(){
    if(stopped)return;
    let verified;
    try{verified=captureUpcomingLeaveScope(provider,windowRef.APP?.profile?.id);}catch{ /* Closed without scope. */ }
    if(!verified||!scope?.isCurrent()||scope.employeeId!==verified.employeeId||scope.companyId!==verified.companyId){
      panel.open=false;scope=verified??null;client=scope?createEmployeeLeaveRequestsClient({supabase,scope}):null;reset(true);
    }
    if(!visible()&&panel.open){panel.open=false;reset(!attempted);}
    panel.hidden=!visible()||!scope;
    const company=scope?provider.getSnapshot().company.active.company.name:"";
    workspace.textContent=scope?tr("الشركة: ","Workspace: ")+(typeof company==="string"&&company.trim()?company:""):"";
    const range=leaveRequestDateBounds();day.min=range.min;day.max=range.max;
    controls();
  }

  async function showHistory(target,{preserve=false}={}){
    if(!current(version)||busy||historyPending||!client)return;
    const ticket=version,generation=++historyLoad,pinned=client;
    const active=()=>current(ticket)&&generation===historyLoad&&client===pinned;
    const keep=preserve&&historyReceipt?.page===target&&historyReceipt.client===pinned&&scope?.isCurrent();
    if(!keep){historyReceipt=null;history.replaceChildren();previous.hidden=next.hidden=true;}
    historyPending=true;controls();
    historyStatus.textContent=keep?tr("جارٍ تحديث سجل الطلبات…","Refreshing request history…"):
      tr("جارٍ تحميل طلباتك…","Loading your requests…");
    try{
      const result=await pinned.list(target,active);
      if(!active())return;
      if(!result){historyReceipt=null;history.replaceChildren();historyStatus.textContent="";return;}
      page=target;previous.hidden=page===0;next.hidden=!result.hasNext;
      historyStatus.textContent="";history.replaceChildren();
      historyReceipt={page,client:pinned};
      if(!result.requests.length){history.textContent=tr("مفيش طلبات في الصفحة دي.","No requests on this page.");return;}
      const list=el("ul");
      for(const row of result.requests)list.append(el("li",[row.date,TYPES[row.type][lang()],STATES[row.status][lang()]].join(" · ")));
      history.append(list);
    }catch(error){
      if(!active())return;
      const http=error?.context?.status;
      const transient=http===429||(http>=500&&http<=599)||error?.name==="FunctionsFetchError";
      if(keep&&transient){
        historyStatus.textContent=tr("التحديث ما نجحش. ده آخر سجل اتحمّل.","Refresh failed. Showing the last loaded requests.");
      }else{
        historyReceipt=null;history.replaceChildren();previous.hidden=next.hidden=true;
        historyStatus.textContent=tr("تعذر تحميل سجل الطلبات.","Could not load request history.");
      }
    }finally{if(active()){historyPending=false;controls();}}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(!current(version)||busy||intent)return;
    try{intent=client.prepare({id:windowRef.crypto.randomUUID(),date:day.value,type:type.value,note:note.value});
      status.textContent="";controls();}
    catch{status.textContent=tr("راجع التاريخ والنوع والملاحظة.","Check the date, type and note.");}
  });
  back.addEventListener("click",()=>{if(current(version)&&!attempted&&!busy){intent=null;controls();}});
  confirm.addEventListener("click",async()=>{
    const ticket=version,pinned=client,prepared=intent;
    const active=()=>current(ticket)&&client===pinned&&intent===prepared;
    if(!active()||busy||!prepared)return;
    ++historyLoad;historyPending=false;historyStatus.textContent="";
    busy=true;attempted=true;status.textContent=tr("جارٍ إرسال الطلب…","Sending your request…");controls();
    let saved=null;
    try{saved=await pinned.submit(prepared,active);}
    catch(error){
      let code;
      try{code=(await error?.context?.json?.())?.code;}catch{ /* Treat unclear outcome as ambiguous. */ }
      if(!active())return;
      const messages={
        INVALID_REQUEST:tr("راجع تاريخ الإجازة وبيانات الطلب.","Check the leave date and request details."),
        LEAVES_DISABLED:tr("الشركة قافلة تقديم طلبات إجازة جديدة. سجل طلباتك لسه متاح.",
          "This company has disabled new leave requests. You can still view your history."),
        UNAVAILABLE:tr("تقديم طلب جديد مش متاح في الشركة دي.","New leave requests are unavailable in this workspace."),
        CONFLICT:tr("في طلب أو إجازة مسجلة لنفس اليوم. راجع السجل.","A request or approved day may already exist. Check the history."),
        TOO_MANY_PENDING:tr("عندك طلبات كتير قيد المراجعة.","Too many requests are pending review."),
      };
      status.textContent=Object.hasOwn(messages,code)?messages[code]:
        tr("مقدرناش نأكد الإرسال. راجع السجل، أو أعد إرسال نفس الطلب من غير تكرار.",
          "Could not confirm submission. Check the history, or retry the same request without making a duplicate.");
      if(Object.hasOwn(messages,code)){attempted=false;busy=false;controls();return;}
    }
    if(!active())return;
    busy=false;
    if(saved){
      intent=null;attempted=false;day.value=note.value="";
      status.textContent=tr("اتسجل الطلب: ","Request recorded: ")+STATES[saved.status][lang()];void showHistory(0);
    }
    controls();
  });
  refresh.addEventListener("click",()=>showHistory(page,{preserve:true}));
  previous.addEventListener("click",()=>{if(!previous.hidden)void showHistory(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)void showHistory(page+1);});
  panel.addEventListener("toggle",()=>{if(panel.open)void showHistory(page);else reset(!attempted);});
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(dashboard,{attributes:true,attributeFilter:["class","hidden"]});
  observer?.observe(section,{attributes:true,attributeFilter:["hidden"]});
  observer?.observe(tab,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  if(doc.documentElement)observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  sync();
  return Object.freeze({destroy(){
    stopped=true;reset(true);panel.remove();observer?.disconnect();
    windowRef.removeEventListener("teamhub:company-context-change",sync);
  }});
}
