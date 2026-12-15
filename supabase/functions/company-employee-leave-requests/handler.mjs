import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);
const TYPES=new Set(["annual_leave","weekly_day_off"]);
const STATES=new Set(["pending","approved","rejected","withdrawn"]);
const PAGE_SIZE=20,MAX_PAGE=49;
function validDate(value){
  if(typeof value!=="string"||value.startsWith("0000-")||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+"T00:00:00Z");
  return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value;
}
function project(row){
  if(!id(row?.request_id)||!validDate(row.leave_date)||!TYPES.has(row.leave_type)||!STATES.has(row.status))return null;
  return {request_id:row.request_id.toLowerCase(),leave_date:row.leave_date,leave_type:row.leave_type,status:row.status};
}
const ERRORS={
  42501:[403,"UNAVAILABLE","Company leave requests are unavailable."],
  22023:[400,"INVALID_REQUEST","Invalid leave request."],
  PT403:[403,"LEAVES_DISABLED","New leave requests are disabled for this company."],
  PT409:[409,"CONFLICT","Leave request conflicts with an existing record."],
  PT429:[429,"TOO_MANY_PENDING","Too many pending leave requests."],
};

/** @param {{enabled?: () => boolean, getUserClient?: Function, getServiceClient?: Function, allowedOrigins?: string[]}} options */
export function buildCompanyEmployeeLeaveRequestsHandler({enabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const origin=req.headers.get("origin");
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization",
      "Access-Control-Allow-Methods":"POST, OPTIONS","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
    const problem=(status,code,error)=>json({code,error},status);
    const invalid=()=>problem(400,"INVALID_REQUEST","Invalid leave request.");
    const failed=()=>problem(500,"UNCONFIRMED","Could not confirm the leave request operation.");
    const signIn=()=>problem(401,"SIGN_IN_REQUIRED","Sign in required.");
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return problem(405,"METHOD_NOT_ALLOWED","Method not allowed.");
    if((origin!==null&&!origins.has(origin))||!enabled())
      return problem(403,"UNAVAILABLE","Company leave requests are unavailable.");
    const authorization=req.headers.get("authorization")??"";
    if(!authorization.startsWith("Bearer ")||!authorization.slice(7).trim())return signIn();

    let input;
    try{
      const raw=await readLimitedRequestBody(req,8192);
      if(raw===null)return problem(413,"TOO_LARGE","Request too large.");
      input=JSON.parse(raw);
    }catch{return invalid();}
    const list=input?.action==="list",submit=input?.action==="submit";
    const fields=list?["action","company_id","page"]:["action","company_id","request_id","leave_date","leave_type","note"];
    if(!input||typeof input!=="object"||Array.isArray(input)||(!list&&!submit)||
      Object.keys(input).length!==fields.length||!fields.every(key=>Object.hasOwn(input,key))||
      !id(input.company_id)||(list&&(!Number.isInteger(input.page)||input.page<0||input.page>MAX_PAGE))||
      (submit&&(!id(input.request_id)||!validDate(input.leave_date)||!TYPES.has(input.leave_type)||
        (input.note!==null&&(typeof input.note!=="string"||[...input.note].length>500||input.note.includes("\u0000"))))))return invalid();

    const company_id=input.company_id.toLowerCase();
    try{
      const auth=await getUserClient(authorization).auth.getUser(authorization.slice(7));
      const user=auth.data?.user;
      if(auth.error||!id(user?.id)||user.is_anonymous===true)return signIn();
      const service=getServiceClient(),args={p_actor:user.id,p_company:company_id};
      const result=list?await service.rpc("list_company_employee_leave_requests",{...args,p_page:input.page}):
        await service.rpc("submit_company_employee_leave_request",{...args,p_request:input.request_id.toLowerCase(),
          p_day:input.leave_date,p_type:input.leave_type,p_note:input.note});
      if(result.error){
        const entry=Object.hasOwn(ERRORS,result.error.code)?ERRORS[result.error.code]:null;
        return entry?problem(...entry):failed();
      }
      if(!Array.isArray(result.data)||result.data.length>(list?PAGE_SIZE+1:1))return failed();

      if(submit){
        const request=project(result.data[0]);
        if(!request||request.leave_date!==input.leave_date||request.leave_type!==input.leave_type)return failed();
        return json({success:true,company_id,request});
      }
      const seen=new Set(),requests=[];
      for(const row of result.data){
        const request=project(row);
        if(!request||seen.has(request.request_id)||typeof row.created_at!=="string"||
          !Number.isFinite(Date.parse(row.created_at)))return failed();
        seen.add(request.request_id);requests.push({...request,created_at:row.created_at});
      }
      return json({success:true,company_id,page:input.page,requests:requests.slice(0,PAGE_SIZE),
        has_next:requests.length>PAGE_SIZE&&input.page<MAX_PAGE});
    }catch{return failed();}
  };
}
