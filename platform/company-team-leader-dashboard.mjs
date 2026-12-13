import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";
import {loadCompanyTeamLeaderTeams,loadCompanyTeamLeaderMembers,loadCompanyTeamLeaderAttendance} from "./company-team-leader-roster-client.mjs";
const EVENT="teamhub:company-context-change";

export function installTeamLeaderDashboard({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_TEAM_LEADER_DASHBOARD_ENABLED===true,
  attendanceEnabled=windowRef?.TEAMHUB_COMPANY_TEAM_LEADER_ATTENDANCE_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true||!supabase?.auth?.getSession)return null;
  const doc=windowRef.document,host=doc?.getElementById("teamLeaderDashboardSection");
  if(!host)return null;
  const make=(tag,text)=>{const x=doc.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  const title=make("h2"),summary=make("p"),signOut=make("button"),workspace=make("label"),label=make("span"),
    companyChoice=make("select"),catalog=make("div"),members=make("div");
  signOut.type="button";signOut.className="btn sec";workspace.append(label,companyChoice);
  summary.setAttribute("role","status");host.append(title,workspace,summary,signOut,catalog,members);
  let actor=null,active=null,revision=0,selected=null,teamPage=0,memberRevision=0,switching=false,stopped=false;
  let attendanceRevision=0,attendanceCleanup=null;
  function clearAttendance(){++attendanceRevision;attendanceCleanup?.();attendanceCleanup=null;}
  const visible=()=>!host.hidden&&!host.classList.contains("hidden")&&doc.body?.dataset?.preview!=="1";
  const route=()=>{
    const snap=provider.getSnapshot(),value=resolveTenantDashboardRoute(snap,actor,{teamLeaderEnabled:true});
    return value?.shell==="team_leader"&&snap.company?.active?{snap,value,context:snap.company.active}:null;
  };
  function reset(){
    ++revision;++memberRevision;selected=null;clearAttendance();catalog.replaceChildren();members.replaceChildren();summary.textContent="";
    companyChoice.replaceChildren();workspace.hidden=true;
  }
  function button(parent,copy,action){
    const b=make("button",copy);b.type="button";b.className="btn sec";b.addEventListener("click",action);parent.append(b);return b;
  }
  function refreshHeader(snap){
    title.textContent=tr("لوحة قائد الفريق","Team leader dashboard");
    label.textContent=tr("الشركة ","Workspace ");
    signOut.textContent=tr("تسجيل الخروج","Sign out");
    if(!snap)return;
    const choices=snap.company?.companies??[],company=snap.gate.companyId;
    companyChoice.replaceChildren();
    for(const row of choices){
      if(row.role!=="team_leader")continue;
      const opt=make("option",row.name);opt.value=row.id;companyChoice.append(opt);
    }
    companyChoice.value=company;
    workspace.hidden=companyChoice.options.length<=1;
    companyChoice.disabled=switching||companyChoice.options.length<=1;
  }
  function mountAttendance(team,parent,scopeCurrent){
    clearAttendance();
    const box=make("section"),label=make("label",tr("يوم الحضور","Attendance work date")),day=make("input");
    const status=make("p"),result=make("ul");
    day.type="date";day.min="2000-01-01";day.max="2100-12-31";label.append(day);
    status.setAttribute("role","status");
    box.append(make("h4",tr("ملخص حضور الفريق","Team attendance summary")),label);
    const open=button(box,tr("اعرض ملخص الحضور","Show attendance summary"),()=>void read());
    open.disabled=true;
    box.append(status,result);parent.append(box);
    function clear(){
      ++attendanceRevision;result.replaceChildren();status.textContent="";open.disabled=!day.value;
    }
    day.oninput=clear;
    async function read(){
      clear();
      const value=day.value,ticket=attendanceRevision;
      const current=()=>scopeCurrent()&&ticket===attendanceRevision&&day.value===value;
      if(!value||!current())return;
      open.disabled=true;status.textContent=tr("جارٍ تحميل ملخص الحضور…","Loading attendance summary…");
      try{
        const data=await loadCompanyTeamLeaderAttendance({provider,supabase,teamId:team.id,workDate:value,current});
        if(!current())return;
        if(!data?.isCurrent())throw Error("Attendance session changed");
        const copy=[["members",tr("أعضاء الفريق","Team members")],["checked_in",tr("حاضر","Checked in")],
          ["on_break",tr("في استراحة","On break")],["checked_out",tr("انصرف","Checked out")],
          ["no_recorded_checkin",tr("مفيش حضور متسجل","No recorded check-in")]];
        for(const [key,label] of copy)result.append(make("li",label+": "+data.counts[key]));
        status.textContent=tr("عدم تسجيل الحضور مش معناه غياب.","No recorded check-in does not mean absent.");
      }catch{if(current())status.textContent=tr("ملخص الحضور مش متاح.","Attendance summary is unavailable.");}
      finally{if(current())open.disabled=false;}
    }
    const sessionObserver=supabase.auth.onAuthStateChange?.(event=>{
      if(event!=="INITIAL_SESSION"&&scopeCurrent())clear();
    });
    attendanceCleanup=()=>{box.remove();sessionObserver?.data?.subscription?.unsubscribe();};
  }
  async function loadMembers(team,page=0){
    const captured=active,ticket=revision,memberTicket=++memberRevision;
    selected=team;clearAttendance();members.replaceChildren();
    const heading=make("h3",tr("أعضاء ","Members of ")+team.name),status=make("p",tr("جارٍ تحميل أعضاء الفريق…","Loading team members…"));
    status.setAttribute("role","status");members.append(heading,status);
    const current=()=>!stopped&&visible()&&active===captured&&route()?.context===captured&&ticket===revision&&
      memberRevision===memberTicket&&selected===team;
    try{
      const result=await loadCompanyTeamLeaderMembers({provider,supabase,teamId:team.id,page,current});
      if(!result?.isCurrent()||!current())return;
      if(!result.rows.length)status.textContent=tr("مفيش أعضاء في الصفحة دي.","No members on this page.");
      else{
        status.textContent="";
        const list=make("ul");
        for(const row of result.rows){const li=make("li",row.name??tr("عضو الفريق","Team member"));li.dir="auto";list.append(li);}
        members.append(list);
      }
      if(attendanceEnabled===true)mountAttendance(team,members,current);
      if(page>0)button(members,tr("الأعضاء السابقين","Previous members"),()=>{if(current())void loadMembers(team,page-1);});
      if(result.hasNext)button(members,tr("الأعضاء التاليين","Next members"),()=>{if(current())void loadMembers(team,page+1);});
    }catch{if(current())status.textContent=tr("تعذر عرض أعضاء الفريق.","Could not load this roster.");}
  }
  async function loadTeams(page=0){
    const captured=active,ticket=++revision;++memberRevision;selected=null;
    clearAttendance();catalog.replaceChildren();members.replaceChildren();teamPage=page;
    summary.textContent=tr("جارٍ تحميل الفرق المخصصة ليك…","Loading your assigned teams…");
    const current=()=>!stopped&&visible()&&active===captured&&route()?.context===captured&&ticket===revision;
    try{
      const result=await loadCompanyTeamLeaderTeams({provider,supabase,page,current});
      if(!result?.isCurrent()||!current())return;
      summary.textContent=result.rows.length?tr("اختار فريق عشان تشوف أعضاؤه.","Choose a team to view its members."):
        tr("مفيش فرق مخصصة ليك في الصفحة دي.","No assigned teams on this page.");
      for(const team of result.rows){
        button(catalog,team.name+" · "+team.memberCount,()=>{if(current())void loadMembers(team);});
      }
      if(page>0)button(catalog,tr("الفرق السابقة","Previous teams"),()=>{if(current())void loadTeams(page-1);});
      if(result.hasNext)button(catalog,tr("الفرق التالية","Next teams"),()=>{if(current())void loadTeams(page+1);});
      button(catalog,tr("حدّث الفرق","Refresh teams"),()=>{if(current())void loadTeams(teamPage);});
    }catch{
      if(current()){
        summary.textContent=tr("تعذر عرض فرق الشركة دي.","Could not load teams for this workspace.");
        button(catalog,tr("إعادة تحميل الفرق","Retry teams"),()=>{if(current())void loadTeams(page);});
      }
    }
  }
  function sync(){
    if(stopped)return;
    const current=route(),snap=provider.getSnapshot();
    if(!current||!visible()){
      reset();active=null;refreshHeader(null);
      if(snap.userId!==actor||snap.gate?.decision==="blocked"||snap.gate?.decision==="login"||
        (snap.gate?.decision==="open_dashboard"&&snap.gate?.role!=="team_leader"))actor=null;
      return;
    }
    refreshHeader(current.snap);
    if(active!==current.context){
      active=current.context;
      void loadTeams();
    }
  }
  companyChoice.onchange=async()=>{
    const current=route(),id=companyChoice.value,user=actor;
    if(!visible()||switching||!current||id===current.value.companyId||
      !current.snap.company.companies.some(row=>row.id===id&&row.role==="team_leader"))return;
    switching=true;reset();active=null;refreshHeader(current.snap);
    try{await provider.selectCompany(id);}
    catch{if(actor===user)summary.textContent=tr("تعذر تغيير الشركة.","Could not switch workspaces.");}
    finally{switching=false;if(actor===user)sync();}
  };
  signOut.onclick=async()=>{
    const current=route();
    if(!current||stopped||!visible())return;
    const user=actor;
    reset();active=null;actor=null;
    try{
      const {data}=await supabase.auth.getSession();
      if(data?.session?.user?.id!==user)return;
      const {error}=await supabase.auth.signOut({scope:"local"});
      if(error)throw error;
    }catch{if(provider.getSnapshot()?.userId===user){actor=user;sync();}}
  };
  const lang=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(()=>{
    if(visible()&&route()){reset();active=null;sync();}
  }):null;
  lang?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(EVENT,sync);
  return Object.freeze({
    open(user){actor=user;if(!route()||!visible()){actor=null;return false;}sync();return true;},
    destroy(){stopped=true;reset();actor=active=null;host.replaceChildren();lang?.disconnect();windowRef.removeEventListener(EVENT,sync);},
  });
}
