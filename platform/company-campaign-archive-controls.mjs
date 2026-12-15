import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const stamp=/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)(?![\s\S])/;
const exactTime=value=>typeof value==="string"&&stamp.test(value);

export function mountCompanyCampaignArchive({host,provider,supabase,campaign,category,isCurrent,onSaved,onRefresh,copy}){
  const scope=captureCompanyAdminScope(provider),snap=provider.getSnapshot(),active=snap.company?.active;
  const actor=snap.userId;
  if(snap.authStatus!=="authenticated"||active?.actor?.user_id!==actor||active.actor.company_id!==scope.companyId||
    active.actor.role!==snap.gate.role||active.company?.id!==scope.companyId||!active.company.slug||
    active.company.slug==="el-lithy-group"||campaign.company_id!==scope.companyId||
    typeof campaign.campaign_id!=="string"||!id.test(campaign.campaign_id)||campaign.status!=="closed")return;
  const archive=category==="closed"&&campaign.archived_at===null;
  if(!archive&&!(category==="archived"&&exactTime(campaign.archived_at)))return;
  const body=Object.freeze({company_id:scope.companyId,campaign_id:campaign.campaign_id,action:archive?"archive":"restore",
    expected_archived_at:campaign.archived_at,confirmed:true});
  const visible=()=>host.isConnected&&scope.isCurrent()&&isCurrent();
  const doc=host.ownerDocument;
  const controls=doc.createElement("div");controls.className="monthly-report-actions";
  const button=(label,hidden=false)=>{
    const b=doc.createElement("button");b.type="button";b.className="btn sec";b.textContent=label;b.hidden=hidden;
    controls.append(b);return b;
  };
  const review=button(archive?copy("أرشفة","Archive"):copy("استعادة","Restore"));
  const confirm=button(archive?copy("أكّد الأرشفة","Confirm archive"):copy("أكّد الاستعادة","Confirm restore"),true);
  const cancel=button(copy("إلغاء","Cancel"),true);
  const refresh=button(copy("حدّث الحملات","Refresh campaigns"),true);
  const status=doc.createElement("p");status.setAttribute("role","status");
  host.append(controls,status);
  let reviewed=false,attempted=false;
  review.addEventListener("click",()=>{
    if(!visible()||attempted)return;
    reviewed=true;review.disabled=true;confirm.hidden=cancel.hidden=false;
    const company=active.company.name, title=campaign.title;
    status.textContent=archive
      ?copy(`أرشفة «${title}» في «${company}»؟ التقارير هتفضل محفوظة.`,`Archive “${title}” in “${company}”? Reports will be preserved.`)
      :copy(`استعادة «${title}» في «${company}»؟ الحملة هتفضل مقفولة.`,`Restore “${title}” in “${company}”? It will stay closed.`);
  });
  cancel.addEventListener("click",()=>{
    if(!visible()||attempted)return;
    reviewed=false;review.disabled=false;confirm.hidden=cancel.hidden=true;status.textContent="";
  });
  refresh.addEventListener("click",()=>{if(visible()&&attempted)onRefresh();});
  confirm.addEventListener("click",async()=>{
    if(!visible()||!reviewed||attempted)return;
    attempted=true;confirm.hidden=cancel.hidden=true;
    status.textContent=copy("جارٍ تأكيد التغيير…","Confirming campaign change…");
    const tokenForActor=async()=>{
      const {data,error}=await supabase.auth.getSession(),s=data?.session;
      return !error&&s?.user?.id===actor&&typeof s.access_token==="string"&&s.access_token?s.access_token:null;
    };
    try{
      const token=await tokenForActor();
      if(!visible())return;
      if(!token)throw Error("Session unavailable");
      const {data,error}=await supabase.functions.invoke("company-campaign-archive",{
        body,headers:{Authorization:"Bearer "+token}
      });
      if(!visible())return;
      const currentToken=await tokenForActor();
      if(!visible())return;
      if(currentToken!==token||error||data?.company_id!==body.company_id||data.campaign_id!==body.campaign_id||
        data.status!=="closed"||(archive?!exactTime(data.archived_at):data.archived_at!==null))throw Error("Unconfirmed");
      onSaved(archive?copy("الحملة اتأرشفت. التقارير لسه محفوظة.","Campaign archived. Reports were preserved."):
        copy("الحملة رجعت للقائمة المغلقة.","Campaign restored to the closed list."));
    }catch{
      if(!visible())return;
      status.textContent=copy("التغيير مش متأكد. حدّث الحملات وراجع الحالة قبل أي محاولة تانية.",
        "Change not confirmed. Refresh campaigns and check the current status before trying again.");
      refresh.hidden=false;
    }
  });
}
