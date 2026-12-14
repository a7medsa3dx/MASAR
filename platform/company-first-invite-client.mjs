const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INVITE=/^[0-9a-f]{64}$/i;
const ROLES=new Set(["admin","manager","team_leader","member"]);

export function createFirstInviteAuthClient(createClient,url,key){
  return createClient(url,key,{auth:{
    storageKey:"teamhub-first-invite-mem",persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,
  }});
}

/** The temporary Auth client must never be the app's normal session client. */
export async function acceptFirstInviteWithAuth({createTemporaryClient,email,password,token,current=()=>true}){
  if(!current())return null;
  const secret=typeof token==="string"&&INVITE.test(token)?token:null;
  const identity=typeof email==="string"?email.trim().toLowerCase():"";
  if(!secret||identity.length>320||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity)||
    typeof password!=="string"||!password||password.length>1024) return {state:"credentials"};
  const client=createTemporaryClient();
  let signed=false,submitted=false;
  try{
    const {data,error}=await client.auth.signInWithPassword({email:identity,password});
    const session=data?.session,user=data?.user;
    signed=Boolean(session?.access_token);
    if(!current())return null;
    if(error||!signed||user?.is_anonymous===true||!user?.email_confirmed_at||
      typeof user?.email!=="string"||user.email.trim().toLowerCase()!==identity||!UUID.test(user?.id??""))
      return {state:"credentials"};
    const auth=await client.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
    if(!current())return null;
    if(auth.error||!["aal1","aal2"].includes(auth.data?.currentLevel)||
      !["aal1","aal2"].includes(auth.data?.nextLevel))return {state:"credentials"};
    if(auth.data.nextLevel==="aal2"&&auth.data.currentLevel!=="aal2")return {state:"mfa_required"};
    submitted=true;
    const result=await client.functions.invoke("company-first-invitation",{
      headers:{Authorization:"Bearer "+session.access_token},body:{action:"accept_first",token:secret},
    });
    if(!current())return null;
    if(result.error?.context?.status===403)return {state:"unavailable"};
    const membership=result.data?.membership;
    if(result.error||result.data?.success!==true||membership?.status!=="accepted"||!UUID.test(membership.company_id??"")||
      !ROLES.has(membership.role)||(membership.team_id!==null&&!UUID.test(membership.team_id??"")))
      return {state:"unconfirmed"};
    return {state:"accepted"};
  }catch{
    return current()?{state:submitted?"unconfirmed":"credentials"}:null;
  }finally{
    if(signed){
      try{await client.auth.signOut({scope:"local"});}catch{ /* Discard this in-memory client anyway. */ }
    }
  }
}
