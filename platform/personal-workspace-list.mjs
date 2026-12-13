const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LIMIT=100;

import {isWorkspaceAdmin,loadPersonalWorkspaceModules} from "./personal-workspace-modules.mjs";

async function exactToken(supabase,userId,isCurrent){
  if(!isCurrent())return null;
  const {data,error}=await supabase.auth.getSession();
  const session=data?.session;
  return !error&&isCurrent()&&session?.user?.id===userId&&session.user.is_anonymous!==true&&
    typeof session.access_token==="string"&&session.access_token ? session.access_token : null;
}

/** The existing RLS policies scope the list to the verified user's own memberships. */
export async function loadPersonalWorkspaces({supabase,userId,isCurrent,showModules=false,showEditor=false,showInbox=false,showSaleTypes=false,showCommissionSummary=false,showTargetReview=false,showReportsSetting=false}){
  const token=()=>exactToken(supabase,userId,isCurrent);
  if(!UUID.test(userId))return null;
  const before=await token();
  if(!before)return null;
  const {data,error}=await supabase.from("company_memberships").select(showModules||showEditor||showInbox||showSaleTypes||showCommissionSummary||showTargetReview||showReportsSetting?"role,companies!inner(id,name)":"companies!inner(id,name)")
    .eq("user_id",userId).eq("status","active").eq("companies.status","active")
    .order("company_id",{ascending:true}).limit(LIMIT+1);
  if(!isCurrent()||await token()!==before||!isCurrent()||error||!Array.isArray(data)||data.length>LIMIT+1)return null;
  const ids=new Set();
  const companies=data.map(entry=>entry?.companies);
  for(const row of companies){
    if(!row||typeof row.id!=="string"||!UUID.test(row.id)||typeof row.name!=="string"||
      !row.name.trim()||ids.has(row.id))return null;
    ids.add(row.id);
  }
  const items=companies.slice(0,LIMIT).map((row,index)=>({
    id:row.id,name:row.name,canViewModules:showModules&&isWorkspaceAdmin(data[index]?.role),
    canEditPublicPage:showEditor&&isWorkspaceAdmin(data[index]?.role),
    ...(showSaleTypes?{canEditSaleTypes:isWorkspaceAdmin(data[index]?.role)}:{}),
    ...(showReportsSetting?{canEditReportsSetting:isWorkspaceAdmin(data[index]?.role)}:{}),
    ...(showTargetReview?{canViewTargetReview:isWorkspaceAdmin(data[index]?.role)}:{}),
    ...(showCommissionSummary?{canViewCommissionSummary:isWorkspaceAdmin(data[index]?.role)}:{}),
    canSeeInterest:showInbox&&data[index]?.role==="owner",
  })).sort((a,b)=>a.name.localeCompare(b.name));
  return {items,truncated:data.length>LIMIT};
}

export function mountPersonalWorkspaceList({root,windowRef,supabase,userId,locale,isCurrent,showModules=false,mountPublicPageEditor,mountInterestInbox,mountSaleTypes,mountCommissionSummary,mountTargetReview,mountReportsSetting}){
  const doc=root.ownerDocument;
  root.classList.add("personal-workspace-list");
  const t=(ar,en)=>locale==="en"?en:ar;
  const heading=doc.createElement("h2");
  heading.textContent=t("شركاتي","My companies");
  const status=doc.createElement("p");status.setAttribute("role","status");
  const list=doc.createElement("ul");
  const retry=doc.createElement("button");
  retry.type="button";retry.textContent=t("حدّث القائمة","Refresh companies");
  const details=doc.createElement("section");
  root.replaceChildren(heading,status,list,retry,...(showModules||mountPublicPageEditor||mountInterestInbox||mountSaleTypes||mountCommissionSummary||mountTargetReview||mountReportsSetting?[details]:[]));
  let generation=0,selection=0,closed=false,editor;
  function clearSelection(){++selection;editor?.destroy();editor=null;details.replaceChildren();}
  function clear(){++generation;clearSelection();list.replaceChildren();status.textContent="";}
  function mountDetail(company,mount){
    clearSelection();
    const key=selection;
    const current=()=>!closed&&selection===key&&isCurrent();
    if(current())editor=mount({root:details,supabase,company,locale,isCurrent:current,
      sessionToken:()=>exactToken(supabase,userId,current)});
  }
  async function showCompany(company){
    clearSelection();
    const key=selection;
    const current=()=>!closed&&selection===key&&isCurrent();
    if(!current())return;
    const headline=doc.createElement("h3");
    headline.textContent=t("حالة أنظمة: ","Module status: ")+company.name;
    const message=doc.createElement("p");
    message.setAttribute("role","status");
    message.textContent=t("بنحمّل حالة الأنظمة…","Loading module status…");
    details.replaceChildren(headline,message);
    let modules;
    try{
      modules=await loadPersonalWorkspaceModules({supabase,userId,companyId:company.id,isCurrent:current,
        sessionToken:()=>exactToken(supabase,userId,current)});
    }catch{/* No stale information on a denied or unavailable read. */}
    if(!current())return;
    if(!modules){
      headline.remove();
      message.textContent=t("حالة الأنظمة مش متاحة. حدّث قايمة الشركات وجرب تاني.","Module status is unavailable. Refresh your companies and try again.");
      return;
    }
    message.textContent=t("للقراءة فقط. دي إعدادات الشركة، مش تأكيد إن كل وظيفة جاهزة للتشغيل.",
      "Read only. These are company settings, not confirmation that every feature is ready.");
    const entries=doc.createElement("ul");
    for(const module of modules){
      const row=doc.createElement("li");
      row.textContent=(locale==="en"?module.en:module.ar)+": "+
        (module.enabled?t("مفعّل","Enabled"):t("غير مفعّل","Disabled"));
      entries.append(row);
    }
    details.append(entries);
  }
  async function refresh(){
    clear();
    const key=generation;
    const current=()=>!closed&&key===generation&&isCurrent();
    if(!current())return;
    status.textContent=t("بنحمّل شركاتك…","Loading your companies…");
    let result;
    try{result=await loadPersonalWorkspaces({supabase,userId,isCurrent:current,showModules,showEditor:!!mountPublicPageEditor,showInbox:!!mountInterestInbox,showSaleTypes:!!mountSaleTypes,showCommissionSummary:!!mountCommissionSummary,showTargetReview:!!mountTargetReview,showReportsSetting:!!mountReportsSetting});}catch{/* Fail closed. */}
    if(!current())return;
    if(!result){
      status.textContent=t("مقدرناش نحمّل شركاتك. جرّب تاني.","Could not load your companies. Try again.");
      return;
    }
    status.textContent=!result.items.length?t("لسه مش عضو في أي شركة نشطة.","You have no active company memberships."):
      result.truncated?t("بنعرض أول ١٠٠ شركة.","Showing the first 100 companies."):"";
    for(const company of result.items){
      const item=doc.createElement("li");item.textContent=company.name;
      if(company.canViewModules){
        const open=doc.createElement("button");open.type="button";
        open.textContent=t("حالة أنظمة: ","Module status: ")+company.name;
        open.onclick=()=>{if(current())void showCompany(company);};item.append(open);
      }
      if(company.canEditPublicPage){
        const edit=doc.createElement("button");edit.type="button";
        edit.textContent=t("إدارة الصفحة: ","Manage public page: ")+company.name;
        edit.onclick=()=>{if(current())mountDetail(company,mountPublicPageEditor);};item.append(edit);
      }
      if(company.canEditSaleTypes){
        const sales=doc.createElement("button");sales.type="button";
        sales.textContent=t("إدارة أنواع البيع: ","Manage sale types: ")+company.name;
        sales.onclick=()=>{if(current())mountDetail(company,mountSaleTypes);};item.append(sales);
      }
      if(company.canViewCommissionSummary){
        const commission=doc.createElement("button");commission.type="button";
        commission.textContent=t("إعدادات العمولات: ","Commission settings: ")+company.name;
        commission.onclick=()=>{if(current())mountDetail(company,mountCommissionSummary);};item.append(commission);
      }
      if(company.canViewTargetReview){
        const target=doc.createElement("button");target.type="button";
        target.textContent=t("تارجت الشركة: ","Company target: ")+company.name;
        target.onclick=()=>{if(current())mountDetail(company,mountTargetReview);};item.append(target);
      }
      if(company.canEditReportsSetting){
        const reports=doc.createElement("button");reports.type="button";
        reports.textContent=t("إعداد التقارير: ","Reports setting: ")+company.name;
        reports.onclick=()=>{if(current())mountDetail(company,mountReportsSetting);};item.append(reports);
      }
      if(company.canSeeInterest){
        const inbox=doc.createElement("button");inbox.type="button";
        inbox.textContent=t("طلبات الاهتمام: ","Expressions of interest: ")+company.name;
        inbox.onclick=()=>{if(current())mountDetail(company,mountInterestInbox);};item.append(inbox);
      }
      list.append(item);
    }
  }
  function restore(event){if(event.persisted)void refresh();}
  retry.onclick=()=>void refresh();
  windowRef.addEventListener("pagehide",clear);
  windowRef.addEventListener("pageshow",restore);
  void refresh();
  return {refresh,destroy(){
    closed=true;clear();root.replaceChildren();
    windowRef.removeEventListener("pagehide",clear);windowRef.removeEventListener("pageshow",restore);
  }};
}
