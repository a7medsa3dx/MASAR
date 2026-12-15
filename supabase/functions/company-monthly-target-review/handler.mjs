import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const month=/^202[67]-(0[1-9]|1[0-2])-01(?![\s\S])/;
const cents=/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}(?![\s\S])/;
const states=new Set(["ready","unset","closed","unavailable"]);

const id=value=>typeof value==="string"&&uuid.test(value);
const label=value=>typeof value==="string"&&[...value].length<=120&&!/[\u0000-\u001f\u007f]/.test(value);
function projectMembers(data,company,date,after){
  if(data?.company_id!==company||data.month!==date||data.after!==after||
    !["ready","closed","unavailable"].includes(data.state)||!Array.isArray(data.members)||data.members.length>25)return null;
  if(data.state!=="ready"&&(data.members.length!==0||data.next_after!==null))return null;
  let prior=after;
  const members=[];
  for(const row of data.members){
    if(!id(row?.id)||row.id!==row.id.toLowerCase()||(prior&&row.id<=prior)||!label(row.label))return null;
    prior=row.id;members.push({id:row.id,label:row.label});
  }
  if(data.next_after!==null&&(members.length!==25||data.next_after!==prior))return null;
  return {company_id:company,month:date,after,state:data.state,members,next_after:data.next_after};
}

export function buildCompanyMonthlyTargetReview({origin=/** @type {string | null} */ (null),enabled=()=>false,membersEnabled=()=>false,getAuth,getUserClient}){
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
    const list=body?.action==="list_members";
    const keys=list?["action","company_id","month","after"]:["company_id","month","employee_id"];
    if(!body||typeof body!=="object"||Array.isArray(body)||
      Object.keys(body).some(field=>!keys.includes(field))||!id(body.company_id)||
      typeof body.month!=="string"||!month.test(body.month)||
      (list&&(!Object.hasOwn(body,"after")||(body.after!==null&&!id(body.after))))||
      (!list&&Object.hasOwn(body,"employee_id")&&body.employee_id!==null&&!id(body.employee_id)))
      return send(400,{code:"INVALID_REQUEST"});
    if(list&&!membersEnabled())return send(403,{code:"TARGET_REVIEW_DISABLED"});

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
      const after=list?(body.after?.toLowerCase()??null):null;
      const client=getUserClient(token);
      const {data,error}=list
        ? await client.rpc("list_reviewed_company_target_members",{p_company:company,p_month:body.month,p_after:after})
        : await client.rpc("read_reviewed_company_monthly_target",{p_company:company,p_month:body.month,p_employee:employee});
      if(error?.code==="42501")return send(403,{code:"TARGET_REVIEW_UNAVAILABLE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(list){
        const projected=error?null:projectMembers(data,company,body.month,after);
        if(!projected)throw Error("Target member page unconfirmed");
        return send(200,projected);
      }
      if(error||data?.company_id!==company||data.month!==body.month||data.employee_id!==employee||!states.has(data.state)||
        (data.state==="ready"
          ? typeof data.amount!=="string"||!cents.test(data.amount)||data.amount==="0.00"
          : data.amount!==null))throw Error("Target review unconfirmed");
      return send(200,{company_id:company,month:body.month,employee_id:employee,state:data.state,amount:data.amount});
    }catch{return send(503,{code:"TARGET_REVIEW_UNCONFIRMED"});}
  };
}
