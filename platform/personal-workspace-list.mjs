const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LIMIT=100;

/** The existing company and membership SELECT policies bound results to the signed-in account. No tenant or role is selected. */
export async function loadPersonalWorkspaces({supabase,userId,isCurrent}){
  async function token(){
    if(!isCurrent())return null;
    const {data,error}=await supabase.auth.getSession();
    const session=data?.session;
    return !error&&isCurrent()&&session?.user?.id===userId&&session.user.is_anonymous!==true&&
      typeof session.access_token==="string"&&session.access_token ? session.access_token : null;
  }
  if(!UUID.test(userId))return null;
  const before=await token();
  if(!before)return null;
  const {data,error}=await supabase.from("company_memberships").select("companies!inner(id,name)")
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
  return {names:companies.slice(0,LIMIT).map(row=>row.name).sort((a,b)=>a.localeCompare(b)),truncated:data.length>LIMIT};
}

export function mountPersonalWorkspaceList({root,windowRef,supabase,userId,locale,isCurrent}){
  const doc=root.ownerDocument;
  const t=(ar,en)=>locale==="en"?en:ar;
  const heading=doc.createElement("h2");
  heading.textContent=t("شركاتي","My companies");
  const status=doc.createElement("p");status.setAttribute("role","status");
  const list=doc.createElement("ul");
  const retry=doc.createElement("button");
  retry.type="button";retry.textContent=t("حدّث القائمة","Refresh companies");
  root.replaceChildren(heading,status,list,retry);
  let generation=0,closed=false;
  function clear(){++generation;list.replaceChildren();status.textContent="";}
  async function refresh(){
    clear();
    const key=generation;
    const current=()=>!closed&&key===generation&&isCurrent();
    if(!current())return;
    status.textContent=t("بنحمّل شركاتك…","Loading your companies…");
    let result;
    try{result=await loadPersonalWorkspaces({supabase,userId,isCurrent:current});}catch{/* Fail closed. */}
    if(!current())return;
    if(!result){
      status.textContent=t("مقدرناش نحمّل شركاتك. جرّب تاني.","Could not load your companies. Try again.");
      return;
    }
    status.textContent=!result.names.length?t("لسه مش عضو في أي شركة نشطة.","You have no active company memberships."):
      result.truncated?t("بنعرض أول ١٠٠ شركة.","Showing the first 100 companies."):"";
    for(const name of result.names){
      const item=doc.createElement("li");item.textContent=name;list.append(item);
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
