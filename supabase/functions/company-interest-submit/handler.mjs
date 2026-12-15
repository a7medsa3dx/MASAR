import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;
const id=x=>typeof x==="string"&&UUID.test(x);
const CV_LIMITS={title:120,bio:1200,experience:3600,education:2400,skills:1600,achievements:2400};
function validConsent(value){
  return value&&typeof value==="object"&&!Array.isArray(value)&&Object.entries(value).every(([key,field])=>
    Object.hasOwn(CV_LIMITS,key)&&typeof field==="string"&&!field.includes("\u0000")&&!!field.trim()&&
    [...field].length<=CV_LIMITS[key]);
}

/** @param {{enabled?:()=>boolean,cvEnabled?:()=>boolean,origin?:string|null,getAuth:Function,getService:Function}} config */
export function buildCompanyInterestSubmit({enabled=()=>false,cvEnabled=()=>false,origin=null,getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"INTEREST_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,cvEnabled()?84000:8192);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||Array.isArray(body)||typeof body!=="object"||!Object.keys(body).every(k=>["slug","message","reviewed_cv"].includes(k))||
      typeof body.slug!=="string"||!SLUG.test(body.slug)||typeof body.message!=="string"||
      body.message.includes("\u0000"))return send(400,{code:"INVALID_REQUEST"});
    const withConsent=Object.hasOwn(body,"reviewed_cv");
    if(withConsent&&!cvEnabled())return send(403,{code:"CV_SHARING_DISABLED"});
    if(withConsent&&!validConsent(body.reviewed_cv))return send(400,{code:"INVALID_REQUEST"});
    const message=body.message.trim();
    if(!message||[...message].length>1000)return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),result=await auth.getUser(match[1]),user=result.data?.user;
      if(result.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const assurance=await auth.getClaims(match[1]),claims=assurance.data?.claims;
        if(assurance.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const attach=withConsent&&Object.keys(body.reviewed_cv).length>0;
      const {data,error}=await getService().rpc(attach?"submit_company_interest_with_cv":"submit_company_interest_message",{
        p_actor:user.id,p_slug:body.slug,p_message:message,...(attach?{p_reviewed_cv:body.reviewed_cv}:{}),
      });
      if(error?.code==="42501")return send(403,{code:"INTEREST_UNAVAILABLE"});
      if(error?.code==="PT412")return send(412,{code:"REVIEW_CV_AGAIN"});
      if(error?.code==="PT409")return send(409,{code:"INTEREST_ALREADY_RECORDED"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||!id(data?.request_id)||data.slug!==body.slug)return send(503,{code:"INTEREST_UNCONFIRMED"});
      return send(200,{request_id:data.request_id,slug:data.slug});
    }catch{return send(503,{code:"INTEREST_UNCONFIRMED"});}
  };
}
