const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;
const UUID=/^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function personalInterestSlug(url){
  const keys=[...url.searchParams.keys()],slug=url.searchParams.get("interest");
  return /^\/personal\/?$/.test(url.pathname)&&!url.hash&&keys.length===1&&keys[0]==="interest"&&SLUG.test(slug)?slug:null;
}

export function mountPersonalCompanyInterestSend({root,supabase,windowRef,config,slug,locale,isCurrent,sessionToken}){
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const n=root.ownerDocument.createElement(tag);n.textContent=text;return n;};
  const title=el("h2",t("طلب اهتمام بالعمل","Expression of interest"));
  const status=el("p");status.setAttribute("role","status");
  const form=el("form"),preview=el("section");
  const label=el("label",t("رسالتك للشركة","Your message to the company"));
  const message=el("textarea");message.maxLength=1000;message.required=true;
  const review=el("button",t("راجع الرسالة","Review message"));review.type="submit";
  const back=el("a",t("ارجع لصفحة الشركة","Back to the company page"));back.href="/companies.html?company="+encodeURIComponent(slug);
  label.append(message);form.append(label,review);form.hidden=true;
  root.replaceChildren(title,status,form,preview,back);
  let closed=false,busy=false,target=null,intent=null;
  const current=()=>!closed&&isCurrent();
  async function verifyTarget(){
    status.textContent=t("جارٍ التحقق من صفحة الشركة…","Checking the company page…");
    try{
      const response=await windowRef.fetch(config.backendOrigin+"/functions/v1/public-company-directory",{
        method:"POST",credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
        headers:{apikey:config.publishableKey,"Content-Type":"application/json"},body:JSON.stringify({action:"page",slug}),
      });
      const page=response.ok?(await response.json()).page:null;
      if(!current())return;
      if(page?.slug!==slug||typeof page.name!=="string"||!page.name.trim()||[...page.name].length>120)throw Error("Missing publication");
      target=page.name;title.textContent=t("طلب اهتمام لـ ","Expression of interest for ")+target;
      status.textContent=t("الشركة هتشوف نص الرسالة بس. مش هيتشارك الـCV ومش هتتضاف كعضو.",
        "The company receives only your message. No CV is shared and you won't become a member.");
      form.hidden=false;
    }catch{if(current())status.textContent=t("صفحة الشركة مش متاحة لإرسال الطلب.","The company page is not available for a request.");}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const text=message.value.trim();
    if(!current()||busy||!target||!text||[...text].length>1000)return;
    const pinned={slug,message:text};
    intent=pinned;
    const caption=el("strong",t("الرسالة دي هتروح لـ ","This message is for ")+target);
    const copy=el("p",text);copy.style.whiteSpace="pre-wrap";
    const confirm=el("button",t("تأكيد إرسال الطلب","Confirm send"));
    const cancel=el("button",t("عدّل الرسالة","Edit message"));
    confirm.type=cancel.type="button";
    form.hidden=true;
    cancel.onclick=()=>{
      if(!current()||busy||intent!==pinned)return;
      intent=null;preview.replaceChildren();form.hidden=false;
    };
    confirm.onclick=async()=>{
      if(!current()||busy||intent!==pinned)return;
      busy=true;confirm.disabled=cancel.disabled=true;
      // Retain the exact same intent on an uncertain outcome.
      cancel.hidden=true;
      status.textContent=t("جارٍ إرسال الطلب…","Sending the request…");
      try{
        const token=await sessionToken();if(!current())return;
        if(!token)throw Error("No session");
        const {data,error}=await supabase.functions.invoke("company-interest-submit",{
          body:pinned,headers:{Authorization:"Bearer "+token},
        });
        if(!current())return;
        if(await sessionToken()!==token||!current())throw Error("Session changed");
        if(error){
          let code;
          try{code=(await error.context?.json())?.code;}catch{/* Unknown result. */}
          if(!current())return;
          if(code==="INTEREST_ALREADY_RECORDED"||code==="INTEREST_DISABLED"||code==="INTEREST_UNAVAILABLE"){
            intent=null;message.value="";preview.replaceChildren();
            status.textContent=code==="INTEREST_ALREADY_RECORDED"?
              t("فيه طلب متسجّل بالفعل للشركة دي.","A request is already recorded for this company."):
              t("إرسال الطلب مش متاح للشركة دي دلوقتي.","Requests are unavailable for this company.");
            return;
          }
          throw Error("Unconfirmed");
        }
        if(data?.slug!==slug||typeof data.request_id!=="string"||!UUID.test(data.request_id))throw Error("Wrong receipt");
        intent=null;message.value="";preview.replaceChildren();
        status.textContent=t("الطلب اتسجل. رقم الطلب: ","Request recorded. Reference: ")+data.request_id;
      }catch{if(current()){
        status.textContent=t("مقدرناش نأكد الإرسال. أعد نفس الطلب من غير ما تكرر التسجيل.",
          "Could not confirm the send. Retry the same request without creating a duplicate.");
        confirm.textContent=t("أعد نفس الطلب","Retry the same request");
      }}finally{busy=false;if(current()&&intent===pinned)confirm.disabled=false;}
    };
    preview.replaceChildren(caption,copy,confirm,cancel);confirm.focus();
  };
  void verifyTarget();
  return {destroy(){closed=true;intent=null;message.value="";root.replaceChildren();}};
}
