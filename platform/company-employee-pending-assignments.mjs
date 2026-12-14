import {companyAssignmentResponseValues,isCompanyAssignmentResult} from "./company-employee-assignment-response-contract.mjs";
import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const MAX_PAGE=99,PAGE_SIZE=25;
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const textOrNull=value=>value===null||typeof value==="string";

export async function loadCompanyEmployeePendingAssignments({supabase,provider,employeeId,page=0}){
  if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid assignment page.");
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const snapshot=provider.getSnapshot(),active=snapshot.company?.active;
  if(snapshot.authStatus!=="authenticated"||active?.actor?.user_id!==scope.employeeId||
    active.actor.company_id!==scope.companyId||active.company?.id!==scope.companyId){
    throw new Error("Confirm an active employee workspace.");
  }
  const {data,error}=await supabase.rpc("list_company_employee_pending_assignments",{p_company_id:scope.companyId,p_page:page});
  if(!scope.isCurrent())return null;
  if(error)throw error;
  const seen=new Set();
  if(!Array.isArray(data)||data.length>PAGE_SIZE+1||data.some(row=>{
    if(row?.company_id!==scope.companyId||row.assigned_to!==scope.employeeId||
      typeof row.id!=="string"||!UUID.test(row.id)||seen.has(row.id)||
      !textOrNull(row.phone)||!textOrNull(row.whatsapp_username)||
      typeof row.assigned_at!=="string"||!Number.isFinite(Date.parse(row.assigned_at)))return true;
    seen.add(row.id);return false;
  }))throw new Error("Assignments do not match the employee workspace.");
  return {items:data.slice(0,PAGE_SIZE).map(({id,phone,whatsapp_username,assigned_at})=>({id,phone,whatsapp_username,assigned_at})),
    page,hasNext:data.length>PAGE_SIZE&&page<MAX_PAGE,isCurrent:scope.isCurrent,companyId:scope.companyId};
}

const copyByResult={
  accepted:["وافق","Accepted"],refused:["رفض","Refused"],no_answer:["لا يرد","No answer"],
  needs_time:["محتاج وقت","Needs time"],wrong_number:["رقم خاطئ","Wrong number"],
};

/** Lazily render exact-company pending assignments, response controls default off. */
export function mountEmployeePendingAssignments({root,add,text,provider,supabase,employeeId,isCurrent,windowRef,responseEnabled=false}){
  const panel=add(root,"details");
  add(panel,"summary",text("تكليفات العملاء المعلّقة","Pending customer assignments"));
  const status=add(panel,"p");status.setAttribute("role","status");
  const items=add(panel,"div");
  const canRespond=responseEnabled===true&&typeof supabase?.auth?.getSession==="function";
  let generation=0,loading=false,submitting=false;
  const local=()=>panel.isConnected&&panel.open&&isCurrent();

  async function token(current){
    const {data,error}=await supabase.auth.getSession();
    if(!current())return null;
    const session=data?.session;
    if(error||session?.user?.id!==employeeId||session.user.is_anonymous===true||
      typeof session.access_token!=="string"||!session.access_token.trim())
      throw new Error("Verify the current employee session.");
    return session.access_token;
  }
  function locked(value){
    for(const input of items.querySelectorAll("fieldset[data-assignment-reply]"))input.disabled=value;
  }
  async function load(page,notice=""){
    if(!local()||loading||submitting)return;
    const ticket=++generation;
    loading=true;locked(true);
    status.textContent=text("جارٍ تحميل التكليفات…","Loading assignments…");
    const latest=()=>generation===ticket&&local();
    try{
      const result=await loadCompanyEmployeePendingAssignments({supabase,provider,employeeId,page});
      if(!latest()||!result?.isCurrent())return;
      const current=()=>latest()&&result.isCurrent();
      items.replaceChildren();
      status.textContent=notice||(result.items.length?
        canRespond?text("اختار نتيجة التواصل وسجّلها لكل تكليف.","Select and save an outcome for each assignment."):
          text("عرض فقط. الرد على التكليفات لسه مش متاح.","Read only. Assignment responses are not available yet.") :
        text("مفيش تكليفات معلّقة للعرض.","No pending assignments to show."));
      if(result.items.length){
        const list=add(items,"ul");
        for(const row of result.items){
          const label=[row.phone,row.whatsapp_username].filter(Boolean).join(" · ");
          const item=add(list,"li");
          add(item,"p",label||"—").setAttribute("dir","auto");
          if(!canRespond)continue;
          const form=add(item,"form"),fields=add(form,"fieldset");
          fields.dataset.assignmentReply="";
          const chooseLabel=add(fields,"label",text("النتيجة ","Outcome "));
          const choose=add(chooseLabel,"select");choose.required=true;
          add(choose,"option",text("اختار نتيجة","Select an outcome")).value="";
          for(const value of companyAssignmentResponseValues)add(choose,"option",text(...copyByResult[value])).value=value;
          const noteLabel=add(fields,"label",text("ملاحظة اختيارية ","Optional note"));
          const note=add(noteLabel,"textarea");note.maxLength=2000;note.autocomplete="off";
          const save=add(fields,"button",text("سجّل الرد","Save response"));save.type="submit";save.className="btn sec";
          form.addEventListener("submit",async e=>{
            e.preventDefault();
            const outcome=choose.value,comment=note.value.trim()||null;
            if(loading||submitting||!current()||!isCompanyAssignmentResult(outcome)||
              (comment!==null&&([...comment].length>2000||comment.includes("\u0000"))))return;
            if(!windowRef?.confirm(text("سجّل النتيجة؟ الرد مش هيتعدل بعد الحفظ.","Save this outcome? It cannot be edited after saving."))||!current())return;
            submitting=true;locked(true);
            status.textContent=text("جارٍ حفظ الرد…","Saving the response…");
            let refresh="";
            try{
              const bearer=await token(current);
              if(!bearer)return;
              const {data,error}=await supabase.functions.invoke("company-employee-assignment-response",{
                headers:{Authorization:"Bearer "+bearer},
                body:{company_id:result.companyId,assignment_id:row.id,result:outcome,employee_note:comment},
              });
              if(!current()||!await token(current))return;
              if(error?.context?.status===409){
                refresh=text("حالة التكليف اتغيّرت. راجع القائمة بعد تحديثها.","The assignment changed. Review the refreshed list.");
                return;
              }
              if(error||data?.success!==true||data.company_id!==result.companyId||data.assignment_id!==row.id||data.result!==outcome)
                throw new Error("Assignment response not confirmed.");
              note.value="";item.remove();
              status.textContent=text("الرد اتسجّل.","Response saved.");
            }catch{
              refresh=text("مقدرناش نأكد الحفظ. راجع القائمة قبل ما تحاول تاني.","Save not confirmed. Check the refreshed list before trying again.");
            }finally{
              if(generation===ticket){
                submitting=false;
                if(current()&&refresh){note.value="";void load(page,refresh);}
                else if(current())locked(false);
              }
            }
          });
        }
      }
      const controls=add(items,"div");controls.className="row";
      const button=(copy,nextPage)=>{
        const b=add(controls,"button",copy);b.type="button";b.className="btn sec";
        b.addEventListener("click",()=>{if(current())void load(nextPage,notice);});
      };
      if(page>0)button(text("السابق","Previous"),page-1);
      if(result.hasNext)button(text("التالي","Next"),page+1);
      button(text("تحديث التكليفات","Refresh assignments"),page);
    }catch{
      if(latest())status.textContent=(notice?notice+" ":"")+text("تعذر عرض التكليفات. جرّب تحديثها تاني.",
        "Could not load assignments. Refresh to try again.");
      // Old controls remain blocked until a fresh successful scoped read.
      if(latest()){
        const refresh=add(items,"button",text("حاول تحديث التكليفات","Retry loading assignments"));
        refresh.type="button";refresh.addEventListener("click",()=>{refresh.remove();void load(page,notice);});
      }
    }finally{if(generation===ticket)loading=false;}
  }
  panel.addEventListener("toggle",()=>{
    if(panel.open)return load(0);
    ++generation;loading=submitting=false;items.replaceChildren();status.textContent="";
  });
}
