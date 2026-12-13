import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const id=value=>typeof value==="string"&&uuid.test(value);

function summary(data,company){
  const day=data?.work_date;
  if(data?.company_id!==company||typeof day!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}(?![\s\S])/.test(day))return null;
  const real=new Date(day+"T00:00:00Z");
  if(!Number.isFinite(real.getTime())||real.toISOString().slice(0,10)!==day)return null;
  const count=(n,capped)=>Number.isInteger(n)&&n>=0&&n<=500&&
    typeof capped==="boolean"&&(!capped||n===500);
  if(!count(data.earlier_open,data.earlier_capped)||!count(data.unresolved_open,data.unresolved_capped))return null;
  return {company_id:company,work_date:day,earlier_open:data.earlier_open,unresolved_open:data.unresolved_open,
    earlier_capped:data.earlier_capped,unresolved_capped:data.unresolved_capped};
}

export function buildCompanyManagerOpenShiftReview({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getService}){
  return async request=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if(!origin||!enabled()||request.headers.get("Origin")!==origin)return send(403,{code:"OPEN_SHIFT_REVIEW_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const bearer=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!bearer)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(request,512);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==1||
      !Object.hasOwn(body,"company_id")||!id(body.company_id))return send(400,{code:"INVALID_REQUEST"});
    try{
      const token=bearer[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||
         typeof user.email_confirmed_at!=="string"||!Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase();
      const {data,error}=await getService().rpc("read_company_manager_open_shift_review",{p_actor:user.id,p_company:company});
      if(error?.code==="42501")return send(403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"OPEN_SHIFT_TIMEZONE_UNCONFIRMED"});
      const result=error?null:summary(data,company);
      if(!result)throw Error("Open shift review unconfirmed");
      return send(200,result);
    }catch{return send(503,{code:"OPEN_SHIFT_REVIEW_UNCONFIRMED"});}
  };
}
