import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function mountCompanyTeamCreate({host,provider,supabase,current,enabled,refresh,tr}) {
  if(!enabled()||!current())return;
  let scope;
  try{scope=captureCompanyAdminScope(provider);}catch{return;}
  const snapshot=provider.getSnapshot();
  const userId=snapshot.userId;
  const companyName=snapshot.company.active.company?.name?.trim();
  if(snapshot.authStatus!=="authenticated"||!companyName)return;
  const form=host.ownerDocument.createElement("form");
  form.className="stack";
  const make=(tag,text)=>{
    const el=host.ownerDocument.createElement(tag);
    if(text)el.textContent=text;
    return el;
  };
  const hint=make("p",tr("الفريق الجديد هيتسجّل في: ","New team will be created in: ")+companyName);
  const name=make("input"), description=make("textarea");
  name.required=true;
  name.maxLength=100;
  description.maxLength=500;
  const nameLabel=make("label",tr("اسم الفريق","Team name"));
  nameLabel.append(name);
  const descriptionLabel=make("label",tr("الوصف (اختياري)","Description (optional)"));
  descriptionLabel.append(description);
  const button=make("button",tr("إنشاء فريق","Create team"));
  button.className="btn";
  button.type="submit";
  const outcome=make("p");
  outcome.setAttribute("role","status");
  form.append(hint,nameLabel,descriptionLabel,button,outcome);
  host.append(form);
  let pending=false,uncertain=false;
  const active=()=>form.isConnected&&enabled()&&current()&&scope.isCurrent()&&
    provider.getSnapshot().authStatus==="authenticated";
  const show=(ar,en)=>{outcome.textContent=tr(ar,en);};
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(pending||uncertain||!active())return;
    const normalizedName=name.value.trim(), normalizedDescription=description.value.trim()||null;
    if(!normalizedName||normalizedName.length>100||(normalizedDescription?.length??0)>500){
      show("اكتب اسم فريق صالح (حتى ١٠٠ حرف) ووصف لحد ٥٠٠ حرف.","Enter a team name up to 100 characters and a description up to 500.");
      return;
    }
    pending=true;
    button.disabled=name.disabled=description.disabled=true;
    show("جارٍ إنشاء الفريق…","Creating team…");
    let sent=false;
    try{
      const {data:sessionData,error:sessionError}=await supabase.auth.getSession();
      if(!active())return;
      const session=sessionData?.session;
      if(sessionError||session?.user?.id!==userId||typeof session.access_token!=="string"||!session.access_token.trim()){
        show("سجّل دخول تاني قبل إنشاء الفريق.","Sign in again before creating a team.");
        return;
      }
      sent=true;
      const {data,error}=await supabase.functions.invoke("company-team-manage",{
        headers:{Authorization:"Bearer "+session.access_token},
        body:{action:"create_team",company_id:scope.companyId,name:normalizedName,description:normalizedDescription},
      });
      if(!active())return;
      if(error?.context?.status===409){
        const failure=await error.context.json();
        if(!active())return;
        if(failure?.code==="TEAM_NAME_TAKEN"){
          show("اسم الفريق ده موجود بالفعل.","That team name already exists.");
          return;
        }
      }
      if(error?.context?.status===403){
        show("إنشاء الفرق مش متاح لحسابك دلوقتي.","Team creation is not available for this account right now.");
        return;
      }
      const team=data?.team;
      if(error||data?.success!==true||team?.company_id!==scope.companyId||!UUID.test(team.id??"")||
         team.name!==normalizedName||team.description!==normalizedDescription||team.status!=="active"){
        throw new Error("Unconfirmed team receipt");
      }
      form.reset();
      show("تم إنشاء الفريق.","Team created.");
      void refresh();
    }catch{
      if(!active())return;
      if(sent){
        uncertain=true;
        show("إنشاء الفريق ما اتأكدش. راجع قائمة الفرق قبل ما تحاول تاني.","Team creation was not confirmed. Check the team list before trying again.");
        void refresh();
      }else{
        show("تعذّر التحقق من تسجيل الدخول. جرّب تاني.","Could not verify sign-in. Try again.");
      }
    }finally{
      pending=false;
      if(active())button.disabled=name.disabled=description.disabled=uncertain;
    }
  });
}
