import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const id=value=>typeof value==="string"&&uuid.test(value);

function calendar(data,company){
  const day=data?.report_date,zone=data?.time_zone;
  if(data?.company_id!==company||typeof day!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}(?![\s\S])/.test(day)||
    typeof zone!=="string"||zone.length>128||!/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)(?![\s\S])/.test(zone))return null;
  const real=new Date(day+"T00:00:00Z");
  if(!Number.isFinite(real.getTime())||real.toISOString().slice(0,10)!==day)return null;
  // Fail closed if the Edge runtime cannot recognize the database timezone.
  new Intl.DateTimeFormat("en",{timeZone:zone});
  return {company_id:company,report_date:day,time_zone:zone};
}

export function buildCompanyEmployeeReportCalendar({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getService}){
  return async request=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if(!origin||!enabled()||request.headers.get("Origin")!==origin)return send(403,{code:"REPORT_CALENDAR_DISABLED"});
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
      const {data,error}=await getService().rpc("read_company_employee_report_calendar",{p_actor:user.id,p_company:company});
      if(error?.code==="42501")return send(403,{code:"REPORT_CALENDAR_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"REPORT_TIMEZONE_UNCONFIRMED"});
      const result=error?null:calendar(data,company);
      if(!result)throw Error("Report calendar unconfirmed");
      return send(200,result);
    }catch{return send(503,{code:"REPORT_CALENDAR_UNCONFIRMED"});}
  };
}
