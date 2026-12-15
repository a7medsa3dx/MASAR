const cvLabels={title:"المسمى المهني",bio:"النبذة",experience:"الخبرات",education:"التعليم",skills:"المهارات",achievements:"الإنجازات"};

export function mountPublicCompanies({root,supabase,windowRef,enabled=false}){
  if(enabled!==true)return null;
  const doc=root.ownerDocument;
  const node=(tag,value)=>{
    const el=doc.createElement(tag);
    if(value!==undefined)el.textContent=value;
    return el;
  };
  const heading=node("h1","دليل الشركات"),nav=node("nav"),status=node("p"),main=node("div");
  status.setAttribute("role","status");
  root.replaceChildren(heading,nav,status,main);
  let currentSession=null,revision=0,destroyed=false;
  let active=new URL(windowRef.location.href).searchParams.get("company");
  let subscription;

  function button(label,handler){
    const el=node("button",label);el.type="button";el.onclick=handler;return el;
  }
  function field(form,label,element){
    const wrapper=node("label",label);wrapper.append(element);form.append(wrapper);return element;
  }
  function input(type="text"){
    const el=node("input");el.type=type;return el;
  }
  function submit(form,label,run){
    const action=node("button",label);action.type="submit";form.append(action);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(action.disabled)return;
      action.disabled=true;
      try{await run();}catch(error){if(form.isConnected)status.textContent=message(error);}
      finally{action.disabled=false;}
    };
  }
  function message(error){
    if(error?.context?.status===409)return "الطلب ده اتبعت قبل كده.";
    if(error?.context?.status===403)return "الإجراء غير متاح للحساب أو الشركة دي.";
    if(error?.context?.status===400)return "راجع البيانات أو الصورة وحاول تاني.";
    return "تعذّر تأكيد العملية. حاول تاني.";
  }
  async function call(body,ticket){
    const pinned=currentSession;
    const reply=await supabase.functions.invoke("public-companies",{
      body,...(pinned?{headers:{Authorization:"Bearer "+pinned.access_token}}:{}),
    });
    if(destroyed||ticket!==revision||pinned?.user?.id!==currentSession?.user?.id)throw Error("View changed");
    if(reply.error||reply.data?.success!==true)throw reply.error??Error("Unconfirmed");
    return reply.data.result;
  }
  const safePng=value=>typeof value==="string"&&value.length<=174764&&/^[A-Za-z0-9+/]+={0,2}$/.test(value);
  function displayPage(company){
    const el=node("article");
    if(safePng(company.logo_png)){
      const image=node("img");image.alt="شعار "+company.name;image.src="data:image/png;base64,"+company.logo_png;el.append(image);
    }
    el.append(node("h2",company.name),node("p",company.summary));
    return el;
  }
  function navigate(slug){
    active=slug;
    const url=new URL(windowRef.location.href);
    if(slug)url.searchParams.set("company",slug);else url.searchParams.delete("company");
    windowRef.history.pushState(null,"",url);
    void render();
  }
  async function directory(ticket,target,after){
    const rows=await call({action:"directory",...(after?{after}:{})},ticket);
    if(!rows.length&&!after)target.append(node("p","مفيش شركات منشورة حاليًا."));
    for(const company of rows){
      const card=displayPage(company), link=node("a","افتح صفحة "+company.name);
      link.href="?company="+encodeURIComponent(company.slug);
      link.onclick=event=>{if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();navigate(company.slug);};
      card.append(link);target.append(card);
    }
    if(rows.length===25){
      const more=button("شركات أكتر",async()=>{
        more.disabled=true;
        try{await directory(ticket,target,rows.at(-1).slug);more.remove();}
        catch(error){more.disabled=false;if(ticket===revision)status.textContent=message(error);}
      });
      target.append(more);
    }
  }
  async function companyPage(ticket,target,slug){
    const company=await call({action:"page",slug},ticket);
    if(!company){target.append(node("p","الصفحة غير متاحة."));return;}
    target.append(displayPage(company));
    if(!currentSession){target.append(node("p","سجّل دخولك عشان تبعت طلب اهتمام."));return;}
    const form=node("form");form.append(node("h2","حابب أشتغل معاكم"));
    const body=field(form,"رسالة قصيرة",node("textarea"));body.maxLength=1000;body.required=true;
    const choices=await call({action:"own_cv_fields"},ticket);
    const accepted=new Map();
    for(const [key,label] of Object.entries(cvLabels)){
      if(typeof choices?.[key]!=="string"||!choices[key])continue;
      const checkbox=field(form,"شارك "+label,input("checkbox"));
      accepted.set(key,checkbox);
      const sample=node("details");
      sample.append(node("summary","معاينة "+label),node("p",choices[key]));
      form.append(sample);
    }
    submit(form,"ابعت طلب اهتمام",async()=>{
      await call({action:"interest",slug,message:body.value,fields:[...accepted].filter(([,box])=>box.checked).map(([key])=>key)},ticket);
      form.replaceChildren(node("p","طلب الاهتمام اتبعت."));
      status.textContent="طلب الاهتمام اتبعت.";
    });
    target.append(form);
  }
  async function inbox(ticket,target,workspace,cursor){
    const rows=await call({action:"inbox",company_id:workspace.id,...cursor},ticket);
    if(!rows.length&&!cursor)target.append(node("p","مفيش طلبات اهتمام."));
    for(const row of rows){
      const item=node("article");item.append(node("p",row.message));
      const details=node("dl");
      for(const [key,label] of Object.entries(cvLabels)){
        if(typeof row.shared_profile?.[key]==="string")details.append(node("dt",label),node("dd",row.shared_profile[key]));
      }
      item.append(details);target.append(item);
    }
    if(rows.length===25){
      const more=button("طلبات أقدم",async()=>{
        more.disabled=true;
        const last=rows.at(-1);
        try{await inbox(ticket,target,workspace,{before:last.created_at,before_id:last.id});more.remove();}
        catch(error){more.disabled=false;if(ticket===revision)status.textContent=message(error);}
      });
      target.append(more);
    }
  }
  async function management(ticket,target){
    const workspaces=await call({action:"workspaces"},ticket);
    if(!workspaces.length)return;
    const section=node("section"),chooser=node("select"),panel=node("div");
    section.append(node("h2","إدارة صفحة الشركة وطلبات الاهتمام"));
    field(section,"اختار الشركة",chooser);section.append(panel);target.append(section);
    chooser.append(node("option","اختار شركة"));
    chooser.options[0].value="";
    for(const workspace of workspaces){
      const option=node("option",workspace.name);option.value=workspace.id;chooser.append(option);
    }
    let selection=0;
    chooser.onchange=async()=>{
      const selected=++selection,workspace=workspaces.find(value=>value.id===chooser.value);
      const space=node("div");
      panel.replaceChildren(space);
      if(!workspace)return;
      try{
        if(workspace.can_publish){
          const saved=await call({action:"editor",company_id:workspace.id},ticket);
          if(selected!==selection||ticket!==revision)return;
          const form=node("form");form.append(node("h3","الصفحة العامة"));
          const name=field(form,"اسم الشركة المعروض",input());name.required=true;name.maxLength=120;name.value=saved.name??workspace.name;
          const summary=field(form,"نبذة الشركة",node("textarea"));summary.maxLength=1600;summary.value=saved.summary??"";
          const logo=field(form,"شعار PNG حتى 128 KiB",input("file"));logo.accept="image/png";
          const remove=field(form,"إزالة الشعار",input("checkbox"));
          const published=field(form,"انشر الصفحة",input("checkbox"));published.checked=saved.published;
          submit(form,"احفظ الصفحة",async()=>{
            const payload={action:"edit",company_id:workspace.id,name:name.value,summary:summary.value,published:published.checked};
            const file=logo.files[0];
            if(file){
              if(file.type!=="image/png"||file.size>131072)throw Error("Invalid logo");
              const bytes=new Uint8Array(await file.arrayBuffer());
              let binary="";
              for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
              payload.logo_png=btoa(binary);
            }else if(remove.checked)payload.logo_png=null;
            if(selected!==selection||!form.isConnected)return;
            await call(payload,ticket);
            if(selected===selection)status.textContent="الصفحة اتحفظت.";
          });
          space.append(form);
        }
        if(workspace.can_delegate){
          const form=node("form");form.append(node("h3","صلاحية مسؤول التوظيف"));
          const member=field(form,"معرّف حساب عضو الشركة",input());member.required=true;member.maxLength=36;
          const enabled=field(form,"يسمح له بقراءة طلبات الاهتمام",input("checkbox"));enabled.checked=true;
          submit(form,"احفظ الصلاحية",async()=>{
            if(selected!==selection||!form.isConnected)return;
            await call({action:"delegate",company_id:workspace.id,user_id:member.value.trim(),enabled:enabled.checked},ticket);
            if(selected===selection)status.textContent="الصلاحية اتحدّثت.";
          });
          space.append(form);
        }
        if(workspace.can_read){
          const requests=node("section");requests.append(node("h3","طلبات الاهتمام"));
          space.append(requests);
          await inbox(ticket,requests,workspace);
        }
      }catch(error){if(selected===selection&&ticket===revision)status.textContent=message(error);}
    };
  }

  async function render(){
    if(destroyed)return;
    const ticket=++revision,page=node("section"),manage=node("div");
    main.replaceChildren(page,manage);nav.replaceChildren();status.textContent="";
    nav.append(button("كل الشركات",()=>navigate(null)));
    if(currentSession){
      nav.append(button("تسجيل الخروج",async()=>{
        const result=await supabase.auth.signOut({scope:"local"});
        if(result.error)status.textContent="تعذّر تسجيل الخروج.";
      }));
    }else{
      const form=node("form"),email=field(form,"البريد الإلكتروني",input("email")),password=field(form,"كلمة المرور",input("password"));
      email.required=password.required=true;password.autocomplete="current-password";
      submit(form,"سجّل دخول",async()=>{
        const result=await supabase.auth.signInWithPassword({email:email.value.trim(),password:password.value});
        password.value="";
        if(result.error)throw result.error;
      });
      nav.append(form);
    }
    try{if(active)await companyPage(ticket,page,active);else await directory(ticket,page);}
    catch(error){if(ticket===revision)page.append(node("p",message(error)));}
    if(ticket===revision&&currentSession){
      try{await management(ticket,manage);}catch(error){if(ticket===revision)status.textContent=message(error);}
    }
  }
  function changeSession(session,repaint=false){
    if(destroyed)return;
    const changed=currentSession?.user?.id!==session?.user?.id;
    currentSession=session??null;
    if(changed||repaint)void render();
  }
  const onPop=()=>{active=new URL(windowRef.location.href).searchParams.get("company");void render();};
  windowRef.addEventListener("popstate",onPop);
  let authEvents=0;
  subscription=supabase.auth.onAuthStateChange((_event,session)=>{
    authEvents++;
    queueMicrotask(()=>changeSession(session));
  }).data.subscription;
  const initialEvent=authEvents;
  void supabase.auth.getSession().then(({data,error})=>{
    if(authEvents===initialEvent)changeSession(error?null:data.session,true);
    else if(revision===0)void render();
  }).catch(()=>{if(revision===0)void render();});
  return {destroy(){destroyed=true;++revision;subscription.unsubscribe();windowRef.removeEventListener("popstate",onPop);root.replaceChildren();}};
}
