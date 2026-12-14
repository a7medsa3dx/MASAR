import {mountProfilePostImageUpload} from "./profile-post-image-upload.mjs";

/** A single opt-in editor for one row and its current audience/revision. */
export function mountProfilePostEditor({root,element,tr,client,post,isCurrent,onCancel,onSaved,imageUpload}){
  const publicPost=post.visibility==="public";
  const form=element("form"),status=element("p"),audience=element("p"),label=element("label");
  const input=element("textarea"),latest=element("p"),save=element("button"),reload=element("button"),cancel=element("button");
  status.setAttribute("role","status");
  label.textContent=tr("نص المنشور","Post text");input.required=true;input.rows=4;input.maxLength=6000;label.append(input);
  latest.setAttribute("dir","auto");latest.style.whiteSpace="pre-wrap";
  audience.textContent=publicPost?
    tr("بعد الحفظ، النص الجديد هيظهر للي يقدر يشوف منشورك العام.","Saving updates the text visible to people who can see this public post.") :
    tr("المنشور هيفضل خاص.","This post will stay private.");
  save.textContent=publicPost?tr("حفظ تعديل المنشور العام","Save public post edit"):tr("حفظ التعديل الخاص","Save private edit");
  reload.textContent=tr("عرض آخر نسخة","Review latest version");cancel.textContent=tr("إغلاق التعديل","Close editor");
  save.type="submit";reload.type=cancel.type="button";
  form.append(audience,status,label,latest,save,reload,cancel);root.replaceChildren(form);
  let current=null,destroyed=false,busy=false,loaded=false,needsReload=false;
  let imageView=null;
  const alive=()=>!destroyed&&isCurrent();
  const imageRoot=imageUpload&&post.visibility==="private"?element("div"):null;
  if(imageRoot)form.append(imageRoot);
  const reflect=()=>{
    label.hidden=!loaded;latest.hidden=!latest.textContent;input.disabled=busy;
    save.disabled=busy||!current||needsReload;reload.hidden=busy||!needsReload;
    if(imageRoot){
      imageRoot.hidden=!current||needsReload;
      if(!imageRoot.hidden&&!imageView){
        imageView=mountProfilePostImageUpload({root:imageRoot,element,tr,post,
          attempts:imageUpload.attempts,upload:imageUpload.upload,reader:imageUpload.reader,isCurrent:()=>alive()&&Boolean(current)&&!needsReload});
      }
    }
  };
  async function load(){
    if(!alive()||busy)return;
    busy=true;status.textContent=tr("جارٍ تحميل آخر نسخة…","Loading the latest version…");reflect();
    try{
      const fresh=await client.getEditState(post.id);
      if(!alive())return;
      if(fresh.visibility!==post.visibility){
        current=null;needsReload=false;
        status.textContent=tr("خصوصية المنشور اتغيّرت. انسخ تعديلاتك لو لزم، واقفل المحرر وحدّث القائمة.",
          "The audience changed. Copy any edits, close the editor and refresh the list.");
        return;
      }
      if(!loaded)input.value=fresh.body;
      else latest.textContent=tr("النص المحفوظ حاليًا: ","Currently saved text: ")+fresh.body;
      loaded=true;needsReload=false;current=fresh;
      status.textContent=latest.textContent?tr("راجع النسخة المحفوظة قبل ما تحفظ تعديلاتك.",
        "Review the saved version before saving your changes."):"";
    }catch{
      if(!alive())return;
      current=null;needsReload=true;
      status.textContent=tr("ما قدرناش نحمّل آخر نسخة. جرّب تاني.","Could not load the latest version. Try again.");
    }finally{busy=false;if(alive())reflect();}
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!alive()||busy||!current||needsReload)return;
    const body=input.value.trim();
    if(!body||[...body].length>3000||body.includes("\u0000")){
      status.textContent=tr("اكتب نص لحد ٣٠٠٠ حرف.","Enter up to 3,000 characters.");return;
    }
    busy=true;status.textContent=tr("جارٍ حفظ التعديل…","Saving edit…");reflect();
    try{
      const updated=await client.editBody(current,body);
      if(alive())onSaved(updated);
    }catch{
      if(!alive())return;
      current=null;needsReload=true;
      status.textContent=tr("ما قدرناش نأكد الحفظ. النص اللي كتبته موجود. راجع آخر نسخة قبل ما تحاول تاني.",
        "Could not confirm the save. Your text is still here. Review the latest version before trying again.");
    }finally{busy=false;if(alive())reflect();}
  });
  reload.addEventListener("click",load);
  cancel.addEventListener("click",onCancel);
  reflect();const ready=load();
  return Object.freeze({ready,destroy(){destroyed=true;imageView?.destroy();current=null;input.value="";latest.textContent="";root.replaceChildren();}});
}
