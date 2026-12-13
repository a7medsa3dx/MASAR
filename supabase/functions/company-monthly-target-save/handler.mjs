import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const month=/^202[67]-(0[1-9]|1[0-2])-01(?![\s\S])/;
const money=/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}(?![\s\S])/;
const id=value=>typeof value==="string"&&uuid.test(value);
const amount=value=>typeof value==="string"&&money.test(value)&&value!=="0.00";
const fields=["company_id","month","employee_id","expected_amount","proposed_amount","confirmed"];

export function buildCompanyMonthlyTargetSave({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getUserClient}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"TARGET_SAVE_DISABLED"});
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
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==fields.length||
      !fields.every(field=>Object.hasOwn(body,field))||!id(body.company_id)||
      typeof body.month!=="string"||!month.test(body.month)||
      (body.employee_id!==null&&!id(body.employee_id))||
      (body.expected_amount!==null&&!amount(body.expected_amount))||
      !amount(body.proposed_amount)||body.confirmed!==true)return send(400,{code:"INVALID_REQUEST"});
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
      const company=body.company_id.toLowerCase(),employee=body.employee_id?.toLowerCase()??null;
      const {data,error}=await getUserClient(token).rpc("save_reviewed_company_target",{
        p_company:company,p_month:body.month,p_employee:employee,p_expected:body.expected_amount,
        p_proposed:body.proposed_amount,p_confirmed:true,
      });
      if(error?.code==="42501")return send(403,{code:"TARGET_SAVE_UNAVAILABLE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error?.code==="PT409")return send(409,{code:"TARGET_REVIEW_REQUIRED"});
      if(error||data?.company_id!==company||data.month!==body.month||data.employee_id!==employee||
        data.amount!==body.proposed_amount||data.changed!==(body.expected_amount!==body.proposed_amount))
        throw Error("Target save unconfirmed");
      return send(200,{company_id:company,month:body.month,employee_id:employee,amount:data.amount,changed:data.changed});
    }catch{return send(503,{code:"TARGET_SAVE_UNCONFIRMED"});}
  };
}
