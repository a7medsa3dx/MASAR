import {
  acceptPersonalCompanyInvite,
  confirmPersonalAccount,
  parsePersonalCompanyInvite,
  registerPersonalAccount,
} from "./personal-account-auth.mjs";
import {normalizeGlobalUsername} from "./tenant-core.mjs";
import {resolvePersonalAreaRoute} from "./personal-area-route.mjs";
import {loadVerifiedPersonalIdentity,provisionVerifiedPersonalIdentity} from "./personal-identity-client.mjs";

export function mountPersonalAccountShell({
  root,windowRef=globalThis.window,supabase,enabled=false,link={},mountProfile,mountWorkspaces,mountWorkspaceList,mountCompanyCreate,mountPublicPageEditor,mountInterestInbox,mountInterestSend,mountSaleTypes,mountCommissionSummary,mountTargetReview,mountReportsSetting,showWorkspaceModules=false,showInvitation=true,showReturnLink=true,
}={}){
  if(enabled!==true||!root||!supabase?.auth)return null;
  const doc=root.ownerDocument;
  const locale=doc.documentElement.lang==="en"?"en":"ar";
  const text=(ar,en)=>locale==="en"?en:ar;
  const el=(tag,value)=>{
    const node=doc.createElement(tag);
    if(value)node.textContent=value;
    return node;
  };
  const heading=el("h1",text("حسابك الشخصي","Your personal account"));
  const feedback=el("p");feedback.setAttribute("role","status");
  const authForm=el("form"), recover=el("form"), invitation=el("form"), profile=el("section");
  const button=(copy,type="button")=>{
    const node=el("button",copy);node.type=type;return node;
  };
  const field=(form,caption,type,attributes={})=>{
    const label=el("label",caption),input=el("input");input.type=type;
    Object.assign(input,{required:true,...attributes});label.append(input);form.append(label);return {label,input};
  };
  const userName=field(authForm,text("اسم المستخدم","Username"),"text",{maxLength:30,autocomplete:"username",dir:"ltr"});
  const email=field(authForm,text("البريد الإلكتروني","Email"),"email",{maxLength:320,autocomplete:"email",dir:"ltr"});
  const secret=field(authForm,text("كلمة المرور","Password"),"password",{maxLength:128});
  const submit=button("","submit"), change=button(""), signOut=button(text("تسجيل الخروج","Sign out"));
  const retryName=field(recover,text("اختار اسم مستخدم تاني","Choose another username"),"text",
    {maxLength:30,autocomplete:"username",dir:"ltr"});
  const recoverSubmit=button(text("احفظ الاسم","Save username"),"submit");
  const inviteTitle=el("h2",text("دعوة شركة","Company invitation"));
  invitation.append(inviteTitle);
  const inviteField=field(invitation,text("رابط الدعوة","Invitation link"),"url",{maxLength:2048,dir:"ltr"});
  const inviteButton=button(text("اقبل الدعوة","Accept invitation"),"submit");
  const inviteFeedback=el("p");inviteFeedback.setAttribute("role","status");
  invitation.append(inviteButton,inviteFeedback);
  const keep=el("a",text("ارجع إلى TeamHub","Back to TeamHub"));keep.href="/";
  authForm.append(submit,change);recover.append(recoverSubmit);
  const workspaceList=mountWorkspaceList||mountWorkspaces?el("section"):null;
  const companyCreate=mountCompanyCreate?el("section"):null;
  const interestSend=mountInterestSend?el("section"):null;
  root.replaceChildren(heading,feedback,authForm,recover,...(interestSend?[interestSend]:[]),profile,...(showInvitation?[invitation]:[]),
    ...[workspaceList,companyCreate].filter(Boolean),signOut,...(showReturnLink?[keep]:[]));

  let state="loading",mode="sign_in",closed=false,busy=false,revision=0,userId=null,mounted;
  let authReady=false,subscription,workspaceMounted,creationMounted,interestMounted,workspaceSelected=false;

  function announce(ar,en){feedback.textContent=text(ar,en);}
  function render(){
    const signed=state==="verified";
    authForm.hidden=state!=="signed_out";
    recover.hidden=state!=="username_unavailable";
    profile.hidden=!signed||!mountProfile||workspaceSelected;invitation.hidden=!signed||!showInvitation||workspaceSelected;
    if(interestSend)interestSend.hidden=!signed;
    if(workspaceList)workspaceList.hidden=!signed;
    if(companyCreate)companyCreate.hidden=!signed;
    signOut.hidden=!userId&&state!=="blocked";
    const signup=mode==="sign_up";
    userName.label.hidden=!signup;userName.input.required=signup;
    secret.input.minLength=signup?8:0;
    secret.input.pattern=signup?"(?=.*[A-Z])(?=.*[0-9]).{8,128}":"";
    if(!signup)secret.input.removeAttribute("pattern");
    secret.input.title=signup?text("٨ أحرف على الأقل، حرف إنجليزي كبير ورقم","At least 8 characters, an uppercase English letter and a digit"):"";
    secret.input.autocomplete=signup?"new-password":"current-password";
    submit.textContent=signup?text("أنشئ حساب","Create account"):text("سجّل دخول","Sign in");
    change.textContent=signup?text("عندي حساب بالفعل","I already have an account"):text("أنشئ حساب شخصي","Create a personal account");
    for(const control of [userName.input,email.input,secret.input,submit,change,retryName.input,recoverSubmit,
      inviteField.input,inviteButton,signOut])control.disabled=busy;
  }
  function clearProfile(){
    try{mounted?.destroy?.();}finally{mounted=null;profile.replaceChildren();}
  }
  function forgetInvitation(){
    inviteField.input.value="";inviteFeedback.textContent="";
  }
  function invalidate(){
    ++revision;interestMounted?.destroy();interestMounted=null;creationMounted?.destroy();creationMounted=null;
    workspaceMounted?.destroy();workspaceMounted=null;workspaceSelected=false;clearProfile();state="loading";
  }
  async function verify({expected,username}={}){
    invalidate();
    const key=revision;
    const active=()=>!closed&&revision===key;
    try{
      const result=await supabase.auth.getSession();
      if(!active())return;
      if(result.error)throw result.error;
      const next=result.data?.session?.user?.id??null;
      if(userId&&userId!==next)forgetInvitation();
      userId=next;
      if(!userId){state="signed_out";return;}
      if(expected&&expected!==userId)throw new Error("Personal session changed.");
      const pinned=userId;
      const isCurrent=()=>active()&&userId===pinned;
      const options={supabase,userId:pinned,enabled:true,isCurrent};
      const verified=username===undefined?await loadVerifiedPersonalIdentity(options):null;
      if(!isCurrent())return;
      const provision=verified?{identity:verified}:await provisionVerifiedPersonalIdentity({...options,username});
      if(!isCurrent())return;
      if(provision?.usernameUnavailable){
        state="username_unavailable";
        announce("اسم المستخدم ده مش متاح. اختار اسم تاني عشان تكمّل.","This username is unavailable. Choose another to continue.");
        return;
      }
      const route=resolvePersonalAreaRoute({
        enabled:true,auth:{authStatus:"authenticated",userId:pinned},verifiedIdentity:provision?.identity,
      });
      if(route.decision!=="personal_profile")throw new Error("Personal identity unavailable.");
      state="verified";announce("","");
      mounted=mountProfile?.({root:profile,supabase,userId:route.userId,locale,enabled:true,
        isCurrent:()=>isCurrent()&&state==="verified"});
      const isVerified=()=>isCurrent()&&state==="verified";
      interestMounted=mountInterestSend?.({root:interestSend,windowRef,supabase,userId:route.userId,locale,isCurrent:isVerified,
        sessionToken:async()=>{
          if(!isVerified())return null;
          const result=await supabase.auth.getSession(),session=result.data?.session;
          return isVerified()&&!result.error&&session?.user?.id===route.userId&&session.user.is_anonymous!==true&&
            typeof session.access_token==="string"?session.access_token:null;
        }});
      workspaceMounted=mountWorkspaces?mountWorkspaces({root:workspaceList,supabase,userId:route.userId,isCurrent:isVerified,onSelect:selected=>{if(isVerified()){workspaceSelected=selected;render();}}}):mountWorkspaceList?.({root:workspaceList,windowRef,supabase,userId:route.userId,locale,isCurrent:isVerified,showModules:showWorkspaceModules,mountPublicPageEditor,mountInterestInbox,mountSaleTypes,mountCommissionSummary,mountTargetReview,mountReportsSetting});
      creationMounted=mountCompanyCreate?.({root:companyCreate,supabase,userId:route.userId,locale,isCurrent:isVerified,
        onCreated:()=>void workspaceMounted?.refresh()});
    }catch{
      if(!active())return;
      state="blocked";
      announce("تعذر التحقق من الحساب الشخصي. اتأكد من تأكيد البريد وسجّل الدخول تاني.",
        "Could not verify this personal account. Confirm your email and sign in again.");
    }finally{if(active())render();}
  }
  function run(operation){
    if(busy||closed)return;
    busy=true;render();
    let key=revision;
    void (async()=>{
      try{await operation(()=>!closed&&revision===key,()=>{key=revision;});}
      catch{
        if(!closed&&revision===key)announce("تعذر إكمال الطلب. جرّب تاني.","Could not complete the request. Try again.");
      }finally{
        if(!closed&&revision===key){busy=false;render();}
      }
    })();
  }

  change.onclick=()=>{
    secret.input.value="";feedback.textContent="";
    mode=mode==="sign_in"?"sign_up":"sign_in";render();
  };
  authForm.onsubmit=event=>{
    event.preventDefault();
    if(state!=="signed_out")return;
    run(async (current,advance)=>{
      let password=secret.input.value;secret.input.value="";
      try{
        if(mode==="sign_up"){
          const result=await registerPersonalAccount({supabase,email:email.input.value,username:userName.input.value,
            password,emailRedirectTo:new URL("/personal/confirm",windowRef.location.origin).href});
          if(!current())return;
          if(result==="check_email"){
            mode="sign_in";
            announce("افتح رسالة تأكيد البريد في نفس المتصفح عشان تكمّل.","Open the confirmation email in this browser to continue.");
          }else if(result==="invalid"){
            announce("راجع البريد والاسم، وكلمة المرور لازم تكون ٨ أحرف على الأقل، وفيها حرف إنجليزي كبير ورقم.",
              "Check your email, username and password. Use at least eight characters, an uppercase English letter and a digit.");
          }else{
            const currentSession=await supabase.auth.getSession();
            if(!current())return;
            if(currentSession.data?.session){state="blocked";userId=currentSession.data.session.user?.id??null;}
            announce("تعذر بدء التسجيل. جرّب تسجيل الدخول لو عندك حساب.","Could not start registration. Sign in if you already have an account.");
          }
          return;
        }
        const result=await supabase.auth.signInWithPassword({email:email.input.value.trim().toLowerCase(),password});
        if(!current())return;
        if(result.error||!result.data?.session?.user?.id){
          announce("تعذر تسجيل الدخول. راجع البريد وكلمة المرور والتأكيد.",
            "Could not sign in. Check your email, password and confirmation.");
          return;
        }
        const pending=verify({expected:result.data.session.user.id});advance();await pending;
      }finally{password="";}
    });
  };
  recover.onsubmit=event=>{
    event.preventDefault();
    if(state!=="username_unavailable")return;
    let username;
    try{username=normalizeGlobalUsername(retryName.input.value);}catch{
      announce("اكتب اسم مستخدم صحيح.","Enter a valid username.");return;
    }
    retryName.input.value="";
    run(async (_current,advance)=>{
      const pending=verify({expected:userId,username});advance();await pending;
    });
  };
  invitation.onsubmit=event=>{
    event.preventDefault();
    if(state!=="verified")return;
    const token=parsePersonalCompanyInvite(inviteField.input.value,windowRef.location.origin);
    inviteField.input.value="";
    if(!token){
      inviteFeedback.textContent=text("حط رابط دعوة صحيح لـ TeamHub.","Enter a valid TeamHub invitation link.");
      return;
    }
    run(async current=>{
      inviteFeedback.textContent=text("جارٍ التحقق من الدعوة…","Checking your invitation…");
      try{
        const receipt=await acceptPersonalCompanyInvite({supabase,userId,token,isCurrent:current});
        if(!current())return;
        inviteFeedback.textContent=receipt
          ?text("الدعوة اتقبلت على نفس حسابك.","The invitation was accepted for this account.")
          :text("مقدرناش نأكد قبول الدعوة للحساب ده.","Could not confirm invitation acceptance for this account.");
        if(receipt)void workspaceMounted?.refresh();
      }catch{
        if(current())inviteFeedback.textContent=text("تعذر تأكيد الدعوة. راجعها مع شركتك.",
          "Could not confirm the invitation. Check with your company.");
      }
    });
  };
  signOut.onclick=()=>run(async (current,advance)=>{
    const result=await supabase.auth.signOut({scope:"local"});
    if(!current())return;
    if(result.error)throw result.error;
    forgetInvitation();announce("","");
    const pending=verify();advance();await pending;
  });
  subscription=supabase.auth.onAuthStateChange((event,session)=>{
    if(closed||!authReady||event==="INITIAL_SESSION"||event==="TOKEN_REFRESHED")return;
    if(busy&&!userId)return; // The initiating sign-in, callback or signup owns its result.
    if((session?.user?.id??null)===userId)return;
    invalidate();forgetInvitation();render();
    windowRef.setTimeout(()=>{
      if(closed)return;
      busy=false;
      void verify();
    },0);
  })?.data?.subscription;
  render();
  run(async(current,advance)=>{
    const confirmed=link.code?await confirmPersonalAccount({supabase,code:link.code}):null;
    if(!current())return;
    const pending=verify({expected:confirmed});advance();await pending;
    authReady=true;
    if((link.code&&!confirmed)||link.invalidConfirmation){
      announce("رابط التأكيد مش متاح هنا. اتأكد إنك بتفتحه في المتصفح اللي بدأت منه التسجيل.",
        "This confirmation link could not be used here. Open it in the browser where you started registration.");
    }
  });
  return {destroy(){
    closed=true;invalidate();forgetInvitation();secret.input.value="";root.replaceChildren();subscription?.unsubscribe?.();
  }};
}
