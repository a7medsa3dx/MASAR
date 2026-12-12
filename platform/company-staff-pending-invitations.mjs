const PAGE_SIZE = 25, MAX_PAGE = 99;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ownKeys = (row, keys) => row && typeof row === "object" && !Array.isArray(row) &&
  Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row,key));

export async function loadPendingStaffInvitations({supabase, scope, page, isCurrent, getBearer}) {
  if (!scope?.userId || !scope.secure?.companyId || !Number.isInteger(page) || page<0 || page>MAX_PAGE || !isCurrent()) return null;
  const bearer = await getBearer(isCurrent,scope);
  if (!bearer || !isCurrent()) return null;
  const {data,error} = await supabase.functions.invoke("company-invitations", {
    headers:{Authorization:"Bearer "+bearer},
    body:{action:"list_pending_staff", company_id:scope.secure.companyId, actor_user_id:scope.userId, page},
  });
  if (!isCurrent() || !await getBearer(isCurrent,scope) || !isCurrent()) return null;
  if (error || !ownKeys(data,["success","company_id","actor_user_id","invitations","has_next"]) ||
      data.success!==true || data.company_id!==scope.secure.companyId || data.actor_user_id!==scope.userId ||
      typeof data.has_next!=="boolean" || !Array.isArray(data.invitations) || data.invitations.length>PAGE_SIZE ||
      (data.has_next && (data.invitations.length!==PAGE_SIZE || page===MAX_PAGE))) throw new Error("Pending invitations unavailable.");
  const seen=new Set(), ids=new Set();
  for (const row of data.invitations) {
    const hasId=ownKeys(row,["id","email","expires_at"]);
    if (!(hasId || ownKeys(row,["email","expires_at"])) ||
        (hasId && (typeof row.id!=="string" || !UUID.test(row.id) || ids.has(row.id.toLowerCase()))) || typeof row.email!=="string" || row.email.length>320 ||
        !EMAIL.test(row.email) || seen.has(row.email.toLowerCase()) ||
        typeof row.expires_at!=="string" || !Number.isFinite(Date.parse(row.expires_at))) throw new Error("Invalid pending invitation.");
    seen.add(row.email.toLowerCase());
    if(hasId)ids.add(row.id.toLowerCase());
  }
  return {rows:data.invitations, hasNext:data.has_next};
}

export async function revokePendingStaffInvitation({supabase,scope,invitationId,isCurrent,getBearer}) {
  if (!scope?.userId || !scope.secure?.companyId || typeof invitationId!=="string" ||
      !UUID.test(invitationId) || !isCurrent()) return null;
  const bearer=await getBearer(isCurrent,scope);
  if (!bearer||!isCurrent()) return null;
  const {data,error}=await supabase.functions.invoke("company-invitations",{
    headers:{Authorization:"Bearer "+bearer},
    body:{action:"revoke_pending_staff",company_id:scope.secure.companyId,actor_user_id:scope.userId,invitation_id:invitationId},
  });
  if(!isCurrent()||!await getBearer(isCurrent,scope)||!isCurrent())return null;
  if(error||!ownKeys(data,["success","company_id","actor_user_id","invitation_id","status"])||
    data.success!==true||data.company_id!==scope.secure.companyId||data.actor_user_id!==scope.userId||
    data.invitation_id!==invitationId||data.status!=="revoked")throw new Error("Staff invitation cancellation was not confirmed.");
  return true;
}

export function mountPendingStaffInvitations({panel,tr,supabase,capture,isCurrent,getBearer,canRevoke=false,confirmAction}) {
  const doc=panel.ownerDocument, el=tag=>doc.createElement(tag);
  const view=el("details"), heading=el("summary"), status=el("p"), list=el("ul");
  const refresh=el("button"), previous=el("button"), next=el("button");
  for (const button of [refresh,previous,next]) {button.type="button";button.className="btn sec";}
  view.setAttribute("data-company-staff-pending-invitations","");
  status.setAttribute("role","status");list.setAttribute("aria-live","polite");
  view.append(heading,status,list,refresh,previous,next);panel.append(view);
  const hide=(button,value)=>{button.hidden=value;button.classList.toggle("hide-me",value);};
  let revision=0, page=0, revoking=false;
  function clear(close=true) {
    ++revision;page=0;revoking=false;
    if(close)view.open=false;
    list.replaceChildren();status.textContent="";
    hide(previous,true);hide(next,true);refresh.disabled=false;
  }
  function localize() {
    heading.textContent=tr("دعوات الموظفين المعلّقة","Pending staff invitations");
    refresh.textContent=tr("حدّث الدعوات","Refresh invitations");
    previous.textContent=tr("السابق","Previous");next.textContent=tr("التالي","Next");
  }
  async function load(selected,notice="") {
    const scope=capture(), ticket=++revision;
    const current=()=>ticket===revision && view.open && scope && isCurrent(scope);
    if (!current()) { clear();return; }
    list.replaceChildren();hide(previous,true);hide(next,true);refresh.disabled=true;
    status.textContent=tr("جارٍ تحميل الدعوات…","Loading invitations…");
    try {
      const result=await loadPendingStaffInvitations({supabase,scope,page:selected,isCurrent:current,getBearer});
      if(!current()||!result)return;
      page=selected;
      const shown=result.rows.filter(row=>Date.parse(row.expires_at)>Date.now());
      for (const row of shown) {
        const item=el("li"), date=el("time");
        item.append(row.email+" · "+tr("تنتهي: ","Expires: "));
        date.dateTime=new Date(row.expires_at).toISOString();
        date.textContent=new Intl.DateTimeFormat(tr("ar-EG","en-GB"),{
          dateStyle:"medium",timeStyle:"short",timeZone:"UTC",
        }).format(new Date(row.expires_at))+" UTC";
        item.append(date);
        if(canRevoke===true && row.id && typeof confirmAction==="function"){
          const cancel=el("button");cancel.type="button";cancel.className="btn sec";
          cancel.textContent=tr("إلغاء الدعوة","Cancel invitation");
          cancel.addEventListener("click",()=>{
            if(!current()||refresh.disabled||revoking||Date.parse(row.expires_at)<=Date.now())return;
            if(confirmAction(tr("إلغاء دعوة "+row.email+" في "+scope.name+"؟",
              "Cancel the invitation for "+row.email+" in "+scope.name+"?"))!==true||!current())return;
            void revoke(scope,row.id,selected);
          });
          item.append(" ",cancel);
        }
        list.append(item);
      }
      status.textContent=notice || (shown.length?"":tr("مفيش دعوات معلّقة في الصفحة دي.","No pending invitations on this page."));
      hide(previous,page===0);hide(next,!result.hasNext);
    } catch {
      if(!current())return;
      status.textContent=[notice,tr("تعذر تحميل الدعوات. حاول تاني.","Invitations could not load. Try again.")].filter(Boolean).join(" ");
    } finally {
      if(current())refresh.disabled=false;
    }
  }
  async function revoke(scope,invitationId,selected) {
    const ticket=++revision;
    const current=()=>ticket===revision && view.open && isCurrent(scope);
    revoking=true;refresh.disabled=true;hide(previous,true);hide(next,true);
    list.replaceChildren();status.textContent=tr("جارٍ إلغاء الدعوة…","Cancelling invitation…");
    let notice=tr("الإلغاء ما اتأكدش. راجع القائمة بعد التحديث.",
      "Cancellation was not confirmed. Check the refreshed list.");
    try {
      if(await revokePendingStaffInvitation({supabase,scope,invitationId,isCurrent:current,getBearer})){
        notice=tr("اتلغت الدعوة.","Invitation cancelled.");
      }
    } catch { /* A lost receipt must be reconciled by reading, never by auto-repeating. */ }
    if(!current())return;
    revoking=false;
    await load(selected,notice);
  }
  view.addEventListener("toggle",()=>{if(view.open)void load(0);else clear(false);});
  refresh.addEventListener("click",()=>{if(!refresh.disabled)void load(page);});
  previous.addEventListener("click",()=>{if(!previous.hidden)void load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)void load(page+1);});
  clear(false);localize();
  return Object.freeze({clear,localize,destroy(){clear();view.remove();}});
}
