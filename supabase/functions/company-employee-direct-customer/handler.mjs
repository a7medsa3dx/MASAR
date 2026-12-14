import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
import {checkLinkedReportCustomers,companyReportAppKey} from "../../../platform/company-linked-report-customer-payload.mjs";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId=value=>typeof value==="string"&&uuid.test(value);
const exact=(value,keys)=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function isDay(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith("0000-"))return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
/** @param {{enabled?:()=>boolean,getUserClient?:Function,getServiceClient?:Function,allowedOrigins?:string[]}} config */
export function buildCompanyEmployeeDirectCustomerHandler({enabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const origin=req.headers.get("Origin");
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization",
      "X-Content-Type-Options":"nosniff","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
    const fail=(status,code)=>json({code},status);
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return fail(405,"METHOD_NOT_ALLOWED");
    if(!enabled()||(origin!==null&&!origins.has(origin)))return fail(403,"DIRECT_CUSTOMER_UNAVAILABLE");
    const authorization=req.headers.get("Authorization")??"";
    const match=/^Bearer ([^\s,]+)$/.exec(authorization);
    if(!match)return fail(401,"SIGN_IN_REQUIRED");
    if((req.headers.get("Content-Type")??"").split(";")[0].trim().toLowerCase()!=="application/json")
      return fail(415,"JSON_REQUIRED");
    let data;
    try{
      const body=await readLimitedRequestBody(req,16384);
      if(body===null)return fail(413,"CUSTOMER_TOO_LARGE");
      data=JSON.parse(body);
    }catch{return fail(400,"INVALID_CUSTOMER");}
    const catalog=data?.action==="catalog";
    const register=data?.action==="register";
    let customer;
    if(catalog){
      if(!exact(data,["action","company_id"]))return fail(400,"INVALID_CUSTOMER");
    }else{
      if(!register||!exact(data,["action","company_id","request_id","registration_date","customer"])||
        !isId(data.request_id)||!isDay(data.registration_date))return fail(400,"INVALID_CUSTOMER");
      customer=checkLinkedReportCustomers([data.customer],1)?.[0];
      if(!customer)return fail(400,"INVALID_CUSTOMER");
    }
    if(!isId(data.company_id))return fail(400,"INVALID_CUSTOMER");
    const p_company=data.company_id.toLowerCase();
    try{
      const checked=await getUserClient(authorization).auth.getUser(match[1]);
      const actor=checked.data?.user;
      if(checked.error||!isId(actor?.id)||actor.is_anonymous===true)return fail(401,"SIGN_IN_REQUIRED");
      const service=getServiceClient();
      const context={p_actor:actor.id.toLowerCase(),p_company};
      if(catalog){
        const response=await service.rpc("list_company_employee_direct_customer_applications",context);
        if(response.error?.code==="42501")return fail(403,"DIRECT_CUSTOMER_UNAVAILABLE");
        if(response.error||!Array.isArray(response.data)||response.data.length>100)return fail(500,"DIRECT_CUSTOMER_UNCONFIRMED");
        const seen=new Set(), applications=[];
        for(const row of response.data){
          const key=row?.application_type_id,label=typeof row?.label==="string"?row.label.trim():"";
          if(row?.company_id!==p_company||!companyReportAppKey(key)||!label||[...label].length>120||seen.has(key.toLowerCase()))
            return fail(500,"DIRECT_CUSTOMER_UNCONFIRMED");
          seen.add(key.toLowerCase());applications.push({id:key.toLowerCase(),label});
        }
        return json({success:true,company_id:p_company,applications});
      }
      const p_request=data.request_id.toLowerCase(),p_day=data.registration_date;
      // Canonical application order makes a retry independent of UI list ordering.
      customer.apps.sort((a,b)=>a.application_type_id<b.application_type_id?-1:a.application_type_id>b.application_type_id?1:0);
      const response=await service.rpc("register_company_employee_direct_customer",{...context,p_request,p_day,p_customer:customer});
      if(response.error?.code==="42501")return fail(403,"DIRECT_CUSTOMER_UNAVAILABLE");
      if(response.error?.code==="22023"||response.error?.code==="PT409")return fail(409,"DIRECT_CUSTOMER_RELOAD_REQUIRED");
      const row=response.data?.[0];
      if(response.error||!Array.isArray(response.data)||response.data.length!==1||!companyReportAppKey(row?.customer_id)||
        row.company_id!==p_company||row.registration_date!==p_day||row.request_id!==p_request||typeof row.replayed!=="boolean")
        return fail(500,"DIRECT_CUSTOMER_UNCONFIRMED");
      return json({success:true,customer_id:row.customer_id,company_id:p_company,registration_date:p_day,
        request_id:p_request,replayed:row.replayed},row.replayed?200:201);
    }catch{return fail(500,"DIRECT_CUSTOMER_UNCONFIRMED");}
  };
}
