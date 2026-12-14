import {mountPublicPostComments} from "./public-post-comments-view.mjs";
import {mountPublicPostReactions} from "./public-post-reactions-view.mjs";
import {createProfileTextPostsClient} from "./profile-text-posts-client.mjs";

export function mountPublicProfileTextPostsView({root,profileId,sessionUserId,supabase,documentRef,locale,reactionsEnabled=false,commentsEnabled=false}){
  const client=createProfileTextPostsClient({supabase,sessionUserId});
  const tr=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,copy)=>{
    const node=documentRef.createElement(tag);
    if(copy!==undefined)node.textContent=copy;
    return node;
  };
  const panel=el("details"),summary=el("summary",tr("المنشورات العامة","Public posts"));
  const status=el("p"),items=el("div"),prev=el("button",tr("السابق","Previous"));
  const next=el("button",tr("التالي","Next")),refresh=el("button",tr("تحديث","Refresh"));
  status.setAttribute("role","status");
  prev.type=next.type=refresh.type="button";
  prev.hidden=next.hidden=refresh.hidden=true;
  panel.append(summary,status,items,prev,next,refresh);root.replaceChildren(panel);
  let request=0,page=0;
  let destroyed=false,postPanels=[];
  function clearItems(){
    for(const view of postPanels)view.destroy();
    postPanels=[];
    items.replaceChildren();
  }
  async function load(target){
    if(destroyed||!panel.open)return;
    const current=++request;
    clearItems();prev.hidden=next.hidden=refresh.hidden=true;
    status.textContent=tr("جارٍ تحميل المنشورات…","Loading posts…");
    try{
      const data=await client.listPublic(profileId,target);
      if(destroyed||!panel.open||current!==request)return;
      page=data.page;prev.hidden=page===0;next.hidden=!data.hasNext;refresh.hidden=false;
      for(const post of data.posts){
        const body=el("p",post.body);
        body.setAttribute("dir","auto");body.style.whiteSpace="pre-wrap";
        if(reactionsEnabled===true||commentsEnabled===true){
          const card=el("article");card.append(body);items.append(card);
          const options={root:card,postId:post.id,client,documentRef,locale,
            isProfileOpen:()=>!destroyed&&panel.open&&current===request};
          if(reactionsEnabled===true)postPanels.push(mountPublicPostReactions(options));
          if(commentsEnabled===true)postPanels.push(mountPublicPostComments(options));
        }else items.append(body);
      }
      status.textContent=data.posts.length?"":tr("مفيش منشورات عامة هنا.","No public posts here.");
    }catch{
      if(destroyed||!panel.open||current!==request)return;
      refresh.hidden=false;
      status.textContent=tr("ما قدرناش نحمّل المنشورات. جرّب التحديث.","Could not load posts. Try refreshing.");
    }
  }
  panel.addEventListener("toggle",()=>{
    if(panel.open)return load(0);
    ++request;clearItems();status.textContent="";prev.hidden=next.hidden=refresh.hidden=true;
  });
  prev.addEventListener("click",()=>{if(!prev.hidden)return load(page-1);});
  next.addEventListener("click",()=>{if(!next.hidden)return load(page+1);});
  refresh.addEventListener("click",()=>{if(!refresh.hidden)return load(page);});
  return Object.freeze({destroy(){destroyed=true;++request;clearItems();root.replaceChildren();}});
}
