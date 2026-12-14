import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const TOKEN=/^[a-f0-9]{64}$/i;
const ELIGIBLE_ROLES=new Set(["admin","manager","team_leader","member"]);
const DENIED_CODES=new Set(["42501","P0002","23505","22023"]);

async function hashInvitation(token){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token.toLowerCase()));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}

/** @param {{enabled?:()=>boolean,getAuthClient?:Function,getServiceClient?:Function,allowedOrigins?:string[]}} config */
export function buildFirstCompanyInvitationHandler({enabled=()=>false,getAuthClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const origin=req.headers.get("Origin");
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
      "Vary":"Origin, Authorization","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    const json=(data,status)=>new Response(JSON.stringify(data),{status,headers:{...headers,"Content-Type":"application/json"}});
    const unavailable=()=>json({code:"FIRST_INVITATION_UNAVAILABLE"},403);
    if(req.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
    if(!enabled()||(origin!==null&&!origins.has(origin)))return unavailable();
    const bearer=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!bearer)return json({code:"SIGN_IN_REQUIRED"},401);
    if((req.headers.get("Content-Type")??"").split(";")[0].trim().toLowerCase()!=="application/json")
      return json({code:"JSON_REQUIRED"},415);
    let input;
    try{
      const text=await readLimitedRequestBody(req,1024);
      if(text===null)return json({code:"INVALID_INVITATION"},413);
      input=JSON.parse(text);
    }catch{return json({code:"INVALID_INVITATION"},400);}
    if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==2||
      !Object.hasOwn(input,"action")||!Object.hasOwn(input,"token")||input.action!=="accept_first"||
      typeof input.token!=="string"||!TOKEN.test(input.token))return json({code:"INVALID_INVITATION"},400);
    try{
      const auth=getAuthClient().auth,result=await auth.getUser(bearer[1]),user=result.data?.user;
      if(result.error||typeof user?.id!=="string"||!UUID.test(user.id))return json({code:"SIGN_IN_REQUIRED"},401);
      const email=typeof user.email==="string"?user.email.trim().toLowerCase():"";
      if(user.is_anonymous===true||!user.email_confirmed_at||email.length<5||email.length>320||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return unavailable();
      if(user.factors?.some(factor=>factor.status==="verified")){
        const claims=await auth.getClaims(bearer[1]);
        if(claims.error||claims.data?.claims?.sub!==user.id||claims.data.claims.aal!=="aal2")return unavailable();
      }
      const {data,error}=await getServiceClient().rpc("accept_first_company_invitation",{
        p_token_hash:await hashInvitation(input.token),p_actor:user.id.toLowerCase(),p_verified_email:email,
      });
      if(DENIED_CODES.has(error?.code))return unavailable();
      if(error||data?.status!=="accepted"||typeof data.company_id!=="string"||!UUID.test(data.company_id)||
        !ELIGIBLE_ROLES.has(data.role)||(data.team_id!==null&&(typeof data.team_id!=="string"||!UUID.test(data.team_id))))
        return json({code:"FIRST_INVITATION_UNCONFIRMED"},500);
      return json({success:true,membership:{company_id:data.company_id,role:data.role,team_id:data.team_id,status:"accepted"}},200);
    }catch{return json({code:"FIRST_INVITATION_UNCONFIRMED"},500);}
  };
}
