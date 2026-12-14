/** Review the exact current row, then require an explicit one-use confirmation. */
export function mountProfilePostRemoval({root,element,tr,client,post,isCurrent,onCancel,onRemoved}){
  const box=element("div"),status=element("p"),audience=element("p"),excerpt=element("p");
  const confirm=element("button",tr("أكد الإزالة من العرض","Confirm removal from view"));
  const cancel=element("button",tr("إلغاء","Cancel"));
  status.setAttribute("role","status");excerpt.setAttribute("dir","auto");excerpt.style.whiteSpace="pre-wrap";
  box.append(status,audience,excerpt,confirm,cancel);root.replaceChildren(box);
  let state=null,destroyed=false;
  const alive=()=>!destroyed&&isCurrent();
  confirm.type=cancel.type="button";confirm.disabled=true;
  cancel.addEventListener("click",onCancel);
  const ready=(async()=>{
    status.textContent=tr("جارٍ التحقق من المنشور…","Checking this post…");
    try{
      const latest=await client.getRemovalState(post.id);
      if(!alive())return;
      if(latest.visibility!==post.visibility){
        status.textContent=tr("خصوصية المنشور اتغيّرت. اقفل التأكيد وحدّث القائمة.",
          "The audience changed. Close this confirmation and refresh the list.");
        return;
      }
      state=latest;
      excerpt.textContent=latest.body;
      audience.textContent=latest.visibility==="public"?tr("الجمهور الحالي: عام.","Current audience: Public."):
        tr("الجمهور الحالي: خاص.","Current audience: Private.");
      status.textContent=tr("المنشور هيختفي من العرض. الإزالة دي مش حذف نهائي للبيانات.",
        "The post will disappear from view. This is not permanent data deletion.");
      confirm.disabled=false;
    }catch{
      if(alive())status.textContent=tr("تعذر التحقق من المنشور. اقفل التأكيد وحدّث القائمة.",
        "Could not check this post. Close this confirmation and refresh the list.");
    }
  })();
  confirm.addEventListener("click",async()=>{
    if(!alive()||!state)return;
    const confirmed=state;state=null;confirm.disabled=true;
    status.textContent=tr("جارٍ إزالة المنشور من العرض…","Removing the post from view…");
    try{
      await client.remove(confirmed);
      if(alive())onRemoved();
    }catch{
      if(alive())status.textContent=tr("ما قدرناش نأكد الإزالة. اقفل التأكيد وحدّث القائمة قبل أي محاولة تانية.",
        "Could not confirm removal. Close this confirmation and refresh the list before trying again.");
    }
  });
  return Object.freeze({ready,destroy(){
    destroyed=true;state=null;excerpt.textContent="";audience.textContent="";root.replaceChildren();
  }});
}
