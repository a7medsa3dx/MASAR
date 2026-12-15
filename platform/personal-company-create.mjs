const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;

export function mountPersonalCompanyCreate({root,supabase,userId,locale,isCurrent,onCreated}){
  const doc=root.ownerDocument;
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const node=doc.createElement(tag);node.textContent=text;return node;};
  const form=el("form"), status=el("p"), submit=el("button",t("أنشئ الشركة","Create company"));
  status.setAttribute("role","status");
  submit.type="submit";
  function field(labelText,options){
    const label=el("label",labelText), input=el("input");
    Object.assign(input,{required:true,autocomplete:"off",...options});label.append(input);form.append(label);
    return input;
  }
  const name=field(t("اسم الشركة الجديدة","New company name"),{minLength:2,maxLength:100});
  const slug=field(t("معرّف الشركة بالإنجليزي","Company address in English"),
    {minLength:2,maxLength:63,dir:"ltr",spellcheck:false,placeholder:"my-company"});
  const hint=el("p",t("المعرّف من حرفين لحد ٦٣: حروف إنجليزي صغيرة أو أرقام أو شرطات.",
    "Use 2–63 lowercase English letters, digits or hyphens for the address."));
  form.append(hint,submit,status);
  root.replaceChildren(el("h2",t("إنشاء شركة","Create a workspace")),form);
  let closed=false,busy=false;
  const current=()=>!closed&&isCurrent();

  async function token(){
    const {data,error}=await supabase.auth.getSession();
    const session=data?.session;
    return current()&&!error&&session?.user?.id===userId&&session.user.is_anonymous!==true&&
      typeof session.access_token==="string"&&session.access_token?session.access_token:null;
  }
  const uncertain=()=>{status.textContent=t(
    "مقدرناش نأكد الإنشاء. راجع «شركاتي» قبل ما تجرّب تاني بنفس المعرّف.",
    "Could not confirm creation. Check My companies before trying again with the same address.");};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!current())return;
    const desiredName=name.value.trim(), desiredSlug=slug.value.trim().toLowerCase();
    if(desiredName.length<2||desiredName.length>100||!SLUG.test(desiredSlug)){
      status.textContent=t("راجع الاسم ومعرّف الشركة.","Check the company name and address.");return;
    }
    busy=true;name.disabled=slug.disabled=submit.disabled=true;
    status.textContent=t("بنعمل الشركة…","Creating the workspace…");
    try{
      const bearer=await token();
      if(!current())return;
      if(!bearer){
        status.textContent=t("سجّل دخولك تاني قبل ما تنشئ شركة.","Sign in again before creating a workspace.");return;
      }
      const {data,error}=await supabase.functions.invoke("company-create",{
        body:{name:desiredName,slug:desiredSlug},headers:{Authorization:"Bearer "+bearer},
      });
      if(!current())return;
      if(await token()!==bearer){if(current())uncertain();return;}
      if(error){
        let code;
        try{code=(await error.context?.json())?.code;}catch{/* Unknown status is not proof of failure. */}
        if(!current())return;
        if(error.context?.status===409&&code==="SLUG_TAKEN"){
          status.textContent=t("المعرّف مستخدم. راجع «شركاتي» أو اختار معرّف تاني.",
            "That address is taken. Check My companies or choose a different address.");
        }else if(error.context?.status===403){
          status.textContent=t("إنشاء الشركة مش متاح للحساب ده في المعاينة.","Workspace creation is unavailable for this account in preview.");
        }else uncertain();
        return;
      }
      const c=data?.company,m=data?.membership;
      if(data?.success!==true||typeof c?.id!=="string"||!UUID.test(c.id)||c.name!==desiredName||
        c.slug!==desiredSlug||c.status!=="active"||m?.company_id!==c.id||m.user_id!==userId||
        m.role!=="owner"||m.status!=="active"){uncertain();return;}
      form.reset();
      status.textContent=t("الشركة اتعملت. الشركة المختارة ما اتغيّرتش.","Workspace created. Your selected company did not change.");
      onCreated?.();
    }catch{if(current())uncertain();}
    finally{
      busy=false;
      if(current())name.disabled=slug.disabled=submit.disabled=false;
    }
  };
  return {destroy(){closed=true;form.reset();root.replaceChildren();}};
}
