import {captureReceivedRatingScope,loadReceivedCompanyRatings,updateOwnRatingBadge} from "./company-private-employee-ratings-client.mjs";

export function installEmployeePrivateRatings({
  windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_ENABLED===true,
  publicationEnabled=windowRef?.TEAMHUB_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED===true,
}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document,account=doc?.querySelector('#employeeDashboardSection .emp-tab[data-tab="account"]');
  if(!account||!doc?.createElement)return null;
  const translate=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  const el=(tag,copy)=>{
    const node=doc.createElement(tag);
    if(copy!==undefined)node.textContent=copy;
    return node;
  };
  const panel=el("details"),title=el("summary"),workspace=el("p"),status=el("p"),list=el("div");
  const back=el("button"),next=el("button"),refresh=el("button"),revoke=el("button"),badgeStatus=el("p");
  revoke.setAttribute("data-revoke-employee-rating-badge","");
  badgeStatus.setAttribute("role","status");
  panel.className="card";panel.setAttribute("data-employee-private-ratings","");
  status.setAttribute("role","status");
  for(const button of [back,next,refresh,revoke]){button.type="button";button.className="btn sec";}
  panel.append(title,workspace,status,list,back,next,refresh,revoke,badgeStatus);account.append(panel);

  let destroyed=false,revision=0,busy=false,writing=false,page=0,scope=null;
  const shareButtons=new Set();
  const accountOpen=()=>account.classList.contains("on")&&doc.body?.dataset?.preview!=="1";
  const current=ticket=>!destroyed&&ticket===revision&&panel.open&&accountOpen()&&scope?.isCurrent();
  const reset=()=>{
    ++revision;busy=writing=false;page=0;list.replaceChildren();shareButtons.clear();status.textContent=badgeStatus.textContent="";
    revoke.disabled=false;
    back.hidden=next.hidden=refresh.hidden=true;back.disabled=next.disabled=refresh.disabled=false;
  };
  function sync(){
    if(destroyed)return;
    let nextScope=null;
    if(accountOpen()){
      try{nextScope=captureReceivedRatingScope(provider,windowRef.APP?.profile?.id);}catch{ /* Closed until ready. */ }
    }
    const same=scope?.isCurrent()&&nextScope&&scope.companyId===nextScope.companyId&&scope.employeeId===nextScope.employeeId;
    if(!same){panel.open=false;reset();}
    scope=nextScope;panel.hidden=!scope;
    title.textContent=translate("تقييماتي الخاصة","My private ratings");
    workspace.textContent=scope?translate("الشركة: ","Workspace: ")+scope.companyName:"";
    back.textContent=translate("السابق","Previous");
    next.textContent=translate("التالي","Next");
    revoke.textContent=translate("إلغاء عرض شارة التقييم","Withdraw rating badge");
    refresh.textContent=translate("تحديث التقييمات","Refresh ratings");
  }
  async function load(target){
    if(busy||writing||!current(revision))return;
    const ticket=++revision;busy=true;
    back.disabled=next.disabled=refresh.disabled=true;
    list.replaceChildren();shareButtons.clear();status.textContent=translate("جارٍ تحميل تقييماتك…","Loading your ratings…");
    try{
      const ratings=await loadReceivedCompanyRatings({supabase,scope,page:target});
      if(!current(ticket)||!ratings)return;
      page=ratings.page;back.hidden=page===0;next.hidden=!ratings.hasNext;refresh.hidden=false;
      for(const item of ratings.items){
        const card=el("article"),score=el("strong",translate("التقييم: ","Rating: ")+item.score+" / 5");
        const feedback=el("p",item.feedback??"");
        feedback.setAttribute("dir","auto");feedback.style.whiteSpace="pre-wrap";
        card.append(score,feedback);
        if(publicationEnabled===true){
          const share=el("button",translate("اختيار الدرجة للعرض","Choose score to display"));
          share.type="button";share.className="btn sec";
          share.setAttribute("data-share-employee-rating-badge","");
          share.addEventListener("click",()=>changeBadge(item));
          shareButtons.add(share);card.append(share);
        }
        list.append(card);
      }
      status.textContent=ratings.items.length?"":translate("مفيش تقييمات خاصة هنا.","No private ratings here.");
    }catch{
      if(!current(ticket))return;
      back.hidden=next.hidden=true;refresh.hidden=false;
      status.textContent=translate("تعذر تحميل التقييمات. جرّب التحديث.","Could not load ratings. Try refreshing.");
    }finally{
      if(ticket===revision){busy=false;back.disabled=next.disabled=refresh.disabled=false;}
    }
  }
  async function changeBadge(item){
    if(busy||writing||!current(revision)||typeof windowRef.confirm!=="function")return;
    if(item&&publicationEnabled!==true)return;
    const ticket=revision,pinned=scope;
    const copy=item?translate(
      "عرض درجة "+item.score+" / 5 من "+pinned.companyName+" على بروفايلك العام للمستخدمين المسموح لهم والمسجلين؟ التعليق يفضل خاص، والدرجة دي هتحل محل أي شارة اخترتها قبل كده.",
      "Display "+item.score+" / 5 from "+pinned.companyName+" on your public profile to eligible signed-in viewers? Your feedback stays private. This replaces any earlier badge selection."
    ):translate(
      "تلغي عرض أي شارة تقييم اخترتها لحسابك، حتى لو كانت من شركة تانية؟ التقييم الخاص نفسه مش هيتمسح.",
      "Withdraw any rating badge selected for your account, even from a different workspace? The private rating will not be deleted."
    );
    const active=()=>current(ticket)&&pinned.isCurrent();
    if(!windowRef.confirm(copy)||!active())return;
    writing=true;
    const controls=[back,next,refresh,revoke,...shareButtons];
    for(const button of controls)button.disabled=true;
    badgeStatus.textContent=translate("جارٍ الحفظ…","Saving…");
    try{
      const result=await updateOwnRatingBadge({supabase,scope:pinned,action:item?"share_badge":"revoke_badge",
        ratingId:item?.id,isCurrent:active});
      if(!active()||!result)return;
      badgeStatus.textContent=item?translate("اتحفظ اختيارك لعرض الدرجة.","Your score display choice was saved."):
        translate("أُلغي اختيار عرض الشارة.","Your rating badge choice was withdrawn.");
    }catch{
      if(active())badgeStatus.textContent=translate(
        "مقدرناش نأكد التغيير. راجع إعدادات خصوصية البروفايل وسماح الشركة لو بتحاول تعرض الدرجة.",
        "Could not confirm the change. For sharing, check profile privacy and workspace permission.");
    }finally{
      if(active()){writing=false;for(const button of controls)button.disabled=false;}
    }
  }
  revoke.addEventListener("click",()=>changeBadge(null));
  panel.addEventListener("toggle",()=>{if(panel.open)return load(0);reset();});
  back.addEventListener("click",()=>{if(!back.hidden)return load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)return load(page+1);});
  refresh.addEventListener("click",()=>{if(!refresh.hidden)return load(page);});
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(account,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  if(doc.documentElement)observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  sync();
  return Object.freeze({destroy(){
    destroyed=true;reset();scope=null;panel.remove();observer?.disconnect();
    windowRef.removeEventListener("teamhub:company-context-change",sync);
  }});
}
