import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);
const TYPES=new Set(["annual_leave","weekly_day_off"]);
const PAGE_SIZE=20,MAX_PAGE=49;
function validDate(value){
  if(typeof value!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+"T00:00:00Z");
  return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value;
}
function queueRow(row){
  if(!id(row?.request_id)||!id(row.employee_id)||!validDate(row.leave_date)||!TYPES.has(row.leave_type)||
    typeof row.created_at!=="string"||!Number.isFinite(Date.parse(row.created_at)))return null;
  return {request_id:row.request_id.toLowerCase(),employee_id:row.employee_id.toLowerCase(),
    leave_date:row.leave_date,leave_type:row.leave_type,created_at:row.created_at};
}

/** @param {{enabled?: () => boolean, approvalEnabled?: () => boolean, getUserClient?: Function, getServiceClient?: Function, allowedOrigins?: string[]}} options */
export function buildCompanyLeaveReviewHandler({enabled=()=>false,approvalEnabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const origin=req.headers.get("origin");
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    const send=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
    const problem=(status,code,error)=>send({code,error},status);
    const denied=()=>problem(403,"UNAVAILABLE","Company leave review is unavailable.");
    const invalid=()=>problem(400,"INVALID_REVIEW","Invalid leave review request.");
    const fail=()=>problem(500,"UNCONFIRMED","Could not confirm the leave review operation.");
    const signIn=()=>problem(401,"SIGN_IN_REQUIRED","Sign in required.");
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return problem(405,"METHOD_NOT_ALLOWED","Method not allowed.");
    if((origin!==null&&!origins.has(origin))||!enabled())return denied();
    const authorization=req.headers.get("authorization")??"";
    if(!authorization.startsWith("Bearer ")||!authorization.slice(7).trim())return signIn();

    let input;
    try{
      const raw=await readLimitedRequestBody(req,4096);
      if(raw===null)return problem(413,"TOO_LARGE","Request too large.");
      input=JSON.parse(raw);
    }catch{return invalid();}
    const list=input?.action==="list",approve=input?.action==="approve",reject=input?.action==="reject";
    const fields=list?["action","company_id","page"]:["action","company_id","request_id","employee_id","leave_date","leave_type"];
    if(!input||typeof input!=="object"||Array.isArray(input)||(!list&&!approve&&!reject)||
      Object.keys(input).length!==fields.length||!fields.every(key=>Object.hasOwn(input,key))||
      !id(input.company_id)||(list&&(!Number.isInteger(input.page)||input.page<0||input.page>MAX_PAGE))||
      (!list&&(!id(input.request_id)||!id(input.employee_id)||!validDate(input.leave_date)||!TYPES.has(input.leave_type))))return invalid();
    if(approve&&!approvalEnabled())return denied();

    const company_id=input.company_id.toLowerCase();
    try{
      const auth=await getUserClient(authorization).auth.getUser(authorization.slice(7));
      const user=auth.data?.user;
      if(auth.error||!id(user?.id)||user.is_anonymous===true)return signIn();
      const service=getServiceClient(),args={p_actor:user.id,p_company:company_id};
      // The SQL verifies current owner/admin membership in the exact company
      // and the expected request tuple. No caller role or status is accepted.
      const result=list?await service.rpc("list_pending_company_leave_request_review",{...args,p_page:input.page}):
        await service.rpc(approve?"approve_company_employee_leave_request":"reject_company_employee_leave_request",
          {...args,p_receipt:input.request_id.toLowerCase(),p_expected_employee:input.employee_id.toLowerCase(),
            p_expected_date:input.leave_date,p_expected_type:input.leave_type});
      if(result.error?.code==="42501")return denied();
      if(result.error?.code==="22023")return invalid();
      if(result.error?.code==="PT409")return problem(409,"CONFLICT","The request changed or cannot be processed under the current leave policy.");
      if(result.error||!Array.isArray(result.data)||result.data.length>(list?PAGE_SIZE+1:1))return fail();

      if(!list){
        const row=result.data[0],expectedStatus=approve?"approved":"rejected";
        if(!id(row?.request_id)||row.request_id.toLowerCase()!==input.request_id.toLowerCase()||row.status!==expectedStatus)return fail();
        return send({success:true,company_id,request_id:row.request_id.toLowerCase(),status:expectedStatus});
      }
      const requests=[],seen=new Set();
      for(const row of result.data){
        const projected=queueRow(row);
        if(!projected||seen.has(projected.request_id))return fail();
        seen.add(projected.request_id);requests.push(projected);
      }
      return send({success:true,company_id,page:input.page,requests:requests.slice(0,PAGE_SIZE),
        has_next:requests.length>PAGE_SIZE&&input.page<MAX_PAGE});
    }catch{return fail();}
  };
}
