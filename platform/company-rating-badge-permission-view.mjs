import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

export function captureBadgePermissionScope(provider,supabase){
  const admin=captureCompanyAdminScope(provider),snap=provider.getSnapshot(),active=snap.company?.active;
  const actor=snap.userId,companyId=admin.companyId;
  if(snap.authStatus!=="authenticated"||active?.actor?.user_id!==actor||active.actor.company_id!==companyId||
    active.company?.id!==companyId||typeof active.company.name!=="string"||!active.company.name.trim())
    throw new Error("Verify the selected company.");
  const isCurrent=()=>admin.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  async function call(body,activeView){
    const current=()=>isCurrent()&&activeView();
    const token=async()=>{
      if(!current())return null;
      const {data,error}=await supabase.auth.getSession();
      if(!current())return null;
      const session=data?.session;
      if(error||session?.user?.id!==actor||typeof session.access_token!=="string"||!session.access_token)
        throw new Error("Badge permission session changed.");
      return session.access_token;
    };
    const bearer=await token();
    if(!bearer||!current())return null;
    const {data,error}=await supabase.functions.invoke("company-employee-ratings",{
      headers:{Authorization:"Bearer "+bearer},body:{...body,company_id:companyId},
    });
    if(!await token())return null;
    if(error)throw error;
    if(!data||Object.keys(data).length!==1||typeof data.allowed!=="boolean"||
      (body.action==="set_badge_permission"&&data.allowed!==body.allowed))throw new Error("Badge permission not confirmed.");
    return data.allowed;
  }
  return Object.freeze({companyName:active.company.name,isCurrent,
    read:(activeView=()=>true)=>call({action:"get_badge_permission"},activeView),
    set(allowed,activeView=()=>true){
      if(typeof allowed!=="boolean")throw new Error("Invalid badge permission.");
      return call({action:"set_badge_permission",allowed},activeView);
    },
  });
}

export function installCompanyRatingBadgePermission({
  windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_COMPANY_RATING_BADGE_SETTINGS_ENABLED===true,
  canAllow=windowRef?.TEAMHUB_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED===true,
}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document,section=doc?.getElementById("employeesSection");
  if(!section||!doc?.createElement)return null;
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  const el=tag=>doc.createElement(tag);
  const panel=el("details"),heading=el("summary"),workspace=el("p"),status=el("p"),allow=el("button"),disable=el("button"),retry=el("button");
  panel.className="card";panel.setAttribute("data-company-rating-badge-permission","");
  status.setAttribute("role","status");
  for(const button of [allow,disable,retry]){button.type="button";button.className="btn sec";}
  panel.append(heading,workspace,status,allow,disable,retry);section.append(panel);
  let scope=null,ticket=0,destroyed=false,state=null,busy=false,note="";
  const sectionOpen=()=>!section.classList.contains("hidden")&&doc.body?.dataset?.preview!=="1";
  const visible=version=>!destroyed&&version===ticket&&panel.open&&sectionOpen()&&scope?.isCurrent();
  function draw(){
    heading.textContent=tr("سماح الشركة بشارات التقييم","Company rating badge permission");
    workspace.textContent=scope?tr("الشركة: ","Workspace: ")+scope.companyName:"";
    status.textContent=note||(state===null?"":state?
      tr("الشركة سامحة بالاختيار. النشر لسه بقرار كل موظف.","The workspace permits badges; each employee must still opt in."):
      tr("الشركة مش سامحة بعرض الشارات.","The workspace does not permit badges."));
    allow.textContent=tr("اسمح باختيار الشارات","Allow employees to choose badges");
    disable.textContent=tr("امنع عرض الشارات","Turn off badges");
    retry.textContent=tr("حدّث حالة السماح","Refresh permission");
    allow.hidden=canAllow!==true||state!==false||busy;
    disable.hidden=state!==true||busy;
    retry.disabled=busy;
  }
  function reset(){++ticket;state=null;note="";busy=false;draw();}
  function sync(){
    if(destroyed)return;
    if(!sectionOpen()||!scope?.isCurrent()){
      scope=null;panel.open=false;reset();
      if(sectionOpen())try{scope=captureBadgePermissionScope(provider,supabase);}catch{ /* No trusted admin. */ }
    }
    panel.hidden=!scope;draw();
  }
  async function change(intent){
    if(busy||!visible(ticket))return;
    const pinned=scope,current=ticket,active=()=>visible(current)&&pinned.isCurrent();
    if(typeof intent==="boolean"){
      if(state!==!intent||(intent&&canAllow!==true)||typeof windowRef.confirm!=="function")return;
      const copy=intent?
        tr("تسمح لموظفي "+pinned.companyName+" باختيار عرض درجاتهم؟ التقييمات الخاصة مش هتتنشر تلقائيًا.",
          "Allow employees at "+pinned.companyName+" to choose to display their scores? Private ratings are not published automatically."):
        tr("توقف شارات "+pinned.companyName+"؟ الموظفون لازم يختاروا تاني لو سمحت بها بعد كده.",
          "Turn off badges for "+pinned.companyName+"? Employees must opt in again if this is re-enabled.");
      if(!windowRef.confirm(copy)||!active())return;
    }
    busy=true;note=tr("جارٍ التحقق…","Checking…");draw();
    try{
      const result=typeof intent==="boolean"?await pinned.set(intent,active):await pinned.read(active);
      if(!active()||result===null)return;
      state=result;note="";
    }catch{
      if(!active())return;
      state=null;note=tr("مقدرناش نأكد الحالة. حدّثها قبل أي تغيير.","Could not confirm permission. Refresh before making a change.");
    }finally{if(active()){busy=false;draw();}}
  }
  allow.addEventListener("click",()=>change(true));
  disable.addEventListener("click",()=>change(false));
  retry.addEventListener("click",()=>change());
  panel.addEventListener("toggle",()=>panel.open?change():reset());
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  if(doc.documentElement)observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  sync();
  return Object.freeze({destroy(){destroyed=true;reset();scope=null;panel.remove();observer?.disconnect();
    windowRef.removeEventListener("teamhub:company-context-change",sync);}});
}
