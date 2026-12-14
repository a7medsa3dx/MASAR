import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId=value=>typeof value==="string"&&UUID.test(value);
const PAGE=25, MAX_PAGE=999;

export async function loadCompanyTeamStaff({provider,supabase,companyId,teamId,page=0,current=()=>true,removalEnabled=()=>false}){
  const scope=captureCompanyAdminScope(provider), snap=provider.getSnapshot(), expectedUser=snap.userId;
  const active=snap.company.active;
  if(!isId(teamId)||scope.companyId!==companyId||!Number.isInteger(page)||page<0||page>MAX_PAGE||
     snap.authStatus!=="authenticated"||active.ok!==true||active.company?.id!==companyId||
     active.actor?.company_id!==companyId||active.actor.user_id!==expectedUser||active.actor.role!==snap.gate.role)
    throw new Error("Verify the selected company and team.");
  const still=()=>current()&&scope.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  const session=async()=>{
    if(!still())return null;
    const {data,error}=await supabase.auth.getSession();
    if(!still())return null;
    const s=data?.session;
    if(error||s?.user?.id!==expectedUser||s.user.is_anonymous===true||
       typeof s.access_token!=="string"||!s.access_token.trim())throw new Error("Verify the company session.");
    return s.access_token;
  };
  if(!await session()||!still())return null;
  const offset=page*PAGE;
  const {data,error}=await supabase.from("company_team_memberships").select("company_id,team_id,user_id")
    .eq("company_id",companyId).eq("team_id",teamId).eq("status","active").eq("team_role","member")
    .order("user_id",{ascending:true}).range(offset,offset+PAGE);
  if(!still())return null;
  if(error||!Array.isArray(data)||data.length>PAGE+1)throw new Error("Could not confirm the team assignments.");
  const seen=new Set();
  for(const row of data){
    if(row?.company_id!==companyId||row.team_id!==teamId||!isId(row.user_id)||seen.has(row.user_id))
      throw new Error("Team assignments do not match the selected company and team.");
    seen.add(row.user_id);
  }
  const result=(names,removal=null)=>Object.freeze({names:Object.freeze(names),page,
    hasNext:data.length>PAGE&&page<MAX_PAGE,isCurrent:still,removal});
  const bearer=await session();
  if(!bearer||!still())return null;
  if(!data.length)return result([]);
  // Use the existing admin-gated directory. Render only assigned active staff names, not the directory itself.
  const reply=await supabase.functions.invoke("company-member-admin-directory",{
    headers:{Authorization:"Bearer "+bearer},body:{company_id:companyId},
  });
  if(!still()||!await session()||!still())return null;
  if(reply.error||reply.data?.success!==true||reply.data.company_id!==companyId||!Array.isArray(reply.data.employees))
    throw new Error("Could not confirm the company directory.");
  const names=new Map(), labels=new Map(), assigned=new Set(data.slice(0,PAGE).map(row=>row.user_id));
  for(const row of reply.data.employees){
    if(!assigned.has(row?.id))continue;
    if(names.has(row.id)||typeof row.active!=="boolean"||
       (row.full_name!==null&&(typeof row.full_name!=="string"||row.full_name.length>120)))
      throw new Error("Invalid authorized directory row.");
    const name=row.active?row.full_name?.trim()||null:null;
    names.set(row.id,name);
    if(name&&removalEnabled()){
      const code=typeof row.employee_code==="string"&&/^[A-Za-z0-9_-]{1,32}$/.test(row.employee_code)?row.employee_code:"";
      labels.set(row.id,[name,code].filter(Boolean).join(" · "));
    }
  }
  const visibleNames=[...assigned].map(userId=>names.get(userId)).filter(Boolean);
  if(!removalEnabled()||typeof active.company.name!=="string"||!active.company.name.trim())return result(visibleNames);
  const count=new Map(), labelKey=label=>label.normalize("NFKC").toLowerCase();
  for(const label of labels.values())count.set(labelKey(label),(count.get(labelKey(label))??0)+1);
  const choices=Object.freeze([...labels].filter(([,label])=>count.get(labelKey(label))===1)
    .map(([id,label])=>Object.freeze({id,label})));
  const allowed=new Set(choices.map(x=>x.id));
  let busy=false;
  const remove=async employeeId=>{
    if(!still()||!removalEnabled())return null;
    if(!allowed.has(employeeId))throw new Error("Select a verified active team assignment.");
    if(busy)return null;
    busy=true;
    try{
      const token=await session();
      if(!token||!still()||!removalEnabled())return null;
      try{
        const response=await supabase.functions.invoke("company-team-manage",{
          headers:{Authorization:"Bearer "+token},
          body:{action:"remove_member",company_id:companyId,team_id:teamId,user_id:employeeId,team_role:"member"},
        });
        if(!still()||!removalEnabled()||!await session()||!still()||!removalEnabled())return null;
        if([401,403,404,409].includes(response.error?.context?.status))return "refresh";
        const a=response.data?.assignment;
        if(response.error||response.data?.success!==true||!isId(a?.id)||a.company_id!==companyId||a.team_id!==teamId||
           a.user_id!==employeeId||a.team_role!=="member"||a.status!=="left")return "uncertain";
        return "confirmed";
      }catch{return still()&&removalEnabled()?"uncertain":null;}
    }finally{busy=false;}
  };
  return result(visibleNames,Object.freeze({choices,remove,companyName:active.company.name}));
}

export function bindCompanyTeamStaff({details,provider,supabase,team,current,tr,assignmentEnabled=()=>false,removalEnabled=()=>false}){
  const {company_id:companyId,id:teamId}=team;
  const box=details.querySelector("[data-team-staff-result]");
  let ticket=0, pending=false;
  const locked=new Set();
  const status=removalEnabled()?box.ownerDocument.createElement("p"):null;
  if(status){status.setAttribute("role","status");details.insertBefore(status,box);}
  const report=(ar,en)=>{if(status)status.textContent=tr(ar,en);};
  const button=(label,listener,parent=box)=>{
    const node=box.ownerDocument.createElement("button");
    node.type="button";node.className="btn sec";node.textContent=label;node.onclick=listener;parent.append(node);return node;
  };
  async function load(page=0){
    const revision=++ticket, visible=()=>revision===ticket&&details.isConnected&&details.open&&current();
    if(!visible())return;
    box.textContent=tr("جارٍ تحميل أعضاء الفريق…","Loading team staff…");
    try{
      const roster=await loadCompanyTeamStaff({provider,supabase,companyId,teamId,page,current:visible,removalEnabled});
      if(!roster?.isCurrent()||!visible())return;
      box.replaceChildren();
      if(roster.names.length){
        const list=box.ownerDocument.createElement("ul");
        for(const name of roster.names){
          const li=box.ownerDocument.createElement("li");li.textContent=name;li.dir="auto";list.append(li);
        }
        box.append(list);
      }else box.textContent=tr("مفيش أسماء موظفين نشطين متاحة في الصفحة دي.","No active staff names are available on this page.");
      if(roster.removal?.choices.length&&removalEnabled()){
        const actions=box.ownerDocument.createElement("div");
        for(const row of roster.removal.choices){
          const control=button(tr("فك إسناد ","Remove assignment for ")+row.label,async()=>{
            if(!visible()||!roster.isCurrent()||!removalEnabled()||pending||locked.has(row.id))return;
            const confirm=box.ownerDocument.defaultView.confirm(tr(
              "فك إسناد الموظف ده من الفريق فقط؟ حسابه وعضويته في الشركة مش هيتغيّروا. ",
              "Remove this employee from this team only? The employee keeps their company account. "
            )+[roster.removal.companyName,team.name,row.label].join(" · "));
            if(!confirm||!visible()||!roster.isCurrent()||!removalEnabled())return;
            pending=true;control.disabled=true;
            report("جارٍ فك الإسناد…","Removing assignment…");
            let outcome;
            try{outcome=await roster.removal.remove(row.id);}
            catch{outcome="refresh";}
            finally{pending=false;}
            if(!visible()||!roster.isCurrent()||!removalEnabled()||!outcome)return;
            if(outcome==="confirmed")report("تم فك إسناد الموظف من الفريق.","Staff assignment removed.");
            else if(outcome==="refresh")report("الإسناد اتغيّر أو الصلاحية مش متاحة. راجع القائمة.","The assignment or permission changed. Check the roster.");
            else{
              locked.add(row.id);
              report("فك الإسناد ما اتأكدش. راجع قائمة الفريق قبل أي محاولة تانية.","Removal was not confirmed. Check the team roster before retrying.");
            }
            void load(page);
          },actions);
          control.disabled=pending||locked.has(row.id);
        }
        box.append(actions);
      }
      if(page>0)button(tr("الأعضاء السابقين","Previous staff"),()=>{if(visible())void load(page-1);});
      if(roster.hasNext)button(tr("الأعضاء التاليين","Next staff"),()=>{if(visible())void load(page+1);});
    }catch{
      if(!visible())return;
      box.textContent=tr("تعذّر تحميل أعضاء الفريق.","Could not load team staff.");
      button(tr("حاول تاني","Try again"),()=>{if(visible())void load(page);});
    }
  }
  let assignmentHost=null;
  if(assignmentEnabled()){
    assignmentHost=details.ownerDocument.createElement("div");details.append(assignmentHost);
    void import("./company-team-member-assignment.mjs").then(({mountCompanyTeamMemberAssignment})=>{
      const visible=()=>current()&&assignmentEnabled()&&assignmentHost.isConnected;
      if(!visible())return;
      mountCompanyTeamMemberAssignment({host:assignmentHost,provider,supabase,team,current:visible,
        canSubmit:()=>details.open,refreshRoster:()=>load(),tr});
    }).catch(()=>{
      if(current()&&assignmentEnabled()&&assignmentHost.isConnected)
        assignmentHost.textContent=tr("إسناد الموظفين مش متاح دلوقتي.","Staff assignment is unavailable right now.");
    });
  }
  details.ontoggle=()=>{
    if(details.open)void load();
    else {++ticket;box.replaceChildren();assignmentHost?.querySelector("details")?.removeAttribute("open");}
  };
}
