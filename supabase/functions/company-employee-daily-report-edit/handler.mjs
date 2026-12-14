import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
import {checkCompanyEmployeeReportCounts} from "../../../platform/company-employee-report-payload.mjs";

const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&ID.test(value);
function date(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith("0000-"))return false;
 const parsed=new Date(value+"T00:00:00Z");
 return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value;
}
function revision(value){
 if(typeof value==="number"&&Number.isSafeInteger(value)&&value>=0)value=String(value);
 if(typeof value!=="string"||!/^(?:0|[1-9]\d{0,18})$/.test(value)||BigInt(value)>9223372036854775807n)return null;
 return value;
}
const validNotes=value=>value===null||(typeof value==="string"&&[...value].length<=4000&&!value.includes("\u0000"));
const amount=value=>Number.isInteger(value)&&value>=0&&value<=2147483647;

/** @param {{enabled?: () => boolean,getUserClient?: Function,getServiceClient?: Function,allowedOrigins?: string[]}} options */
export function buildCompanyDailyReportEditHandler({enabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
 const origins=new Set(allowedOrigins);
 return async req=>{
   const origin=req.headers.get("Origin");
   const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization",
     "Access-Control-Allow-Methods":"POST, OPTIONS","X-Content-Type-Options":"nosniff",
     "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
   if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
   const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json"}});
   const err=(status,code)=>json({code},status);
   if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
   if(req.method!=="POST")return err(405,"METHOD_NOT_ALLOWED");
   if(!enabled()||(origin!==null&&!origins.has(origin)))return err(403,"REPORT_EDIT_UNAVAILABLE");
   const bearer=req.headers.get("Authorization")??"";
   if(!bearer.startsWith("Bearer ")||!bearer.slice(7).trim())return err(401,"SIGN_IN_REQUIRED");
   let input;
   try{
     const raw=await readLimitedRequestBody(req,24576);
     if(raw===null)return err(413,"REPORT_TOO_LARGE");
     input=JSON.parse(raw);
   }catch{return err(400,"INVALID_REPORT");}
   const read=input?.action==="read",write=input?.action==="update";
   const keys=["action","company_id","report_date",...(write?["report_id","campaign_id","revision","total_messages",
     "interested","no_reply","not_interested","notes"]:[])];
   if(!input||typeof input!=="object"||Array.isArray(input)||(!read&&!write)||Object.keys(input).length!==keys.length||
     !keys.every(key=>Object.hasOwn(input,key))||!id(input.company_id)||!date(input.report_date))return err(400,"INVALID_REPORT");
   const expected=write?revision(input.revision):null;
   if(write&&(!expected||typeof input.revision!=="string"||!id(input.report_id)||!id(input.campaign_id)||
     ![input.total_messages,input.interested,input.no_reply,input.not_interested].every(amount)||
     input.total_messages<=0||input.interested+input.no_reply+input.not_interested>input.total_messages||
     !validNotes(input.notes)))return err(400,"INVALID_REPORT");
   try{
     const checked=await getUserClient(bearer).auth.getUser(bearer.slice(7));
     const actor=checked.data?.user;
     if(checked.error||!id(actor?.id)||actor.is_anonymous===true)return err(401,"SIGN_IN_REQUIRED");
     const company=input.company_id.toLowerCase(),reportDate=input.report_date,common={p_actor:actor.id,p_company:company,p_day:reportDate};
     const rpc=getServiceClient();
     const result=read?await rpc.rpc("get_employee_daily_report_same_day_edit",common):
       await rpc.rpc("update_employee_daily_report_same_day",{
         ...common,p_report:input.report_id.toLowerCase(),p_campaign:input.campaign_id.toLowerCase(),p_revision:expected,
         p_total:input.total_messages,p_interested:input.interested,p_no_reply:input.no_reply,
         p_not_interested:input.not_interested,p_notes:input.notes,
       });
     if(result.error?.code==="42501")return err(403,"REPORT_EDIT_UNAVAILABLE");
     if(result.error?.code==="PT409"||result.error?.code==="22023")return err(409,"REPORT_RELOAD_REQUIRED");
     if(result.error||!Array.isArray(result.data)||result.data.length>1)return err(500,"REPORT_EDIT_UNCONFIRMED");
     if(read&&result.data.length===0)return json({success:true,company_id:company,report_date:reportDate,report:null});
     const row=result.data[0],version=revision(row?.revision);
     if(!id(row?.report_id)||!id(row.campaign_id)||row.company_id!==company||row.report_date!==reportDate||version===null)
       return err(500,"REPORT_EDIT_UNCONFIRMED");
     const receipt={report_id:row.report_id,campaign_id:row.campaign_id,revision:version};
     if(read){
       if(!validNotes(row.notes))return err(500,"REPORT_EDIT_UNCONFIRMED");
       let counts;
       try{counts=checkCompanyEmployeeReportCounts(row);}catch{return err(500,"REPORT_EDIT_UNCONFIRMED");}
       return json({success:true,company_id:company,report_date:reportDate,report:{...receipt,...counts,notes:row.notes}});
     }
     if(row.report_id!==input.report_id.toLowerCase()||row.campaign_id!==input.campaign_id.toLowerCase()||
       (BigInt(version)!==BigInt(expected)&&BigInt(version)!==BigInt(expected)+1n))return err(500,"REPORT_EDIT_UNCONFIRMED");
     return json({success:true,company_id:company,report_date:reportDate,report:receipt});
   }catch{return err(500,"REPORT_EDIT_UNCONFIRMED");}
 };
}
