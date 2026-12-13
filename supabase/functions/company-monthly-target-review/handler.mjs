import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const month=/^202[67]-(0[1-9]|1[0-2])-01(?![\s\S])/;
const cents=/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}(?![\s\S])/;
const states=new Set(["ready","unset","closed","unavailable"]);

export function buildCompanyMonthlyTargetReview({origin=null,enabled=()=>false,getAuth,getUserClient}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"TARGET_REVIEW_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const authHeader=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!authHeader)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,2048);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body)||
      Object.keys(body).some(field=>!["company_id","month","employee_id"].includes(field))||
      typeof body.company_id!=="string"||!uuid.test(body.company_id)||
      typeof body.month!=="string"||!month.test(body.month)||
      (Object.hasOwn(body,"employee_id")&&body.employee_id!==null&&
        (typeof body.employee_id!=="string"||!uuid.test(body.employee_id))))
      return send(400,{code:"INVALID_REQUEST"});

    try{
      const token=authHeader[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||typeof user?.id!=="string"||!uuid.test(user.id)||user.is_anonymous!==false||
        typeof user.email_confirmed_at!=="string"||!Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),employee=body.employee_id?.toLowerCase()??null;
      // This client's exact bearer remains subject to the RPC's own auth.uid()
      // and tenant checks. There is no service client or writer route.
      const {data,error}=await getUserClient(token).rpc("read_reviewed_company_monthly_target",{
        p_company:company,p_month:body.month,p_employee:employee,
      });
      if(error?.code==="42501")return send(403,{code:"TARGET_REVIEW_UNAVAILABLE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company||data.month!==body.month||data.employee_id!==employee||!states.has(data.state)||
        (data.state==="ready"
          ? typeof data.amount!=="string"||!cents.test(data.amount)||data.amount==="0.00"
          : data.amount!==null))throw Error("Target review unconfirmed");
      return send(200,{company_id:company,month:body.month,employee_id:employee,state:data.state,amount:data.amount});
    }catch{return send(503,{code:"TARGET_REVIEW_UNCONFIRMED"});}
  };
}
