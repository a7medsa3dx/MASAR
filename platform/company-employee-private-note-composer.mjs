import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const allowed=(value,max,empty=false)=>typeof value==="string"&&value.isWellFormed()&&
  !value.includes("\u0000")&&(empty||value.length>0)&&[...value].length<=max;

export function mountEmployeePrivateNoteComposer({host,provider,supabase,employeeId,windowRef,isCurrent,text,onSaved}){
  if(typeof windowRef.crypto?.randomUUID!=="function")return;
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const s=provider.getSnapshot(),active=s.company?.active;
  if(s.authStatus!=="authenticated"||active?.actor?.user_id!==employeeId||active.actor.role!=="member"||
    active.actor.company_id!==scope.companyId||active.company?.id!==scope.companyId||!active.company.slug||
    active.company.slug==="el-lithy-group")return;
  const doc=host.ownerDocument;
  function add(parent,tag,content){
    const node=doc.createElement(tag);
    if(content)node.textContent=content;
    parent.append(node);
    return node;
  }
  const form=add(host,"form");form.dataset.employeePrivateNoteComposer="true";form.autocomplete="off";
  const visible=()=>form.isConnected&&isCurrent()&&scope.isCurrent()&&
    windowRef.TEAMHUB_EMPLOYEE_PRIVATE_NOTE_CREATE_ENABLED===true;
  add(form,"p",text("مذكرة خاصة. أنت بس اللي تقدر تشوفها في الشركة دي.","Private note. Only you can see it in this company."));
  const field=(tag,label)=>{
    const element=add(add(form,"label",label+" "),tag);
    element.dir="auto";element.autocomplete="off";
    return element;
  };
  const title=field("input",text("العنوان (اختياري)","Title (optional)"));
  const body=field("textarea",text("نص المذكرة","Note text"));body.rows=3;body.required=true;
  for(const f of [title,body]){f.style.maxWidth="100%";f.style.boxSizing="border-box";}
  const save=add(form,"button",text("احفظ مذكرة خاصة","Save private note"));save.type="submit";
  const status=add(form,"p");status.setAttribute("role","status");
  let intent=null,pending=false,blocked=false,boundToken=null;
  const retry=()=>{save.textContent=text("أعد نفس طلب الحفظ","Retry same save");};
  const unlock=()=>{pending=false;title.disabled=body.disabled=Boolean(intent)||blocked;save.disabled=blocked;};
  const invalid=()=>text("العنوان لحد ١٤٠ حرف، ونص المذكرة من حرف لحد ٥٠٠٠.","Use up to 140 characters for the title and 1–5,000 for the note.");

  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!visible()||pending||blocked)return;
    if(!intent){
      const t=title.value.trim(),b=body.value.trim();
      if(!allowed(t,140,true)||!allowed(b,5000)){status.textContent=invalid();return;}
      intent=Object.freeze({company_id:scope.companyId,request_id:windowRef.crypto.randomUUID(),title:t||null,body:b});
    }
    pending=true;title.disabled=body.disabled=save.disabled=true;
    status.textContent=text("جارٍ حفظ المذكرة…","Saving private note…");
    const tokenForActor=async()=>{
      const {data,error}=await supabase.auth.getSession(),session=data?.session;
      return !error&&session?.user?.id===employeeId&&session.user.is_anonymous!==true&&
        typeof session.access_token==="string"&&session.access_token?session.access_token:null;
    };
    try{
      const token=await tokenForActor();
      if(!visible())return;
      if(!token||(boundToken!==null&&boundToken!==token)){
        blocked=true;status.textContent=text("الجلسة اتغيّرت. افتح ملاحظاتك من جديد واتأكد هل المذكرة اتحفظت.",
          "Your session changed. Open your notes again and check whether it was saved.");return;
      }
      boundToken=token;
      const payload=intent;
      const {data,error}=await supabase.functions.invoke("company-employee-private-note",{body:payload,
        headers:{Authorization:"Bearer "+token}});
      if(!visible())return;
      const currentToken=await tokenForActor();
      if(!visible())return;
      if(currentToken!==token){
        blocked=true;status.textContent=text("الجلسة اتغيّرت. راجع قائمة ملاحظاتك قبل المحاولة تاني.",
          "Your session changed. Check your notes before trying again.");return;
      }
      if(error||data?.company_id!==payload.company_id||data.note_id!==payload.request_id||data.visibility!=="private"){
        const code=error?.context?.status;
        if(code>=400&&code<500&&code!==408&&code!==429){
          blocked=true;status.textContent=text("الحفظ ما اتأكدش. افتح الملاحظات من جديد وراجعها قبل محاولة تانية.",
            "Save not confirmed. Reopen your notes and review the list before trying again.");return;
        }
        throw Error("Unconfirmed note");
      }
      intent=null;boundToken=null;title.value=body.value="";
      save.textContent=text("احفظ مذكرة خاصة","Save private note");
      status.textContent=text("المذكرة اتحفظت لنفسك بس.","Private note saved.");
      onSaved();
    }catch{
      if(!visible())return;
      retry();
      status.textContent=text("رد الحفظ ما وصلش. تقدر تعيد نفس الطلب من غير ما المذكرة تتكرر.",
        "Save not confirmed. You can retry the same request without creating a duplicate.");
    }finally{
      if(visible())unlock();
    }
  });
}
