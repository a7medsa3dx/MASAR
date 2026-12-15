const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CODE=/^[a-z][a-z0-9_-]{0,39}$/;
const id=x=>typeof x==="string"&&UUID.test(x);
const name=x=>typeof x==="string"&&x===x.trim()&&x.length>0&&[...x].length<=120&&!/[\u0000-\u001f\u007f]/.test(x);
const valid=x=>id(x?.id)&&id(x.revision)&&typeof x.code==="string"&&CODE.test(x.code)&&name(x.label)&&typeof x.active==="boolean";

export function mountPersonalCompanySaleTypes({root,supabase,company,locale,isCurrent,sessionToken}){
  const t=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text="")=>{const node=root.ownerDocument.createElement(tag);node.textContent=text;return node;};
  const button=(text,onClick)=>{const b=el("button",text);b.type="button";b.onclick=onClick;return b;};
  const heading=el("h3",t("أنواع البيع: ","Sale types: ")+company.name),status=el("p"),content=el("section");
  status.setAttribute("role","status");
  const reload=button(t("حدّث أنواع البيع","Refresh sale types"),()=>void load());
  root.replaceChildren(heading,status,content,reload);
  let closed=false,busy=false,rows=[],pinned=null;
  const active=()=>!closed&&isCurrent();
  const clean=()=>{rows=[];pinned=null;content.replaceChildren();};
  const setBusy=value=>{busy=value;reload.disabled=value;};
  async function invoke(body,token){
    const result=await supabase.functions.invoke("company-sale-type-editor",{
      body:{company_id:company.id,...body},headers:{Authorization:"Bearer "+token},
    });
    if(!active())return null;
    const latest=await sessionToken();
    if(!active())return null;
    if(!latest||latest!==token)throw Error("session");
    if(result.error?.context?.status===409)throw Error("conflict");
    if(result.error||result.data?.company_id!==company.id)throw Error("unconfirmed");
    return result.data;
  }
  async function load(message=""){
    if(busy||!active())return;
    clean();setBusy(true);status.textContent=t("بنحمّل الأنواع…","Loading sale types…");
    try{
      const token=await sessionToken();
      if(!active())return;
      if(!token)throw Error("session");
      const result=await invoke({action:"list"},token);
      if(!active())return;
      if(!Array.isArray(result?.types)||result.types.length>100||result.types.some(x=>!valid(x))||
        new Set(result.types.map(x=>x.id)).size!==result.types.length||
        new Set(result.types.map(x=>x.code)).size!==result.types.length)throw Error("unconfirmed");
      rows=result.types;pinned=token;render();status.textContent=message;
    }catch{
      if(active()){clean();status.textContent=t("أنواع البيع مش متاحة للحساب ده.","Sale types are unavailable for this account.");}
    }finally{if(active())setBusy(false);}
  }
  function input(caption,value="",max=120){
    const wrapper=el("label",caption+" "),field=el("input");
    field.type="text";field.value=value;field.maxLength=max;wrapper.append(field);
    return {wrapper,field};
  }
  function render(){
    if(!active()||!pinned)return;
    const list=el("ul");
    for(const row of rows){
      const item=el("li"),desc=el("p",row.label+" ("+row.code+")"+(row.active?"":t("، متوقّف"," (retired)")));
      item.append(desc);
      if(row.active)item.append(
        button(t("غيّر الاسم","Rename"),()=>edit(row)),
        button(t("وقّف النوع","Retire"),()=>confirm({action:"retire",type_id:row.id,revision:row.revision},row.label)));
      list.append(item);
    }
    content.replaceChildren(...(rows.length?[list]:[el("p",t("مفيش أنواع بيع لسه.","No sale types yet."))]),
      button(t("أضف نوع بيع","Add sale type"),()=>edit(null)));
  }
  function edit(row){
    if(busy||!active()||!pinned)return;
    const typeCode=input(t("كود ثابت","Permanent code"),"",40),typeLabel=input(t("اسم نوع البيع","Sale type name"),row?.label);
    const review=button(t("راجع التعديل","Review change"),()=>{
      if(busy||!active())return;
      const label=typeLabel.field.value.trim(),code=typeCode.field.value.trim();
      if(!name(label)||(!row&&!CODE.test(code))){
        status.textContent=t("اكتب اسم صالح وكود إنجليزي ثابت للنوع الجديد.","Enter a valid name and a permanent code for new types.");return;
      }
      confirm(row?{action:"rename",type_id:row.id,revision:row.revision,label}:{action:"create",code,label},label);
    });
    content.replaceChildren(...(row?[]:[typeCode.wrapper]),typeLabel.wrapper,review,button(t("إلغاء","Cancel"),render));
  }
  function confirm(body,description){
    if(busy||!active()||!pinned)return;
    const text=body.action==="retire"?t("وقف النوع من غير حذف سجله: ","Retire without deleting history: "):
      t("احفظ الإعداد للشركة دي: ","Save this setting for the company: ");
    content.replaceChildren(el("p",text+description),button(t("أكّد التعديل","Confirm change"),()=>void save(body)),
      button(t("إلغاء","Cancel"),render));
  }
  async function save(body){
    if(busy||!active()||!pinned)return;
    const token=pinned;
    setBusy(true);content.replaceChildren();status.textContent=t("بنحفظ التعديل…","Saving change…");
    let success=false;
    try{
      if(await sessionToken()!==token||!active())throw Error("session");
      const result=await invoke(body,token);
      if(!active())return;
      const row=result?.type;
      if(!valid(row)||(body.type_id&&row.id!==body.type_id)||(body.revision&&row.revision===body.revision)||
        (body.code&&row.code!==body.code)||(body.label&&row.label!==body.label)||row.active!==(body.action!=="retire"))
        throw Error("unconfirmed");
      success=true;
    }catch(error){
      if(active()){
        clean();
        status.textContent=error.message==="conflict"?
          t("الإعداد اتغيّر. حدّث الأنواع وراجع التعديل تاني.","The settings changed. Refresh sale types and review the change again."):
          t("مقدرناش نأكد الحفظ. حدّث الأنواع قبل ما تحاول تاني.","Could not confirm the save. Refresh sale types before trying again.");
      }
    }finally{if(active())setBusy(false);}
    if(success&&active())await load(t("تم حفظ التعديل.","Change saved."));
  }
  void load();
  return {destroy(){closed=true;clean();root.replaceChildren();}};
}
