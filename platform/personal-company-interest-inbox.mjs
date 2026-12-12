const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIMESTAMP=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;
const cursor=x=>typeof x?.request_id==="string"&&UUID.test(x.request_id)&&
  typeof x.created_at==="string"&&TIMESTAMP.test(x.created_at)&&Number.isFinite(Date.parse(x.created_at));

export function mountPersonalCompanyInterestInbox({root,supabase,company,locale,isCurrent,sessionToken}){
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const n=root.ownerDocument.createElement(tag);n.textContent=text;return n;};
  const title=el("h3",t("طلبات الاهتمام: ","Expressions of interest: ")+company.name);
  const status=el("p");status.setAttribute("role","status");
  const list=el("ul");
  const reload=el("button",t("حدّث صندوق الطلبات","Refresh interest inbox"));
  const next=el("button",t("الصفحة التالية","Next page"));
  reload.type=next.type="button";next.hidden=true;
  root.replaceChildren(title,status,list,reload,next);
  let busy=false,closed=false,after=null;
  const current=()=>!closed&&isCurrent();
  const clear=()=>{list.replaceChildren();after=null;next.hidden=true;};
  const dateFormat=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"});
  async function load(before){
    if(busy||!current())return;
    busy=true;clear();reload.disabled=next.disabled=true;
    status.textContent=t("جارٍ تحميل الطلبات…","Loading requests…");
    try{
      const token=await sessionToken();
      if(!current())return;
      if(!token)throw Error("No verified session");
      const {data,error}=await supabase.functions.invoke("company-interest-inbox",{
        body:{company_id:company.id,before},headers:{Authorization:"Bearer "+token},
      });
      if(!current())return;
      if(await sessionToken()!==token||!current())throw Error("Session changed");
      if(error||data?.company_id!==company.id||!Array.isArray(data.entries)||data.entries.length>25)
        throw Error("Inbox unavailable");
      const seen=new Set();
      for(const row of data.entries){
        if(!cursor(row)||seen.has(row.request_id)||typeof row.message!=="string"||!row.message.trim()||[...row.message].length>1000)
          throw Error("Invalid inbox entry");
        seen.add(row.request_id);
      }
      const last=data.entries.at(-1);
      if(data.next!==null){
        if(data.entries.length!==25||!cursor(data.next)||data.next.created_at!==last.created_at||
          data.next.request_id!==last.request_id||(before&&before.request_id===data.next.request_id))
          throw Error("Invalid next page");
        after={request_id:data.next.request_id,created_at:data.next.created_at};
      }
      for(const row of data.entries){
        const item=el("li"),stamp=el("time",dateFormat.format(new Date(row.created_at))),memo=el("p",row.message);
        stamp.dateTime=row.created_at;memo.style.whiteSpace="pre-wrap";
        item.append(stamp,memo);list.append(item);
      }
      next.hidden=!after;
      status.textContent=data.entries.length?"":t("مفيش طلبات في الصفحة دي.","There are no requests on this page.");
    }catch{
      if(current()){clear();status.textContent=t("صندوق الطلبات مش متاح دلوقتي.","This interest inbox is unavailable.");}
    }finally{busy=false;if(current())reload.disabled=next.disabled=false;}
  }
  reload.onclick=()=>void load(null);
  next.onclick=()=>{if(after)void load(after);};
  void load(null);
  return {destroy(){closed=true;clear();root.replaceChildren();}};
}
