/** Opt-in tenant entry guard. No legacy/profile data is fetched here. */
const REVOKED=new Set(["account_inactive","no_active_membership","auth_required"]);
export function resolveTenantDashboardRoute(snapshot,userId,{teamLeaderEnabled=false}={}){
  const gate=snapshot?.gate,active=snapshot?.company?.active;
  if(snapshot?.authStatus!=="authenticated"||!userId||snapshot.userId!==userId||gate?.allowed!==true||
    gate.decision!=="open_dashboard"||!gate.companyId||active?.actor?.user_id!==userId||
    active.actor.company_id!==gate.companyId||active.company?.id!==gate.companyId||active.actor.role!==gate.role)return null;
  const shell=gate.role==="member"?"employee":["owner","admin"].includes(gate.role)?"manager":gate.role==="team_leader"&&teamLeaderEnabled===true?"team_leader":null;
  return shell?Object.freeze({shell,role:gate.role,companyId:gate.companyId,
    employeeCode:typeof active.actor.employee_code==="string"?active.actor.employee_code:"",
    jobTitle:typeof active.company.job_title==="string"?active.company.job_title.trim():""}):null;
}

export function installCompanyDashboardEntry({windowRef=globalThis.window,provider,onAccessRevoked=()=>{},onWorkspaceChanged=()=>{},
  teamLeaderEnabled=windowRef?.TEAMHUB_COMPANY_TEAM_LEADER_DASHBOARD_ENABLED===true}={}){
  if(provider?.enabled!==true)return null;
  const resolve=(snapshot,userId)=>resolveTenantDashboardRoute(snapshot,userId,{teamLeaderEnabled});
  const isOpen=(snapshot,userId)=>!!resolve(snapshot,userId);
  const doc=windowRef.document,form=doc.getElementById("loginForm"),login=doc.getElementById("loginSection");
  if(!form||!login)throw new Error("Missing workspace login surface.");
  const box=doc.createElement("section");
  box.className="card";box.setAttribute("data-company-dashboard-entry","");box.hidden=true;
  login.append(box);
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  let pending=null,entered=null,selecting=false;
  const hide=()=>{
    box.hidden=true;box.replaceChildren();form.hidden=false;form.inert=false;
  };
  function settle(error){
    const run=pending;
    if(!run)return;
    pending=null;selecting=false;clearTimeout(run.timer);hide();
    if(error)run.reject(error);else run.resolve();
  }
  const message=reason=>reason==="account_inactive"?
    tr("تم إيقاف حسابك عن استخدام TEAMHUB حاليًا.","Your access to TEAMHUB is currently suspended."):
    reason==="no_active_membership"?tr("لا توجد عضوية شركة نشطة لحسابك.","Your account has no active company access."):
      tr("تعذر التحقق من الشركة. سجّل الدخول وحاول مرة أخرى.","Workspace access could not be verified. Sign in and try again.");
  function renderChoices(snapshot,run){
    if(!selecting&&run.timer){clearTimeout(run.timer);run.timer=null;}
    box.hidden=false;form.hidden=true;form.inert=true;
    doc.body.classList.add("el-app-ready");
    const title=doc.createElement("h2");
    title.textContent=tr("اختار الشركة","Choose your workspace");
    const status=doc.createElement("p");
    status.setAttribute("role","status");
    status.textContent=selecting?tr("جارٍ التحقق من الشركة…","Verifying workspace access…"):
      ["company_access_denied","company_settings_not_ready"].includes(snapshot.company?.reason)?
      tr("الشركة دي مش متاحة دلوقتي. اختار شركة تانية.","That workspace is unavailable. Choose another company."):"";
    box.replaceChildren(title,status);
    for(const offered of snapshot.company?.companies??[]){
      const button=doc.createElement("button");button.type="button";button.textContent=offered.name;
      button.disabled=selecting;
      button.onclick=async()=>{
        const current=provider.getSnapshot();
        if(pending!==run||selecting||current.userId!==run.userId||current.gate.decision!=="select_company"||
          !current.company?.companies?.some(item=>item.id===offered.id))return;
        selecting=true;
        renderChoices(current,run);
        run.timer=setTimeout(()=>settle(new Error(message())),10000);
        try{
          await provider.selectCompany(offered.id);
          if(pending===run&&provider.getSnapshot().gate?.decision==="select_company"){
            selecting=false;
            sync();
          }
        }catch{if(pending===run)settle(new Error(message()));}
      };
      box.append(button);
    }
    const cancel=doc.createElement("button");cancel.type="button";cancel.disabled=selecting;
    cancel.textContent=tr("رجوع لتسجيل الدخول","Back to sign-in");
    cancel.onclick=()=>{if(pending===run&&!selecting)settle(new Error(tr("اختيار الشركة اتلغى.","Workspace selection cancelled.")));};
    box.append(cancel);
  }
  function sync(){
    const snapshot=provider.getSnapshot(),reason=snapshot.gate?.reason;
    if(entered){
      const route=resolve(snapshot,entered.userId);
      const roleChanged=snapshot.gate?.decision==="open_dashboard"&&route?.role!==entered.role;
      const employeeChanged=route&&route.companyId===entered.companyId&&route.employeeCode!==entered.employeeCode;
      if(roleChanged||employeeChanged||snapshot.userId!==entered.userId||["blocked","login","select_company"].includes(snapshot.gate?.decision)){
        const previous=entered.userId;entered=null;
        onAccessRevoked(roleChanged?
          tr("اتغيّر دورك في الشركة. سجّل الدخول من جديد.","Your workspace role changed. Sign in again."):message(reason),
          snapshot.userId===previous&&(roleChanged||employeeChanged||REVOKED.has(reason)),previous);
      }else if(route&&(route.companyId!==entered.companyId||route.jobTitle!==entered.jobTitle)){
        entered={...route,userId:entered.userId};
        onWorkspaceChanged(route);
      }
    }
    const run=pending;if(!run)return;
    if(snapshot.userId&&snapshot.userId!==run.userId){settle(new Error(message()));return;}
    if(snapshot.userId===run.userId)run.seen=true;
    if(isOpen(snapshot,run.userId)){settle();return;}
    if(snapshot.userId===run.userId&&snapshot.gate?.decision==="open_dashboard"){
      settle(new Error(tr("لوحة الدور ده لسه مش متاحة.","This workspace role does not have a dashboard yet.")));return;
    }
    if(snapshot.userId===run.userId&&snapshot.gate?.decision==="select_company"){renderChoices(snapshot,run);return;}
    if(snapshot.gate?.decision==="blocked"||(run.seen&&snapshot.authStatus==="unauthenticated")){
      settle(new Error(message(reason)));
    }
  }
  windowRef.addEventListener("teamhub:company-context-change",sync);
  return Object.freeze({
    async awaitAccess(userId){
      if(!userId)throw new Error(message());
      if(pending)throw new Error(tr("اختيار الشركة جاري بالفعل.","Workspace selection is already in progress."));
      if(isOpen(provider.getSnapshot(),userId))return;
      await new Promise((resolve,reject)=>{
        pending={userId,resolve,reject,seen:false,timer:setTimeout(()=>settle(new Error(message())),10000)};
        sync();
      });
    },
    getRoute(userId){return resolve(provider.getSnapshot(),userId);},
    enter(userId){
      const route=resolve(provider.getSnapshot(),userId);
      if(!route)return null;
      entered={...route,userId};return route;
    },
    destroy(){
      windowRef.removeEventListener("teamhub:company-context-change",sync);
      entered=null;settle(new Error(message()));box.remove();
    },
  });
}
