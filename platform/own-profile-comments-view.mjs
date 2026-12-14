import {createProfileTextPostsClient} from "./profile-text-posts-client.mjs";

export function mountOwnProfileCommentsView({root,supabase,sessionUserId,documentRef,locale}){
  const client=createProfileTextPostsClient({supabase,sessionUserId});
  const tr=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,copy)=>{
    const node=documentRef.createElement(tag);
    if(copy!==undefined)node.textContent=copy;
    return node;
  };
  const panel=el("details"),status=el("p"),list=el("div"),prev=el("button",tr("السابق","Previous"));
  const next=el("button",tr("التالي","Next")),refresh=el("button",tr("تحديث","Refresh"));
  for(const button of [prev,next,refresh])button.type="button";
  status.setAttribute("role","status");
  panel.append(el("summary",tr("تعليقاتي","My comments")),status,list,prev,next,refresh);root.replaceChildren(panel);
  let destroyed=false,busy=false,version=0,page=0,current=null,pending=null,buttons=[];
  const alive=()=>!destroyed&&panel.open;
  function lock(value){
    busy=value;prev.disabled=next.disabled=refresh.disabled=value;
    for(const button of buttons)button.disabled=value;
  }
  function reset(){
    ++version;status.textContent="";list.replaceChildren();buttons=[];page=0;current=pending=null;
    prev.hidden=next.hidden=refresh.hidden=true;lock(false);
  }
  function dismiss(){
    if(pending)pending.slot.replaceChildren();
    pending=null;
  }
  function render(data,announce=""){
    dismiss();buttons=[];list.replaceChildren();current=data;page=data.page;
    prev.hidden=page===0;next.hidden=!data.hasNext;refresh.hidden=false;
    status.textContent=announce||(data.comments.length?"":tr("مفيش تعليقات لعرضها.","No comments to show."));
    for(const row of data.comments){
      const card=el("article"),body=el("p",row.body),remove=el("button",tr("إزالة من العرض…","Remove from view…"));
      const slot=el("div");
      body.setAttribute("dir","auto");body.style.whiteSpace="pre-wrap";
      remove.type="button";remove.disabled=busy;buttons.push(remove);
      card.append(body,remove,slot);list.append(card);
      remove.addEventListener("click",()=>{
        if(!alive()||busy||current!==data)return;
        dismiss();
        const note=el("p",tr("التعليق ده هيختفي من العرض. ده مش حذف نهائي.",
          "This comment will disappear from view. This is not permanent deletion."));
        const confirm=el("button",tr("أكد إزالة التعليق","Confirm comment removal"));
        const cancel=el("button",tr("إلغاء","Cancel"));
        confirm.type=cancel.type="button";note.setAttribute("role","status");
        slot.append(note,confirm,cancel);const intent={row,slot};pending=intent;
        cancel.addEventListener("click",()=>{if(pending===intent){dismiss();remove.focus?.();}});
        confirm.addEventListener("click",async()=>{
          if(!alive()||busy||current!==data||pending!==intent)return;
          dismiss();lock(true);const ticket=++version;
          status.textContent=tr("جارٍ إزالة التعليق…","Removing comment…");
          try{
            await client.removeOwnComment(row);
            if(ticket===version&&alive())render({...data,comments:data.comments.filter(item=>item!==row)},
              tr("اتشال التعليق من العرض.","Comment removed from view."));
          }catch{
            if(ticket!==version||!alive())return;
            current=null;buttons=[];list.replaceChildren();
            status.textContent=tr("ما قدرناش نأكد الإزالة. حدّث القائمة قبل ما تحاول تاني.",
              "Could not confirm removal. Refresh the list before trying again.");
          }finally{if(ticket===version)lock(false);}
        });
      });
    }
  }
  async function load(target=0){
    if(!alive()||busy)return;
    dismiss();current=null;buttons=[];list.replaceChildren();
    const ticket=++version;
    prev.hidden=next.hidden=refresh.hidden=true;lock(true);
    status.textContent=tr("جارٍ تحميل تعليقاتك…","Loading your comments…");
    try{
      const data=await client.listOwnComments(target);
      if(ticket===version&&alive())render(data);
    }catch{
      if(ticket!==version||!alive())return;
      refresh.hidden=false;
      status.textContent=tr("ما قدرناش نحمّل تعليقاتك. جرّب التحديث.","Could not load your comments. Try refreshing.");
    }finally{if(ticket===version)lock(false);}
  }
  panel.addEventListener("toggle",()=>{if(panel.open)return load();reset();});
  prev.addEventListener("click",()=>{if(!prev.hidden)return load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)return load(page+1);});
  refresh.addEventListener("click",()=>{if(!refresh.hidden)return load(page);});
  reset();
  return Object.freeze({
    close(){panel.open=false;reset();},
    destroy(){destroyed=true;reset();root.replaceChildren();},
  });
}
