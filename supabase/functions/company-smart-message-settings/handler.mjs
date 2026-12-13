import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const stamp=/^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)(?![\s\S])/;
const id=value=>typeof value==="string"&&uuid.test(value);
const events=["check_in","break_start","break_end","check_out","target_50","target_70","target_100"];
const exact=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const settingsKeys=["title","body","enabled","visual_style","animation","message_size","accent_color","sound_enabled","sound_type"];
const readKeys=["action","company_id","employee_id","event_key"],saveKeys=[...readKeys,"expected_updated_at","settings","confirmed"];
const isTimestamp=value=>{
  const m=typeof value==="string"&&stamp.exec(value);
  return !!m&&new Date(m[1]+"T00:00:00Z").toISOString().slice(0,10)===m[1];
};
const bounded=(text,max)=>typeof text==="string"&&text.trim().length>0&&[...text].length<=max;
const choices={
  visual_style:["success","bright","motivation","celebration","glass"],
  animation:["fade","slide","zoom","pulse","confetti","bounce","fireworks","stars","hearts","balloons","sparkles","ribbons","bubbles"],
  message_size:["large","xlarge","celebrate"],
  sound_type:["soft","motivation","celebration"],
};
const settings=value=>exact(value,settingsKeys)&&bounded(value.title,120)&&bounded(value.body,1200)
  &&typeof value.enabled==="boolean"&&typeof value.sound_enabled==="boolean"&&
  typeof value.accent_color==="string"&&/^#[0-9a-f]{6}(?![\s\S])/i.test(value.accent_color)&&
  Object.entries(choices).every(([key,values])=>values.includes(value[key]));

export function buildCompanySmartMessageSettings({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getService}){
  return async request=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if(!origin||!enabled()||request.headers.get("Origin")!==origin)return send(403,{code:"SMART_MESSAGE_SETTINGS_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const bearer=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!bearer)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(request,8192);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    const saving=body?.action==="save";
    if(!exact(body,saving?saveKeys:readKeys)||!id(body.company_id)||!id(body.employee_id)||!events.includes(body.event_key)
      ||(saving?(body.confirmed!==true||!settings(body.settings)||(body.expected_updated_at!==null&&!isTimestamp(body.expected_updated_at))):body.action!=="read"))
      return send(400,{code:"INVALID_REQUEST"});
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
      const company_id=body.company_id.toLowerCase(),employee_id=body.employee_id.toLowerCase(),event_key=body.event_key;
      const scope={company_id,employee_id,event_key};
      const params={p_actor:user.id,p_company:company_id,p_employee:employee_id,p_event:event_key};
      const {data,error}=await getService().rpc(saving?"save_reviewed_company_smart_message":"read_reviewed_company_smart_message",
        saving?{...params,p_expected_updated_at:body.expected_updated_at,p_settings:body.settings}:params);
      if(error?.code==="42501")return send(403,{code:"SMART_MESSAGE_SETTINGS_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"SMART_MESSAGE_REVIEW_REQUIRED"});
      if(["22007","22008","22023"].includes(error?.code))return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company_id||data.employee_id!==employee_id||data.event_key!==event_key)
        throw Error("Unconfirmed smart-message scope");
      if(!saving&&data.id===null&&data.updated_at===null&&data.settings===null)
        return send(200,{...scope,id:null,updated_at:null,settings:null});
      if(!id(data.id)||!isTimestamp(data.updated_at))throw Error("Unconfirmed smart-message revision");
      const receipt={...scope,id:data.id,updated_at:data.updated_at};
      if(saving){
        if(typeof data.changed!=="boolean")throw Error("Unconfirmed smart-message save");
        return send(200,{...receipt,changed:data.changed});
      }
      if(!settings(data.settings))throw Error("Unconfirmed smart-message read");
      return send(200,{...receipt,settings:Object.fromEntries(settingsKeys.map(k=>[k,data.settings[k]]))});
    }catch{return send(503,{code:"SMART_MESSAGE_SETTINGS_UNCONFIRMED"});}
  };
}
