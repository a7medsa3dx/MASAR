import {normalizeGlobalUsername} from "./tenant-core.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function requestPersonalIdentity({supabase,userId,enabled=false,body,isCurrent}={}){
  if(enabled!==true)return null;
  if(typeof userId!=="string"||!UUID.test(userId)||typeof isCurrent!=="function"||!isCurrent())return null;
  async function exactSession(){
    if(!isCurrent())return null;
    const {data,error}=await supabase.auth.getSession();
    const session=data?.session;
    if(!isCurrent()||error||session?.user?.id!==userId||session.user.is_anonymous===true||
      typeof session.access_token!=="string"||!session.access_token)return null;
    return session.access_token;
  }
  const token=await exactSession();
  if(!token||!isCurrent())return null;
  const {data,error}=await supabase.functions.invoke("personal-identity",{
    body,headers:{Authorization:"Bearer "+token},
  });
  if(!isCurrent()||await exactSession()!==token||!isCurrent())return null;
  if(error){
    if(body.action!=="provision"||error.context?.status!==409)return null;
    try{
      const payload=await error.context.json();
      if(isCurrent()&&payload?.code==="PERSONAL_USERNAME_UNAVAILABLE")return {usernameUnavailable:true};
    }catch{ /* Keep other failures indistinguishable. */ }
    return null;
  }
  const i=data?.identity;
  if(data?.success!==true||i?.userId!==userId||i.accountStatus!=="active"||i.emailVerified!==true||
    i.anonymous!==false||Object.keys(i).length!==4)return null;
  return {identity:Object.freeze({userId,accountStatus:"active",emailVerified:true,anonymous:false})};
}

/** No auto-mount, company context, session mutation, credentials storage or fallback. */
export async function loadVerifiedPersonalIdentity(options){
  return (await requestPersonalIdentity({...options,body:{}}))?.identity??null;
}

export async function provisionVerifiedPersonalIdentity({username,...options}={}){
  let body={action:"provision"};
  if(username!==undefined)body={...body,username:normalizeGlobalUsername(username)};
  return requestPersonalIdentity({...options,body});
}
