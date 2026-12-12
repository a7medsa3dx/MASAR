import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=x=>typeof x==="string"&&UUID.test(x);
const LIMITS={title:120,bio:1200,experience:3600,education:2400,skills:1600,achievements:2400};

/** @param {{enabled?:()=>boolean,origin?:string|null,getAuth:Function,getService:Function}} config */
export function buildCompanyInterestSharedCv({enabled=()=>false,origin=null,getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"SHARED_CV_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,512);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||Array.isArray(body)||typeof body!=="object"||Object.keys(body).length!==2||
      !id(body.company_id)||!id(body.request_id))return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),result=await auth.getUser(match[1]),user=result.data?.user;
      if(result.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),request=body.request_id.toLowerCase();
      const {data,error}=await getService().rpc("read_company_interest_shared_cv",{
        p_actor:user.id,p_company:company,p_request:request,
      });
      if(error?.code==="42501")return send(403,{code:"SHARED_CV_UNAVAILABLE"});
      if(error)throw Error("Shared text unavailable");
      if(data===null)return send(404,{code:"REQUEST_NOT_FOUND"});
      if(data?.company_id!==company||data.request_id!==request||
         !data.fields||typeof data.fields!=="object"||Array.isArray(data.fields))throw Error("Invalid consent receipt");
      const entries=Object.entries(data.fields).filter(([key])=>Object.hasOwn(LIMITS,key));
      if(entries.some(([key,value])=>typeof value!=="string"||!value.trim()||[...value].length>LIMITS[key]))
        throw Error("Invalid shared field");
      return send(200,{company_id:company,request_id:request,fields:Object.fromEntries(entries)});
    }catch{return send(503,{code:"SHARED_CV_UNCONFIRMED"});}
  };
}
