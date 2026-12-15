import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=x=>typeof x==="string"&&UUID.test(x);
const item=(x,expected)=>x?.id===expected&&typeof x.label==="string"&&x.label.trim()===x.label&&x.label.length>0&&[...x.label].length<=120
  ?{id:x.id,label:x.label}:null;
export function buildCompanyPendingSaleTerms({enabled=()=>false,origin=/** @type {string | null} */ (null),getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"PREVIEW_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,1024);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==3||
      !id(body.company_id)||!id(body.application_id)||!(body.sale_type_id===null||id(body.sale_type_id)))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),verified=await auth.getUser(match[1]),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),app=body.application_id.toLowerCase(),type=body.sale_type_id?.toLowerCase()??null;
      const {data,error}=await getService().rpc("preview_company_pending_sale_terms",{
        p_actor:user.id,p_company:company,p_application:app,p_sale_type:type,
      });
      if(error?.code==="42501")return send(403,{code:"SELECTION_UNAVAILABLE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      const application=item(data?.application,app),sale_type=type?item(data?.sale_type,type):null;
      if(error||data?.company_id!==company||!application||(type&&!sale_type)||(!type&&data.sale_type!==null))
        throw Error("Unconfirmed selection");
      return send(200,{company_id:company,application,sale_type});
    }catch{return send(503,{code:"SELECTION_UNCONFIRMED"});}
  };
}
