import {createProfilePrivacyClient,PROFILE_VISIBILITY,CONNECTION_POLICY} from "./profile-privacy-client.mjs";

export function mountProfilePrivacyView({root,supabase,sessionUserId,documentRef=globalThis.document,locale="ar"}={}) {
  const client=createProfilePrivacyClient({supabase,sessionUserId});
  const tr=(ar,en)=>locale==="en"?en:ar;
  const make=(tag,value)=>{
    const node=documentRef.createElement(tag);
    if (value!==undefined) node.textContent=value;
    return node;
  };
  const details=make("details"), summary=make("summary",tr("خصوصية ملفي الشخصي","My profile privacy"));
  const form=make("form"), fields=make("fieldset"), status=make("p"), retry=make("button",tr("إعادة المحاولة","Retry"));
  const discover=make("input"); discover.type="checkbox";
  const headline=make("input"); headline.type="text"; headline.maxLength=160;
  const options=(items,labels)=>{
    const select=make("select");
    items.forEach((key,i)=>{const node=make("option",labels[i]);node.value=key;select.append(node);});
    return select;
  };
  const visibility=options(PROFILE_VISIBILITY,[tr("خاص","Private"),tr("شركتي","My company"),tr("اتصالاتي","My connections"),tr("عام","Public")]);
  const policy=options(CONNECTION_POLICY,[tr("لا أحد","Nobody"),tr("شركتي فقط","My company only"),tr("أي مستخدم","Any TeamHub user")]);
  const label=(text,node)=>{const l=make("label",text+" ");l.append(node);return l;};
  const save=make("button",tr("حفظ إعدادات الخصوصية","Save privacy settings"));save.type="submit";
  status.setAttribute("role","status");
  retry.type="button";retry.hidden=true;
  fields.append(label(tr("السماح بظهوري في البحث","Allow people to find me in search"),discover),
    label(tr("نبذة قصيرة","Headline"),headline),label(tr("مَن يشوف ملفي الشخصي؟","Who can view my profile?"),visibility),
    label(tr("مَن يقدر يبعت طلب اتصال؟","Who can send connection requests?"),policy),save);
  form.hidden=true;fields.disabled=true;
  form.append(fields);details.append(summary,status,retry,form);root.replaceChildren(details);
  let loaded=false,busy=false,destroyed=false;
  const render = value => {
    discover.checked=value.discoverable;headline.value=value.headline??"";
    visibility.value=value.profile_visibility;policy.value=value.connection_policy;
  };
  const load=async()=>{
    if (loaded||busy||destroyed||!details.open) return;
    busy=true;retry.hidden=true;
    status.textContent=tr("جارٍ تحميل إعدادات الخصوصية…","Loading privacy settings…");
    try{
      const value=await client.load();if(destroyed)return;
      render(value);loaded=true;form.hidden=false;fields.disabled=false;status.textContent="";
    }catch{
      if(!destroyed){retry.hidden=false;status.textContent=tr("إعدادات الخصوصية مش متاحة دلوقتي.","Privacy settings are unavailable right now.");}
    }finally{busy=false;}
  };
  details.addEventListener("toggle",load);retry.addEventListener("click",load);
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!loaded||busy||destroyed||!details.open)return;
    busy=true;fields.disabled=true;status.textContent=tr("جارٍ الحفظ…","Saving…");
    try{
      const value=await client.save({discoverable:discover.checked,headline:headline.value,
        profile_visibility:visibility.value,connection_policy:policy.value});
      if(destroyed)return;
      render(value);status.textContent=tr("تم حفظ إعدادات الخصوصية.","Privacy settings saved.");
    }catch{
      if(!destroyed)status.textContent=tr("التغييرات ما اتحفظتش. جرّب تاني.","Changes were not saved. Try again.");
    }finally{busy=false;if(!destroyed)fields.disabled=false;}
  });
  return Object.freeze({destroy(){destroyed=true;root.replaceChildren();}});
}
