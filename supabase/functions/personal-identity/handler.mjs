import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Own account only. This result cannot grant company access.
 * @param {{enabled?: ()=>boolean, provisionEnabled?: ()=>boolean, allowedOrigins?: string[], getAuthClient?: Function, getAccountClient?: Function}} dependencies
 */
export function buildPersonalIdentityHandler({enabled=()=>false,provisionEnabled=()=>false,allowedOrigins=[],getAuthClient,getAccountClient}={}){
  const origins=new Set(allowedOrigins);
  return async request=>{
    const origin=request.headers.get("Origin");
    const allowed=origin===null||origins.has(origin);
    const headers={
      "Cache-Control":"private, no-store",
      "Vary":"Origin, Authorization",
      "X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    };
    if(origin!==null&&allowed)headers["Access-Control-Allow-Origin"]=origin;
    const send=(body,status)=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json"}});
    if(!allowed||!enabled())return send({code:"PERSONAL_IDENTITY_UNAVAILABLE"},403);
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send({code:"METHOD_NOT_ALLOWED"},405);
    const authorization=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!authorization)return send({code:"AUTH_REQUIRED"},401);

    let body={};
    try{
      const raw=await readLimitedRequestBody(request,512);
      if(raw===null)return send({code:"REQUEST_TOO_LARGE"},413);
      body=raw===""?{}:JSON.parse(raw);
      if(!body||typeof body!=="object"||Array.isArray(body))
        return send({code:"INVALID_REQUEST"},400);
    }catch{return send({code:"INVALID_REQUEST"},400);}
    const provision=body.action==="provision";
    if(provision){
      if(!provisionEnabled())return send({code:"PERSONAL_IDENTITY_UNAVAILABLE"},403);
      if(Object.keys(body).some(key=>key!=="action"&&key!=="username")||
        (Object.hasOwn(body,"username")&&typeof body.username!=="string"))return send({code:"INVALID_REQUEST"},400);
    }else if(Object.keys(body).length!==0)return send({code:"INVALID_REQUEST"},400);

    try{
      const jwt=authorization[1],auth=getAuthClient().auth;
      const {data,error}=await auth.getUser(jwt);
      const user=data?.user;
      if(error||typeof user?.id!=="string"||!UUID.test(user.id)||user.is_anonymous!==false)
        return send({code:"AUTH_REQUIRED"},401);
      if(typeof user.email!=="string"||!user.email.trim()||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send({code:"PERSONAL_IDENTITY_UNAVAILABLE"},403);

      if(user.factors?.some(factor=>factor.status==="verified")){
        const assurance=await auth.getClaims(jwt),claims=assurance.data?.claims;
        if(assurance.error||claims?.sub!==user.id||claims.aal!=="aal2")
          return send({code:"PERSONAL_IDENTITY_UNAVAILABLE"},403);
      }

      const client=getAccountClient();
      const read=()=>client.from("profiles").select("id, active, account_status")
        .eq("id",user.id).maybeSingle();
      let result=await read();
      if(provision&&!result.error&&!result.data&&user.user_metadata?.teamhub_personal_signup===true){
        const rawUsername=body.username??user.user_metadata?.username;
        const username=typeof rawUsername==="string"?rawUsername.trim().normalize("NFKC").toLowerCase():"";
        if(!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username))return send({code:"PERSONAL_USERNAME_INVALID"},400);
        const created=await client.rpc("provision_verified_personal_identity",{p_user_id:user.id,p_username:username});
        if(created.error?.code==="23505")return send({code:"PERSONAL_USERNAME_UNAVAILABLE"},409);
        if(created.error)return send({code:"PERSONAL_IDENTITY_UNCONFIRMED"},503);
        result=await read();
      }
      if(result.error)return send({code:"PERSONAL_IDENTITY_UNCONFIRMED"},503);
      const account=result.data;
      if(account?.id!==user.id||account.active!==true||account.account_status!=="active")
        return send({code:"PERSONAL_IDENTITY_UNAVAILABLE"},403);
      return send({success:true,identity:{userId:user.id,accountStatus:"active",emailVerified:true,anonymous:false}},200);
    }catch{return send({code:"PERSONAL_IDENTITY_UNCONFIRMED"},503);}
  };
}
