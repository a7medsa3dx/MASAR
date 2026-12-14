import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId=value=>typeof value==="string"&&UUID.test(value);

export async function prepareCompanyTeamMemberAssignment({provider,supabase,team,current=()=>true}){
  const scope=captureCompanyAdminScope(provider), snapshot=provider.getSnapshot();
  const {id:teamId,company_id:companyId}=team??{}, userId=snapshot.userId, active=snapshot.company.active;
  if(!isId(teamId)||scope.companyId!==companyId||active.ok!==true||active.company?.id!==companyId||
      active.actor?.company_id!==companyId||active.actor.user_id!==userId||active.actor.role!==snapshot.gate.role||
      snapshot.authStatus!=="authenticated")throw new Error("Verify the selected active team.");
  const still=()=>current()&&scope.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  const session=async()=>{
    if(!still())return null;
    const {data,error}=await supabase.auth.getSession();
    if(!still())return null;
    const s=data?.session;
    if(error||s?.user?.id!==userId||s.user.is_anonymous===true||typeof s.access_token!=="string"||!s.access_token.trim())
      throw new Error("Verify the signed-in company administrator.");
    return s.access_token;
  };
  const first=await session();
  if(!first||!still())return null;
  const result=await supabase.functions.invoke("company-member-admin-directory",{
    body:{company_id:companyId},headers:{Authorization:"Bearer "+first},
  });
  if(!still()||!await session()||!still())return null;
  const data=result.data;
  if(result.error||data?.success!==true||data.company_id!==companyId||!Array.isArray(data.employees))
    throw new Error("Could not verify the company employee directory.");
  const seen=new Set(),rows=[],labels=new Map();
  for(const row of data.employees){
    if(!isId(row?.id)||seen.has(row.id)||typeof row.active!=="boolean")throw new Error("Invalid employee directory.");
    seen.add(row.id);
    if(!row.active||row.id===userId)continue;
    const name=typeof row.full_name==="string"&&row.full_name.length<=120?row.full_name.trim():"";
    const code=typeof row.employee_code==="string"&&/^[A-Za-z0-9_-]{1,32}$/.test(row.employee_code)?row.employee_code:"";
    if(!name)continue;
    const label=[name,code].filter(Boolean).join(" · "), key=label.normalize("NFKC").toLowerCase();
    labels.set(key,(labels.get(key)??0)+1);
    rows.push({id:row.id,label,key});
  }
  // Do not offer ambiguous identical display labels.
  const choices=Object.freeze(rows.filter(row=>labels.get(row.key)===1).map(({id,label})=>Object.freeze({id,label})));
  const allowed=new Set(choices.map(row=>row.id));
  const assign=async employeeId=>{
    if(!still())return null;
    if(!allowed.has(employeeId))throw new Error("Select a verified active employee.");
    const bearer=await session();
    if(!bearer||!still())return null;
    try{
      const {data,error}=await supabase.functions.invoke("company-team-manage",{
        body:{action:"assign_member",company_id:companyId,team_id:teamId,user_id:employeeId,team_role:"member"},
        headers:{Authorization:"Bearer "+bearer},
      });
      if(!still())return null;
      if(!await session()||!still())return null;
      if(error?.context?.status===409){
        const body=await error.context.json();
        if(!still())return null;
        if(body?.code==="ALREADY_ASSIGNED")return "existing";
        if(["TEAM_ASSIGNMENT_CONFLICT","ASSIGNMENT_CHANGED","TARGET_ACCOUNT_INACTIVE"].includes(body?.code))return "refresh";
      }
      if([401,403,404].includes(error?.context?.status))return "refresh";
      const a=data?.assignment;
      return !error&&data?.success===true&&isId(a?.id)&&a.company_id===companyId&&a.team_id===teamId&&
        a.user_id===employeeId&&a.company_role==="member"&&a.team_role==="member"&&a.status==="active"?"confirmed":"uncertain";
    }catch{
      return still()?"uncertain":null;
    }
  };
  return Object.freeze({choices,companyName:active.company.name,isCurrent:still,assign});
}

export function mountCompanyTeamMemberAssignment({host,provider,supabase,team,current,canSubmit,refreshRoster,tr}){
  if(!current())return;
  const make=(tag,text)=>{
    const el=host.ownerDocument.createElement(tag);
    if(text)el.textContent=text;
    return el;
  };
  const details=make("details"), status=make("p"), form=make("form"), choices=make("select"),
    placeholder=tr("اختار موظف","Choose an employee"), label=make("label",tr("الموظف","Employee")),
    hint=make("p"), submit=make("button",tr("إسناد للفريق","Assign to team"));
  status.setAttribute("role","status");
  details.append(make("summary",tr("إسناد موظف للفريق","Assign a staff member")),status,form);
  choices.id="team-assignment-employee-"+team.id;label.htmlFor=choices.id;
  form.append(hint,label,choices,submit);host.append(details);
  submit.type="submit";submit.className="btn sec";choices.required=true;
  let lock=false,pending=false,ticket=0,record=null;
  const usable=()=>current()&&canSubmit()&&details.isConnected&&details.open;
  const update=()=>{
    const ready=usable()&&!pending&&!lock&&record?.isCurrent();
    choices.disabled=!ready;submit.disabled=!ready||!choices.value;
  };
  const show=(ar,en)=>{status.textContent=tr(ar,en);};
  const reset=()=>{record=null;choices.replaceChildren(make("option",placeholder));choices.firstChild.value="";update();};
  reset();
  details.ontoggle=async()=>{
    const request=++ticket;
    if(!details.open){reset();return;}
    if(pending||lock||!usable())return;
    reset();show("جارٍ تحميل الموظفين النشطين…","Loading active staff…");
    try{
      // The view may close during a write. The acknowledgement remains valid if the workspace itself is unchanged.
      const next=await prepareCompanyTeamMemberAssignment({provider,supabase,team,current});
      if(request!==ticket||!next?.isCurrent()||!usable())return;
      record=next;
      hint.textContent=tr("الفريق: ","Team: ")+team.name+" · "+next.companyName;
      for(const row of next.choices){
        const option=make("option",row.label);option.value=row.id;choices.append(option);
      }
      if(!next.choices.length)show("مفيش موظفين نشطين متاحين للإسناد.","No active staff are available to assign.");
      else status.textContent="";
      update();
    }catch{
      if(request===ticket&&usable())show("تعذّر تحميل الموظفين. اقفل وافتح القائمة عشان تحاول تاني.","Could not load staff. Close and reopen this panel to retry.");
    }
  };
  choices.onchange=update;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!usable()||pending||lock||!record?.isCurrent()||!choices.value)return;
    const employeeId=choices.value, prepared=record;
    pending=true;update();show("جارٍ إسناد الموظف…","Assigning staff member…");
    try{
      const outcome=await prepared.assign(employeeId);
      if(!prepared.isCurrent()||!outcome)return;
      if(outcome==="confirmed")show("تم إسناد الموظف للفريق.","Staff member assigned.");
      else if(outcome==="existing")show("الموظف موجود في الفريق بالفعل.","This staff member is already assigned.");
      else if(outcome==="refresh"){
        show("الإسناد ما تمّش. اقفل وافتح القائمة واعمل مراجعة قبل المحاولة.","No assignment was confirmed. Reopen this panel to refresh before trying again.");
        reset();
      }else{
        lock=true;
        show("الإسناد ما اتأكدش. راجع قائمة الفريق قبل إعادة المحاولة.","Assignment was not confirmed. Check the team roster before retrying.");
      }
      choices.value="";
      if(outcome!=="refresh")void refreshRoster();
    }catch{
      if(prepared.isCurrent())show("تعذّر التحقق من الجلسة. سجّل الدخول تاني.","Could not verify your session. Sign in again.");
    }finally{
      pending=false;
      if(current())update();
    }
  };
}
