import {mountProfilePostRemoval} from "./profile-post-removal.mjs";
import {createProfilePostImageReader,createProfilePostImageUploader} from "./profile-post-image-upload.mjs";
import {mountProfilePostEditor} from "./profile-post-editor.mjs";
import {createProfileTextPostsClient} from "./profile-text-posts-client.mjs";

export function mountProfileTextPostsView({root,supabase,sessionUserId,documentRef=globalThis.document,locale="ar",publicationEnabled=false,editingEnabled=false,removalEnabled=false,imageUploadEnabled=false}={}) {
  const client=createProfileTextPostsClient({supabase,sessionUserId});
  const upload=imageUploadEnabled===true?createProfilePostImageUploader({supabase,sessionUserId}):null;
  const reader=upload?createProfilePostImageReader({supabase,sessionUserId}):null;
  const imageAttempts=new Map();
  const tr=(ar,en)=>locale==="en"?en:ar;
  const element=(tag,text)=>{
    const node=documentRef.createElement(tag);
    if(text!==undefined)node.textContent=text;
    return node;
  };
  const details=element("details"),summary=element("summary",tr("منشوراتي","My posts"));
  const status=element("p"),items=element("div"),form=element("form"),input=element("textarea");
  const label=element("label",tr("مسودة نصية خاصة","Private text draft")),save=element("button",tr("حفظ كمسودة خاصة","Save private draft"));
  const back=element("button",tr("السابق","Previous")),next=element("button",tr("التالي","Next"));
  const refresh=element("button",tr("تحديث القائمة","Refresh list"));
  const confirmation=element("div"),consent=element("p");
  const confirm=element("button"),cancel=element("button",tr("إلغاء","Cancel"));
  confirmation.setAttribute("aria-live","polite");confirmation.hidden=true;
  confirm.type=cancel.type="button";confirmation.append(consent,confirm,cancel);
  status.setAttribute("role","status");
  input.rows=4;input.maxLength=6000;input.required=true;
  label.append(input);form.append(label,save);form.hidden=true;
  save.type="submit";back.type=next.type=refresh.type="button";back.hidden=next.hidden=true;
  details.append(summary,status,form,items,back,next,refresh);root.replaceChildren(details);
  let started=false,ready=false,busy=false,destroyed=false,currentPage=0;
  let currentData=null,pending=null,rowButtons=[],rowAction=null;
  function closeRowAction(){
    rowAction?.destroy();rowAction=null;setBusy(busy);
  }
  function dismiss(){
    pending=null;confirmation.hidden=true;consent.textContent="";confirm.textContent="";
  }
  function setBusy(value){
    busy=value;
    const locked=value||rowAction!==null;
    input.disabled=save.disabled=refresh.disabled=back.disabled=next.disabled=confirm.disabled=cancel.disabled=locked;
    for(const button of rowButtons)button.disabled=locked;
  }
  function render(data){
    closeRowAction();dismiss();
    const {posts,page,hasNext}=data;
    currentData=data;rowButtons=[];
    currentPage=page;back.hidden=page===0;next.hidden=!hasNext;
    items.replaceChildren();
    if(!posts.length)items.append(element("p",tr("مفيش منشورات في الصفحة دي.","No posts on this page.")));
    for(const post of posts){
      const card=element("article"),body=element("p",post.body);
      body.setAttribute("dir","auto");body.style.whiteSpace="pre-wrap";
      const state=post.visibility==="private"?tr("خاص","Private"):tr("عام","Public");
      card.append(element("small",state),body);items.append(card);
      if(editingEnabled===true&&(post.visibility==="private"||publicationEnabled===true)){
        const action=element("button",tr("تعديل النص…","Edit text…")),slot=element("div");
        action.type="button";action.disabled=busy;card.append(action,slot);rowButtons.push(action);
        action.addEventListener("click",()=>{
          if(destroyed||busy||rowAction||!details.open||currentData!==data)return;
          dismiss();
          let imageUpload;
          if(upload&&post.visibility==="private"){
            if(!imageAttempts.has(post.id))imageAttempts.set(post.id,new Map());
            imageUpload={upload,reader,attempts:imageAttempts.get(post.id)};
          }
          rowAction=mountProfilePostEditor({root:slot,element,tr,client,post,imageUpload,
            isCurrent:()=>!destroyed&&details.open&&currentData===data,
            onCancel:()=>{closeRowAction();action.focus?.();},
            onSaved:updated=>{
              render({...data,posts:data.posts.map(row=>row===post?updated:row)});
              status.textContent=tr("اتحفظ تعديل المنشور.","Post edit saved.");
            },
          });
          setBusy(false);return rowAction.ready;
        });
      }
      if(removalEnabled===true){
        const action=element("button",tr("إزالة من العرض…","Remove from view…")),slot=element("div");
        action.type="button";action.disabled=busy;card.append(action,slot);rowButtons.push(action);
        action.addEventListener("click",()=>{
          if(destroyed||busy||rowAction||!details.open||currentData!==data)return;
          dismiss();
          rowAction=mountProfilePostRemoval({root:slot,element,tr,client,post,
            isCurrent:()=>!destroyed&&details.open&&currentData===data,
            onCancel:()=>{closeRowAction();action.focus?.();},
            onRemoved:()=>{
              render({...data,posts:data.posts.filter(row=>row!==post)});
              status.textContent=tr("اتشال المنشور من العرض.","Post removed from view.");
            },
          });
          setBusy(false);return rowAction.ready;
        });
      }
      const target=post.visibility==="public"?"private":"public";
      if(target==="public"&&publicationEnabled!==true)continue;
      const button=element("button",target==="public"?tr("نشر…","Publish…"):tr("خليه خاص…","Make private…"));
      button.type="button";button.disabled=busy;
      const rowConfirmation=element("div");card.append(button,rowConfirmation);
      rowButtons.push(button);
      button.addEventListener("click",()=>{
        if(destroyed||busy||rowAction||!details.open||currentData!==data)return;
        pending={data,post,target};
        rowConfirmation.replaceChildren(confirmation);
        consent.textContent=target==="public"?
          tr("لما تنشر، مستخدمو المنصة اللي مسجلين دخول ويقدروا يشوفوا بروفايلك العام هيقدروا يشوفوا المنشور.",
            "Signed-in platform members who can see your public profile will be able to see this post.") :
          tr("المنشور هيظهر ليك إنت بس.","Only you will be able to see this post.");
        confirm.textContent=target==="public"?tr("أكد النشر","Confirm publish"):tr("أكد إنه خاص","Confirm make private");
        confirmation.hidden=false;confirm.focus?.();
      });
    }
  }
  async function load(page=0,announce=""){
    if(destroyed||busy||rowAction||(!details.open&&!announce))return;
    dismiss();currentData=null;items.replaceChildren();rowButtons=[];started=true;setBusy(true);status.textContent=tr("جارٍ تحميل منشوراتك…","Loading your posts…");
    try{
      const data=await client.list(page);
      if(destroyed)return;
      render(data);ready=true;form.hidden=false;status.textContent=announce;
    }catch{
      if(!destroyed)status.textContent=announce ?
        tr("اتحفظت المسودة، لكن القائمة ما اتحدّثتش. اضغط تحديث.","Draft saved, but the list did not refresh. Try refreshing.") :
        tr("منشوراتك مش متاحة دلوقتي. جرّب تحديث القائمة.","Your posts are unavailable right now. Try refreshing.");
    }finally{if(!destroyed)setBusy(false);}
  }
  cancel.addEventListener("click",dismiss);
  confirm.addEventListener("click",async()=>{
    const choice=pending;
    if(destroyed||busy||rowAction||!details.open||!choice||choice.data!==currentData)return;
    dismiss();setBusy(true);
    try{
      const post=await client.setVisibility(choice.post.id,choice.target);
      if(destroyed)return;
      render({...choice.data,posts:choice.data.posts.map(row=>row===choice.post?post:row)});
      status.textContent=choice.target==="public"?tr("المنشور بقى عام.","Post published."):tr("المنشور بقى خاص.","Post is now private.");
    }catch{
      if(destroyed)return;
      currentData=null;items.replaceChildren();rowButtons=[];
      status.textContent=tr("ما قدرتش أتأكد إن الخصوصية اتغيرت. حدّث القائمة قبل ما تحاول تاني.",
        "Could not confirm the visibility change. Refresh the list before trying again.");
    }finally{if(!destroyed)setBusy(false);}
  });
  details.addEventListener("toggle",()=>{
    if(!details.open){dismiss();closeRowAction();}
    else if(!started)return load();
  });
  back.addEventListener("click",()=>load(currentPage-1));
  next.addEventListener("click",()=>load(currentPage+1));
  refresh.addEventListener("click",()=>load(currentPage));
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!ready||busy||rowAction||destroyed||!details.open)return;
    dismiss();
    const text=input.value.trim();
    if(!text||[...text].length>3000){
      status.textContent=tr("اكتب نص لحد ٣٠٠٠ حرف.","Write a draft of up to 3,000 characters.");return;
    }
    setBusy(true);status.textContent=tr("جارٍ حفظ المسودة…","Saving your draft…");
    try{
      await client.createPrivate(text);
      if(destroyed)return;
      input.value="";
      status.textContent=tr("اتحفظت المسودة الخاصة.","Private draft saved.");
    }catch{
      if(!destroyed)status.textContent=tr("ما قدرتش أتأكد إن المسودة اتحفظت. حدّث القائمة قبل ما تحاول تاني.",
        "Could not confirm the draft was saved. Refresh the list before trying again.");
      return;
    }finally{if(!destroyed)setBusy(false);}
    if(!destroyed)await load(0,tr("اتحفظت المسودة الخاصة.","Private draft saved."));
  });
  return Object.freeze({destroy(){destroyed=true;closeRowAction();imageAttempts.clear();dismiss();currentData=null;rowButtons=[];input.value="";root.replaceChildren();}});
}
