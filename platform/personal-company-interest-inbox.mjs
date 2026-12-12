const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIMESTAMP=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;
const cursor=x=>typeof x?.request_id==="string"&&UUID.test(x.request_id)&&
  typeof x.created_at==="string"&&TIMESTAMP.test(x.created_at)&&Number.isFinite(Date.parse(x.created_at));

const FIELDS=[
  ["title","المسمّى المهني","Professional title",120],
  ["bio","نبذة","Summary",1200],
  ["experience","الخبرة","Experience",3600],
  ["education","التعليم","Education",2400],
  ["skills","المهارات","Skills",1600],
  ["achievements","الإنجازات","Achievements",2400],
];

export function mountPersonalCompanyInterestInbox({root,supabase,company,locale,isCurrent,sessionToken,showSharedCv=false}){
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const n=root.ownerDocument.createElement(tag);n.textContent=text;return n;};
  const title=el("h3",t("طلبات الاهتمام: ","Expressions of interest: ")+company.name);
  const status=el("p");status.setAttribute("role","status");
  const list=el("ul");
  const reload=el("button",t("حدّث صندوق الطلبات","Refresh interest inbox"));
  const next=el("button",t("الصفحة التالية","Next page"));
  reload.type=next.type="button";next.hidden=true;
  root.replaceChildren(title,status,list,reload,next);
  let busy=false,closed=false,after=null,activeDetail=null,detailVersion=0;
  const current=()=>!closed&&isCurrent();
  const clearDetail=()=>{
    detailVersion++;
    if(activeDetail){
      activeDetail.panel.replaceChildren();activeDetail.panel.hidden=true;
      activeDetail.button.setAttribute("aria-expanded","false");activeDetail=null;
    }
  };
  const clear=()=>{clearDetail();list.replaceChildren();after=null;next.hidden=true;};
  function addDetail(item,requestId,inboxToken){
    const button=el("button",t("اعرض نص السيرة المشترك","View shared CV text"));
    const panel=el("div");
    panel.id="interest-cv-"+requestId;panel.hidden=true;
    button.type="button";button.setAttribute("aria-controls",panel.id);button.setAttribute("aria-expanded","false");
    item.append(button,panel);
    button.onclick=async()=>{
      if(!current()||busy||!list.contains(item))return;
      const wasOpen=activeDetail?.panel===panel;clearDetail();
      if(wasOpen)return;
      const version=detailVersion;
      const stillCurrent=()=>current()&&detailVersion===version;
      activeDetail={button,panel};panel.hidden=false;button.setAttribute("aria-expanded","true");
      const notice=el("p",t("بنحمّل النص المشترك…","Loading shared text…"));
      notice.setAttribute("role","status");panel.replaceChildren(notice);
      try{
        const token=await sessionToken();
        if(!stillCurrent())return;
        if(!token||token!==inboxToken)throw Error("Session changed");
        const {data,error}=await supabase.functions.invoke("company-interest-shared-cv",{
          body:{company_id:company.id,request_id:requestId},headers:{Authorization:"Bearer "+token},
        });
        if(!stillCurrent())return;
        const latest=await sessionToken();
        if(!stillCurrent())return;
        if(latest!==token||error||data?.company_id!==company.id||data.request_id!==requestId||
          !data.fields||typeof data.fields!=="object"||Array.isArray(data.fields)||
          Object.keys(data.fields).some(key=>!FIELDS.some(([field])=>field===key)))throw Error("Shared text unavailable");
        const values=el("dl");
        for(const [key,ar,en,max] of FIELDS){
          if(!Object.hasOwn(data.fields,key))continue;
          const text=data.fields[key];
          if(typeof text!=="string"||!text.trim()||[...text].length>max)throw Error("Invalid shared text");
          const value=el("dd",text);value.style.whiteSpace="pre-wrap";value.style.overflowWrap="anywhere";
          values.append(el("dt",t(ar,en)),value);
        }
        if(values.childElementCount)panel.replaceChildren(values);
        else notice.textContent=t("الطلب ده من غير نص سيرة مشترك.","No CV text was shared with this request.");
      }catch{
        if(stillCurrent()){
          panel.replaceChildren(notice);
          notice.textContent=t("النص المشترك مش متاح دلوقتي.","Shared text is unavailable.");
        }
      }
    };
  }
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
        item.append(stamp,memo);
        if(showSharedCv===true)addDetail(item,row.request_id,token);
        list.append(item);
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
