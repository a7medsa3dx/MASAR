import {POST_REACTION_KINDS} from "./profile-text-posts-client.mjs";

const LABELS={like:["إعجاب","Like"],love:["حب","Love"],angry:["غضب","Angry"],clap:["تصفيق","Clap"]};

export function mountPublicPostReactions({root,postId,client,documentRef,locale,isProfileOpen}){
  const lang=locale==="en"?1:0;
  const tr=(ar,en)=>lang===1?en:ar;
  const el=(tag,copy)=>{
    const node=documentRef.createElement(tag);
    if(copy!==undefined)node.textContent=copy;
    return node;
  };
  const panel=el("details"),summary=el("summary",tr("التفاعلات","Reactions"));
  const status=el("p"),choices=el("div");
  const reload=el("button",tr("تحديث التفاعلات","Refresh reactions"));
  const remove=el("button",tr("شيل تفاعلي","Remove my reaction"));
  status.setAttribute("role","status");
  choices.setAttribute("role","group");
  choices.setAttribute("aria-label",tr("اختار تفاعل","Choose a reaction"));
  const buttons=new Map(POST_REACTION_KINDS.map(kind=>[kind,el("button",LABELS[kind][lang])]));
  for(const button of [...buttons.values(),remove,reload])button.type="button";
  choices.append(...buttons.values(),remove);
  panel.append(summary,status,choices,reload);root.append(panel);

  let generation=0,destroyed=false,busy=false,state=null;
  const visible=()=>!destroyed&&isProfileOpen()&&panel.open;
  function reflect(){
    reload.hidden=busy||!visible();
    choices.hidden=!state;
    remove.hidden=!state?.mine;
    remove.disabled=busy;
    for(const [kind,button] of buttons){
      const selected=state?.mine===kind;
      button.textContent=state?LABELS[kind][lang]+" ("+state.counts[kind]+")":LABELS[kind][lang];
      button.setAttribute("aria-pressed",String(selected));
      button.disabled=!state||busy;
    }
  }
  async function load(selection){
    if(!visible()||busy||(selection!==undefined&&(!state||state.mine===selection)))return;
    const ticket=++generation;
    busy=true;
    status.textContent=selection===undefined?tr("جارٍ تحميل التفاعلات…","Loading reactions…"):
      tr("جارٍ حفظ التفاعل…","Saving reaction…");
    reflect();
    try{
      const data=selection===undefined?await client.reactionSummary(postId):await client.setReaction(postId,selection);
      if(ticket!==generation||!visible())return;
      state=data;
      status.textContent=selection===undefined?"":tr("اتحدّث تفاعلك.","Reaction updated.");
    }catch{
      if(ticket!==generation||!visible())return;
      state=null;
      status.textContent=tr("ما قدرناش نأكد حالة التفاعل. جرّب التحديث.",
        "Could not confirm the reaction. Try refreshing.");
    }finally{
      if(ticket===generation){busy=false;reflect();}
    }
  }
  panel.addEventListener("toggle",()=>{
    if(panel.open)return load();
    ++generation;state=null;busy=false;status.textContent="";reflect();
  });
  for(const [kind,button] of buttons)button.addEventListener("click",()=>load(kind));
  remove.addEventListener("click",()=>load(null));
  reload.addEventListener("click",()=>load());
  reflect();
  return Object.freeze({destroy(){destroyed=true;++generation;state=null;status.textContent="";reflect();}});
}
