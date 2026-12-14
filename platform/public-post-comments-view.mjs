/** Lazy public comment list and explicit composer for one public post. */
export function mountPublicPostComments({root,postId,client,documentRef,locale,isProfileOpen}){
  const tr=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,text)=>{
    const node=documentRef.createElement(tag);
    if(text!==undefined)node.textContent=text;
    return node;
  };
  const panel=el("details"),status=el("p"),items=el("div"),form=el("form"),input=el("textarea");
  const label=el("label",tr("نص التعليق","Comment text"));
  const audience=el("p",tr("تعليقك واسم المستخدم العام هيظهروا للي يقدر يشوف المنشور العام.",
    "Your comment and public username will be visible to people who can see this public post."));
  const submit=el("button",tr("نشر التعليق","Post comment")),prev=el("button",tr("السابق","Previous"));
  const next=el("button",tr("التالي","Next")),refresh=el("button",tr("تحديث التعليقات","Refresh comments"));
  status.setAttribute("role","status");
  input.rows=3;input.required=true;input.maxLength=2000;
  submit.type="submit";prev.type=next.type=refresh.type="button";
  prev.hidden=next.hidden=refresh.hidden=form.hidden=true;
  label.append(input);form.append(audience,label,submit);
  panel.append(el("summary",tr("التعليقات","Comments")),status,items,form,prev,next,refresh);root.append(panel);
  let version=0,page=0,destroyed=false,busy=false,ready=false;
  const visible=()=>!destroyed&&isProfileOpen()&&panel.open;
  function lock(value){
    busy=value;input.disabled=prev.disabled=next.disabled=refresh.disabled=value;submit.disabled=value||!ready;
  }
  function reset(){
    ++version;page=0;ready=false;lock(false);
    input.value="";status.textContent="";items.replaceChildren();
    prev.hidden=next.hidden=refresh.hidden=form.hidden=true;
  }
  async function load(target,{announce="",clearDraft=false}={}){
    if(!visible()||busy)return;
    const ticket=++version;
    if(clearDraft)input.value="";
    ready=false;lock(true);items.replaceChildren();
    status.textContent=tr("جارٍ تحميل التعليقات…","Loading comments…");
    try{
      const result=await client.listComments(postId,target);
      if(ticket!==version||!visible())return;
      page=result.page;prev.hidden=page===0;next.hidden=!result.hasNext;refresh.hidden=false;form.hidden=false;
      for(const row of result.comments){
        const card=el("article"),heading=el("small",row.author_username?"@"+row.author_username:tr("عضو","Member"));
        const body=el("p",row.body);
        heading.setAttribute("dir","auto");body.setAttribute("dir","auto");body.style.whiteSpace="pre-wrap";
        card.append(heading,body);items.append(card);
      }
      ready=true;
      status.textContent=announce||(result.comments.length?"":tr("مفيش تعليقات لسه.","No comments yet."));
    }catch{
      if(ticket!==version||!visible())return;
      prev.hidden=next.hidden=true;refresh.hidden=false;
      status.textContent=announce?tr("التعليق اتنشر لكن القائمة ما اتحدّثتش.","Comment posted, but the list did not refresh."):
        tr("ما قدرناش نحمّل التعليقات. جرّب التحديث.","Could not load comments. Try refreshing.");
    }finally{if(ticket===version)lock(false);}
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!visible()||busy||!ready)return;
    const body=input.value.trim();
    if(!body||[...body].length>1000||body.includes("\u0000")){
      status.textContent=tr("اكتب تعليق لحد ١٠٠٠ حرف.","Enter a comment of up to 1,000 characters.");return;
    }
    const ticket=++version;
    ready=false;lock(true);status.textContent=tr("جارٍ نشر التعليق…","Posting comment…");
    try{
      await client.createComment(postId,body);
      if(ticket!==version||!visible())return;
      input.value="";lock(false);
      await load(0,{announce:tr("التعليق اتنشر.","Comment posted.")});
    }catch{
      if(ticket!==version||!visible())return;
      refresh.hidden=false;
      status.textContent=tr("ما قدرناش نأكد النشر. نصك موجود. حدّث التعليقات قبل ما تحاول تاني.",
        "Could not confirm posting. Your text is still here. Refresh comments before trying again.");
    }finally{if(ticket===version)lock(false);}
  });
  prev.addEventListener("click",()=>{if(!prev.hidden)return load(page-1,{clearDraft:true});});
  next.addEventListener("click",()=>{if(!next.hidden)return load(page+1,{clearDraft:true});});
  refresh.addEventListener("click",()=>{if(!refresh.hidden)return load(page);});
  panel.addEventListener("toggle",()=>{
    if(panel.open)return load(0);
    reset();
  });
  return Object.freeze({destroy(){destroyed=true;reset();}});
}
