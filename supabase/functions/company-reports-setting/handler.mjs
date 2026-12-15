import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const stamp=/^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)(?![\s\S])/;
const object=value=>value&&typeof value==="object"&&!Array.isArray(value);
const id=value=>typeof value==="string"&&uuid.test(value);
const exact=(value,fields)=>object(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const boolean=value=>typeof value==="boolean";
function timestamp(value){
  const match=typeof value==="string"&&stamp.exec(value);
  return !!match&&new Date(match[1]+"T00:00:00Z").toISOString().slice(0,10)===match[1];
}
const reviewed=(enabled,at)=>enabled===null?at===null:boolean(enabled)&&timestamp(at);
const readKeys=["action","company_id"],writeKeys=[...readKeys,"expected_enabled","expected_changed_at","enabled","confirmed"];

export function buildCompanyReportsSetting({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getService}){
  return async request=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if(!origin||!enabled()||request.headers.get("Origin")!==origin)return send(403,{code:"REPORTS_SETTING_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const bearer=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!bearer)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(request,2048);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    const write=body?.action==="save";
    if(!exact(body,write?writeKeys:readKeys)||!id(body.company_id)||
      (write?body.confirmed!==true||!boolean(body.enabled)||!reviewed(body.expected_enabled,body.expected_changed_at):body.action!=="read"))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const token=bearer[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||
        typeof user.email_confirmed_at!=="string"||!Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(factor=>factor.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),params={p_actor:user.id,p_company:company};
      const {data,error}=await getService().rpc(write?"save_reviewed_company_reports_setting":"read_reviewed_company_reports_setting",
        write?{...params,p_expected_enabled:body.expected_enabled,p_expected_changed_at:body.expected_changed_at,p_enabled:body.enabled}:params);
      if(error?.code==="42501")return send(403,{code:"REPORTS_SETTING_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"REPORTS_REVIEW_REQUIRED"});
      if(["22007","22008","22023"].includes(error?.code))return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company||data?.module_key!=="reports")throw Error("Unconfirmed Reports setting");
      if(write){
        if(data.enabled!==body.enabled||!boolean(data.changed)||
          (data.changed||data.enabled? !timestamp(data.changed_at):data.changed_at!==null&&!timestamp(data.changed_at)))
          throw Error("Unconfirmed Reports save");
      }else if(!reviewed(data.enabled,data.changed_at))throw Error("Unconfirmed Reports read");
      const receipt={company_id:company,module_key:"reports",enabled:data.enabled,changed_at:data.changed_at};
      return send(200,write?{...receipt,changed:data.changed}:receipt);
    }catch{return send(503,{code:"REPORTS_SETTING_UNCONFIRMED"});}
  };
}
