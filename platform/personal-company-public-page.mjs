const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;

export function mountPersonalCompanyPublicPage({root,supabase,company,locale,isCurrent,sessionToken}){
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const node=root.ownerDocument.createElement(tag);node.textContent=text;return node;};
  const button=(ar,en)=>{const b=el("button",t(ar,en));b.type="button";return b;};
  const title=el("h3",t("الصفحة العامة: ","Public page: ")+company.name);
  const status=el("p");status.setAttribute("role","status");
  const form=el("form"),confirmBox=el("div"),actions=el("div");
  const reload=button("حدّث حالة الصفحة","Reload page status");
  const review=button("راجع قبل النشر","Review before publishing");
  const hide=button("إخفاء الصفحة","Hide page");
  const submit=el("button",t("احفظ كمسودة مخفية","Save as a hidden draft"));submit.type="submit";
  const name=el("input"),summary=el("textarea");
  name.required=true;name.maxLength=120;summary.maxLength=1600;summary.rows=4;
  const nameLabel=el("label",t("الاسم اللي هيظهر للناس","Public display name"));
  const summaryLabel=el("label",t("نبذة عامة","Public description"));
  nameLabel.append(name);summaryLabel.append(summary);form.append(nameLabel,summaryLabel,submit);
  actions.append(review,hide);
  root.replaceChildren(title,status,reload,form,actions,confirmBox);
  let page=null,busy=false,destroyed=false,confirmation=null;
  const current=()=>!destroyed&&isCurrent();
  const clearConfirmation=()=>{confirmation=null;confirmBox.replaceChildren();};
  const render=()=>{
    form.hidden=!page||page.published;
    review.hidden=!page?.revision||page.published;
    hide.hidden=!page?.published;
    for(const b of [reload,review,hide,submit,name,summary])b.disabled=busy;
  };
  function display(page){
    name.value=page?.name??"";summary.value=page?.summary??"";
  }
  async function run(action){
    if(busy||!current())return;
    const prior=page;
    if(action!=="get"&&!prior)return;
    let payload={action,company_id:company.id};
    if(action==="save"){
      const n=name.value.trim(),s=summary.value.trim();
      if(!n||[...n].length>120||[...s].length>1600){
        status.textContent=t("راجع الاسم والنبذة قبل الحفظ.","Check the name and description before saving.");return;
      }
      payload={...payload,revision:prior.revision,name:n,summary:s};
    }else if(action!=="get"){
      if(!prior.revision||(action==="publish"&&confirmation!==prior))return;
      payload={...payload,revision:prior.revision};
    }
    clearConfirmation();busy=true;
    if(action==="get"){page=null;display(null);}
    render();status.textContent=t("جارٍ التحقق…","Checking…");
    try{
      const token=await sessionToken();if(!current())return;
      if(!token)throw Error("Not signed in");
      const {data,error}=await supabase.functions.invoke("company-public-page-editor",{
        body:payload,headers:{Authorization:"Bearer "+token},
      });
      if(!current())return;
      if(await sessionToken()!==token||!current())throw Error("Session changed");
      if(error){
        let code;
        try{code=(await error.context?.json())?.code;}catch{/* Treat as unknown. */}
        if(!current())return;
        page=null;display(null);
        status.textContent=code==="MFA_REQUIRED"?t("كمّل التحقق بخطوتين عشان تدير الصفحة.","Complete two-step verification to manage the page."):
          code==="EDITOR_UNAVAILABLE"||code==="EDITOR_DISABLED"?t("إدارة الصفحة مش متاحة للحساب ده.","The editor is unavailable for this account."):
          t("النتيجة مش مؤكدة أو الصفحة اتغيّرت. حدّث حالتها قبل ما تجرّب تاني.","The page may have changed. Reload its status before trying again.");
        return;
      }
      const hasRevision=typeof data?.revision==="string"&&UUID.test(data.revision)&&
        typeof data.name==="string"&&!!data.name.trim()&&[...data.name].length<=120&&
        typeof data.summary==="string"&&[...data.summary].length<=1600;
      if(data?.company_id!==company.id||typeof data.slug!=="string"||!SLUG.test(data.slug)||typeof data.published!=="boolean"||
        !(hasRevision||action==="get"&&data.revision===null&&data.name===null&&data.summary===null&&!data.published)||
        (action!=="get"&&(data.revision===prior.revision||data.published!==(action==="publish")))||
        (action==="save"&&(data.name!==payload.name||data.summary!==payload.summary))||
        (["publish","hide"].includes(action)&&(data.name!==prior.name||data.summary!==prior.summary)))throw Error("Mismatched receipt");
      page=Object.freeze({revision:data.revision,name:data.name,summary:data.summary,published:data.published});
      display(page);
      status.textContent=page.published?t("الصفحة منشورة في المعاينة.","This page is published in preview."):
        page.revision?t("المسودة محفوظة ومخفية.","The draft is saved and hidden."):t("لسه مفيش مسودة.","There is no saved draft yet.");
    }catch{
      if(current()){
        page=null;display(null);
        status.textContent=t("مقدرناش نأكد حالة الصفحة. حدّثها قبل ما تجرّب تاني.","Could not confirm page status. Reload before trying again.");
      }
    }finally{busy=false;if(current())render();}
  }
  function confirm(action){
    if(!current()||busy||!page?.revision||page.published!==(action==="hide"))return;
    const candidate=page;
    confirmation=candidate;
    const copy=el("p",action==="publish"?
      t("راجع الاسم والنبذة اللي هيظهروا للناس في المعاينة:","Review the name and description visitors will see in preview:"):
      t("تأكيد إخفاء الصفحة دي من الدليل؟","Confirm removing this page from the directory?"));
    const publicName=el("strong",candidate.name),publicSummary=el("p",candidate.summary);
    const approve=action==="publish"?button("تأكيد نشر الصفحة","Confirm publish"):button("تأكيد إخفاء الصفحة","Confirm hide");
    const cancel=button("إلغاء","Cancel");
    approve.onclick=()=>{if(page===candidate&&confirmation===candidate)void run(action);};
    cancel.onclick=clearConfirmation;
    confirmBox.replaceChildren(copy,publicName,publicSummary,approve,cancel);
    approve.focus();
  }
  reload.onclick=()=>void run("get");review.onclick=()=>confirm("publish");hide.onclick=()=>confirm("hide");
  name.oninput=summary.oninput=clearConfirmation;
  form.onsubmit=event=>{event.preventDefault();if(!page?.published)void run("save");};
  render();void run("get");
  return {destroy(){destroyed=true;clearConfirmation();page=null;display(null);root.replaceChildren();}};
}
