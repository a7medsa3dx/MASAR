import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
import {isCompanyAssignmentResult} from "../../../platform/company-employee-assignment-response-contract.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId=value=>typeof value==="string"&&uuid.test(value);
const fields=["company_id","assignment_id","result","employee_note"];

/** @param {{enabled?:()=>boolean,getUserClient?:Function,getServiceClient?:Function,allowedOrigins?:string[]}} config */
export function buildCompanyEmployeeAssignmentResponseHandler({enabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async request=>{
    const origin=request.headers.get("Origin");
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    const json=(body,status)=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json"}});
    const fail=(status,code)=>json({code},status);
    if(request.method!=="POST")return fail(405,"METHOD_NOT_ALLOWED");
    if(!enabled()||(origin!==null&&!origins.has(origin)))return fail(403,"ASSIGNMENT_RESPONSE_UNAVAILABLE");
    const auth=request.headers.get("Authorization")??"",match=/^Bearer ([^\s,]+)$/.exec(auth);
    if(!match)return fail(401,"SIGN_IN_REQUIRED");
    if((request.headers.get("Content-Type")??"").split(";")[0].trim().toLowerCase()!=="application/json")
      return fail(415,"JSON_REQUIRED");
    let body;
    try{
      const text=await readLimitedRequestBody(request,16384);
      if(text===null)return fail(413,"ASSIGNMENT_RESPONSE_TOO_LARGE");
      body=JSON.parse(text);
    }catch{return fail(400,"INVALID_ASSIGNMENT_RESPONSE");}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==fields.length||
      !fields.every(key=>Object.hasOwn(body,key))||!isId(body.company_id)||!isId(body.assignment_id)||
      !isCompanyAssignmentResult(body.result)||
      (body.employee_note!==null&&(typeof body.employee_note!=="string"||[...body.employee_note].length>2000||body.employee_note.includes("\u0000"))))
      return fail(400,"INVALID_ASSIGNMENT_RESPONSE");
    const company_id=body.company_id.toLowerCase(),assignment_id=body.assignment_id.toLowerCase();
    try{
      const checked=await getUserClient(auth).auth.getUser(match[1]), user=checked.data?.user;
      if(checked.error||!isId(user?.id)||user.is_anonymous===true)return fail(401,"SIGN_IN_REQUIRED");
      const result=await getServiceClient().rpc("submit_company_employee_assignment_response",{
        p_actor:user.id.toLowerCase(),p_company_id:company_id,p_assignment_id:assignment_id,
        p_result:body.result,p_employee_note:body.employee_note,
      });
      if(result.error?.code==="42501")return fail(403,"ASSIGNMENT_RESPONSE_UNAVAILABLE");
      if(result.error?.code==="PT409")return fail(409,"ASSIGNMENT_RELOAD_REQUIRED");
      if(result.error?.code==="22023")return fail(400,"INVALID_ASSIGNMENT_RESPONSE");
      const row=result.data?.[0];
      if(result.error||!Array.isArray(result.data)||result.data.length!==1||row?.company_id!==company_id||
        row.assignment_id!==assignment_id||row.result!==body.result)
        return fail(500,"ASSIGNMENT_RESPONSE_UNCONFIRMED");
      return json({success:true,company_id,assignment_id,result:row.result},200);
    }catch{return fail(500,"ASSIGNMENT_RESPONSE_UNCONFIRMED");}
  };
}
