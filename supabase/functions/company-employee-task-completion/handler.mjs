import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=x=>typeof x==="string"&&UUID.test(x);
const iso=x=>typeof x==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x));
export function buildCompanyEmployeeTaskCompletion({enabled=()=>false,origin=/** @type {string | null} */ (null),getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"COMPLETION_DISABLED"});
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
      !id(body.company_id)||!id(body.task_id)||!iso(body.expected_updated_at))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),verified=await auth.getUser(match[1]),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),task=body.task_id.toLowerCase();
      const {data,error}=await getService().rpc("complete_company_employee_task",{
        p_actor:user.id,p_company:company,p_task:task,p_expected_updated_at:body.expected_updated_at,
      });
      if(error?.code==="42501")return send(403,{code:"TASK_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"REFRESH_TASK"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company||data.task_id!==task||data.completed!==true||!iso(data.updated_at))
        throw Error("Task completion unconfirmed");
      return send(200,{company_id:company,task_id:task,completed:true,updated_at:data.updated_at});
    }catch{return send(503,{code:"COMPLETION_UNCONFIRMED"});}
  };
}
