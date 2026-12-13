import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const priorTime=/^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?|24:00(?::00(?:\.0{1,6})?)?)$/;
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const zone=/^[a-zA-Z0-9_+./-]{1,128}$/;
const isPreviousTime=value=>value===null||(typeof value==="string"&&priorTime.test(value));
const minuteEquals=(actual,expected)=>actual===expected||(typeof actual==="string"&&
  actual.slice(0,5)===expected&&/^:00(?:\.0{1,6})?$/.test(actual.slice(5)));

export function mountCompanyWorkScheduleEditor({host,provider,supabase,userId,isCurrent,onSaved,copy}){
  const scope=captureCompanyAdminScope(provider),snapshot=provider.getSnapshot(),active=snapshot.company?.active;
  const settings=active?.company_settings;
  if(!settings||snapshot.authStatus!=="authenticated"||snapshot.userId!==userId||
    active.actor?.company_id!==scope.companyId||active.actor?.user_id!==userId||
    active.company?.id!==scope.companyId||!active.company.slug||active.company.slug==="el-lithy-group"||
    !isPreviousTime(settings.work_start)||!isPreviousTime(settings.work_end)||
    !(settings.timezone===null||(typeof settings.timezone==="string"&&zone.test(settings.timezone))))return;
  const expected=Object.freeze({work_start:settings.work_start,work_end:settings.work_end,timezone:settings.timezone});
  const visible=()=>isCurrent()&&scope.isCurrent()&&form.isConnected;
  const doc=host.ownerDocument;
  function add(parent,tag,value){
    const node=doc.createElement(tag);
    if(value)node.textContent=value;
    parent.append(node);
    return node;
  }
  const form=add(host,"form");
  form.dataset.companyScheduleEditor="true";
  const help=add(form,"p",copy("اكتب بصيغة 24 ساعة. لو الشغل بينتهي عند نص الليل، اكتب 24:00 في النهاية.","Use 24-hour time. If work ends at midnight, enter 24:00 as the end."));
  help.dir="auto";
  const input=(ar,en,value)=>{
    const label=add(form,"label",copy(ar,en)+" ");
    const field=add(label,"input");
    field.type="text";field.dir="ltr";field.maxLength=5;field.placeholder="09:00";
    field.value=value?.slice(0,5)??"";
    field.required=true;
    field.style.maxWidth="8em";
    return field;
  };
  const start=input("البداية الجديدة","New start",expected.work_start);
  const end=input("النهاية الجديدة","New end",expected.work_end);
  const review=add(form,"button",copy("راجع المواعيد","Review hours"));review.type="submit";
  const confirm=add(form,"button",copy("أكّد الحفظ","Confirm hours"));confirm.type="button";confirm.hidden=true;
  const message=add(form,"p");message.setAttribute("role","status");
  let intent=null,finished=false,pending=false;
  const lock=()=>{
    finished=true;
    start.disabled=end.disabled=review.disabled=confirm.disabled=true;
    confirm.hidden=true;
  };
  for(const field of [start,end])field.addEventListener("input",()=>{
    intent=null;confirm.hidden=true;message.textContent="";
  });
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(!visible()||finished||pending)return;
    const work_start=start.value,work_end=end.value;
    if(!clock.test(work_start)||!(clock.test(work_end)||work_end==="24:00")||work_end<=work_start){
      message.textContent=copy("اختار بداية ونهاية في نفس اليوم، والنهاية لازم تكون بعد البداية.","Choose a same-day end after the start.");return;
    }
    if(minuteEquals(expected.work_start,work_start)&&minuteEquals(expected.work_end,work_end)){
      message.textContent=copy("المواعيد ما اتغيرتش.","The hours have not changed.");return;
    }
    intent=Object.freeze({company_id:scope.companyId,work_start,work_end,expected_work_schedule:expected});
    const before=(expected.work_start??"…")+" / "+(expected.work_end??"…");
    const after=work_start+" / "+work_end;
    message.textContent=copy(`${active.company.name}: من ${before} إلى ${after}. أكّد الحفظ لو المواعيد دي صح.`,
      `${active.company.name}: ${before} → ${after}. Confirm to save.`);
    confirm.hidden=false;
  });
  confirm.addEventListener("click",async()=>{
    if(!visible()||!intent||finished||pending)return;
    const body=intent;
    pending=true;lock();
    const session=async()=>{
      const {data,error}=await supabase.auth.getSession(),s=data?.session;
      if(error||s?.user?.id!==userId||typeof s.access_token!=="string"||!s.access_token)return null;
      return s.access_token;
    };
    try{
      const token=await session();
      if(!visible())return;
      if(!token)throw Error("Missing session");
      const {data,error}=await supabase.functions.invoke("admin-update-company-settings",{
        body,headers:{Authorization:"Bearer "+token}
      });
      if(!visible())return;
      const currentToken=await session();
      if(!visible())return;
      if(currentToken!==token)throw Error("Session changed");
      const saved=data?.work_schedule;
      if(error||data?.success!==true||saved?.company_id!==scope.companyId||saved.timezone!==expected.timezone||
        !minuteEquals(saved.work_start,body.work_start)||!minuteEquals(saved.work_end,body.work_end))throw Error("Unconfirmed");
      onSaved(body.work_start,body.work_end);
      message.textContent=copy("المواعيد اتحفظت. حدّث الصفحة لو هتعدّلها تاني.","Hours saved. Reload this page before making another change.");
    }catch{
      if(visible())message.textContent=copy("الحفظ مش متأكد. حدّث الصفحة وراجع المواعيد قبل أي محاولة جديدة.","Save not confirmed. Reload the page and review the current hours before trying again.");
    }
  });
}
