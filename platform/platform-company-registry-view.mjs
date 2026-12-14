import {loadPlatformCompanyRegistry} from "./platform-company-registry-client.mjs";

export function mountPlatformCompanyRegistry({windowRef=globalThis.window,createClient,backendUrl,publishableKey,
  enabled=windowRef?.TEAMHUB_PLATFORM_REGISTRY_ENABLED===true}={}){
  if(windowRef?.location?.pathname!=="/platform-registry")return null;
  const doc=windowRef.document,main=doc?.querySelector("main.container");
  if(!main)return null;
  const tr=(ar,en)=>doc.documentElement.lang==="en"?en:ar;
  const el=(tag,text)=>{const x=doc.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
  const root=el("section");root.dataset.platformRegistry="";root.className="card";
  root.append(el("h1",tr("سجل شركات المنصة","Platform company registry")));
  main.append(root);
  doc.body.classList.add("el-app-ready");
  if(enabled!==true||typeof createClient!=="function"){
    root.append(el("p",tr("صفحة سجل المنصة مش مفعّلة.","The platform registry is not enabled.")));
    return null;
  }
  const form=el("form"),email=el("input"),password=el("input"),submit=el("button",tr("تحقّق وافتح السجل","Verify and open registry")),
    notice=el("p"),data=el("div"),footer=el("div");
  email.type="email";email.required=true;email.maxLength=320;email.autocomplete="username";
  password.type="password";password.required=true;password.maxLength=1024;password.autocomplete="current-password";
  submit.type="submit";
  const emailLabel=el("label",tr("البريد الموثّق ","Verified email "));
  const passwordLabel=el("label",tr("كلمة المرور ","Password "));
  emailLabel.append(email);passwordLabel.append(password);
  form.append(emailLabel,passwordLabel,submit);
  notice.setAttribute("role","status");
  root.append(form,notice,data,footer);
  let client=null,generation=0,busy=false,closed=false,cursor=null,history=[],activeUser=null,lastCheck=0;
  const show=(node,on)=>{node.hidden=!on;node.style.display=on?"":"none";};
  function discard(clientToClose){
    if(!clientToClose)return;
    void clientToClose.auth.signOut({scope:"local"}).catch(()=>{});
  }
  function reset(text=""){
    ++generation;
    const old=client;client=null;activeUser=null;
    password.value="";email.value="";history=[];cursor=null;busy=false;lastCheck=0;
    data.replaceChildren();footer.replaceChildren();notice.textContent=text;show(form,true);submit.disabled=false;
    discard(old);
  }
  const statuses={active:["نشطة","Active"],suspended:["موقوفة","Suspended"],archived:["مؤرشفة","Archived"]};
  function button(copy,callback){
    const b=el("button",copy);b.type="button";b.className="btn sec";b.onclick=callback;footer.append(b);return b;
  }
  const onScreen=()=>!closed&&root.isConnected&&windowRef.location.pathname==="/platform-registry";
  async function loadPage(next,previousPages){
    if(!onScreen()||!client||!activeUser||busy)return;
    const instance=client,ticket=++generation;
    const current=()=>onScreen()&&ticket===generation&&instance===client;
    busy=true;data.replaceChildren();footer.replaceChildren();
    button(tr("تسجيل الخروج","Sign out"),()=>reset());notice.textContent=tr("جارٍ التحقق من الصلاحية…","Checking access…");
    try{
      const result=await loadPlatformCompanyRegistry({supabase:instance,enabled:true,cursor:next,current});
      if(!current())return;
      if(result?.access!=="allowed"){
        reset(tr("الحساب ده مالوش صلاحية سجل المنصة.","This account cannot access the platform registry."));
        return;
      }
      cursor=next;history=previousPages;lastCheck=Date.now();
      notice.textContent=result.rows.length?tr("عرض فقط. مفيش بيانات موظفين هنا.","Read only. Employee records are not available here."):
        tr("مفيش شركات في الصفحة دي.","No companies on this page.");
      if(result.rows.length){
        const list=el("ul");
        for(const row of result.rows){
          const item=el("li");item.append(el("strong",row.name),el("span"," · "+tr(...statuses[row.status])));list.append(item);
        }
        data.append(list);
      }
      if(history.length)button(tr("السابق","Previous"),()=>void loadPage(history.at(-1),history.slice(0,-1)));
      if(result.nextCursor)button(tr("التالي","Next"),()=>void loadPage(result.nextCursor,[...history,cursor]));
      button(tr("تحديث","Refresh"),()=>void loadPage(cursor,history));
    }catch{
      if(current())reset(tr("تعذر التأكد من صلاحية سجل المنصة.","Platform registry access could not be verified."));
    }finally{if(current())busy=false;}
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!onScreen())return;
    const ticket=++generation,identity=email.value.trim().toLowerCase();
    let secret=password.value;
    password.value="";
    busy=true;submit.disabled=true;notice.textContent=tr("جارٍ التحقق من الحساب…","Verifying your account…");
    const current=()=>onScreen()&&ticket===generation;
    let scope=null,owned=false;
    try{
      const instance=createClient(backendUrl,publishableKey,{auth:{
        storageKey:"teamhub-platform-registry-mem",persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,
      }});
      scope=instance;
      const awaiting=instance.auth.signInWithPassword({email:identity,password:secret});
      secret="";
      const {data:auth,error}=await awaiting;
      if(!current())return;
      const user=auth?.user,session=auth?.session;
      if(error||!session?.access_token||!user?.id||user.is_anonymous===true||!user.email_confirmed_at||
        user.email?.trim().toLowerCase()!==identity)throw new Error("Unverified account");
      const mfa=await instance.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
      if(!current())return;
      if(mfa.error||!["aal1","aal2"].includes(mfa.data?.currentLevel)||!["aal1","aal2"].includes(mfa.data?.nextLevel))
        throw new Error("Unverified authentication assurance");
      if(mfa.data.nextLevel==="aal2"&&mfa.data.currentLevel!=="aal2"){
        reset(tr("الحساب محتاج إكمال التحقق الإضافي.","This account requires additional verification."));
        return;
      }
      client=instance;owned=true;activeUser=user.id;show(form,false);
      busy=false;void loadPage(null,[]);
    }catch{if(current())reset(tr("تعذر التحقق من الحساب.","Could not verify the account."));}
    finally{
      secret="";
      if(!owned)discard(scope);
      if(current()){busy=false;submit.disabled=false;}
    }
  };
  const onFocus=()=>{
    if(client&&!busy&&onScreen()&&doc.visibilityState!=="hidden"&&Date.now()-lastCheck>5000)void loadPage(cursor,history);
  };
  const release=()=>reset();
  windowRef.addEventListener("focus",onFocus);doc.addEventListener("visibilitychange",onFocus);
  const checkWhileVisible=windowRef.setInterval(onFocus,30000);
  windowRef.addEventListener("pagehide",release);
  return Object.freeze({destroy(){
    closed=true;release();windowRef.clearInterval(checkWhileVisible);windowRef.removeEventListener("focus",onFocus);
    doc.removeEventListener("visibilitychange",onFocus);windowRef.removeEventListener("pagehide",release);root.remove();
  }});
}
