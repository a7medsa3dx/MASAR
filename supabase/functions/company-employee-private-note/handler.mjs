import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const requestId=/^[0-9a-f]{8}(?:-[0-9a-f]{4})-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\s\S])/i;
const fields=["company_id","request_id","title","body"];
const id=value=>typeof value==="string"&&uuid.test(value);
const validText=(value,max,empty=false)=>typeof value==="string"&&value.isWellFormed()&&
  !value.includes("\u0000")&&(empty||value.trim().length>0)&&[...value.trim()].length<=max;

export function buildCompanyEmployeePrivateNote({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getUserClient}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"PRIVATE_NOTE_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const authHeader=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!authHeader)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,65536);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==fields.length||
      !fields.every(field=>Object.hasOwn(body,field))||!id(body.company_id)||(typeof body.request_id!=="string"||!requestId.test(body.request_id))||
      !(body.title===null||validText(body.title,140,true))||!validText(body.body,5000))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const token=authHeader[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||
        typeof user.email_confirmed_at!=="string"||!Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),note=body.request_id.toLowerCase();
      const {data,error}=await getUserClient(token).rpc("create_company_employee_private_note",{
        p_company:company,p_request:note,p_title:body.title?.trim()??null,p_body:body.body.trim()
      });
      if(error?.code==="42501")return send(403,{code:"PRIVATE_NOTE_UNAVAILABLE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error?.code==="PT409")return send(409,{code:"PRIVATE_NOTE_REVIEW_REQUIRED"});
      if(error||data?.company_id!==company||data.note_id!==note||data.visibility!=="private")
        throw Error("Private note save unconfirmed");
      return send(200,{company_id:company,note_id:note,visibility:"private"});
    }catch{return send(503,{code:"PRIVATE_NOTE_UNCONFIRMED"});}
  };
}
