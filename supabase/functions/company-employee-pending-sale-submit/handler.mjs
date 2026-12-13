import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const DATE=/^[1-9]\d{3}-\d{2}-\d{2}(?![\s\S])/;
const AMOUNT=/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?(?![\s\S])/;
const PHONE=/^\+?[0-9]{7,15}(?![\s\S])/;
const WHATSAPP=/^@?[\p{L}\p{N}_.-]{1,64}(?![\s\S])/u;
const KEYS=["company_id","submission_id","application_id","category_id","sale_date","amount",
  "phone","whatsapp","customer_name","note","confirmed"];
const exact=(value,keys)=>Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)));
const uuid=value=>typeof value==="string"&&UUID.test(value);
const optionalText=(value,max)=>value===null||(typeof value==="string"&&[...value].length<=max&&!value.includes("\u0000"));
function isDate(value) {
  if(typeof value!=="string"||!DATE.test(value)||value<"1900-01-01")return false;
  const parsed=new Date(value+"T00:00:00Z");
  return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value;
}

export function buildCompanyEmployeePendingSaleSubmit({origin=/** @type {string | null} */ (null),
  enabled=()=>false,readListsReady=()=>false,getAuth,getService}) {
  return async request=>{
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
      "Vary":"Origin, Authorization","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if(!origin||enabled()!==true||readListsReady()!==true||request.headers.get("Origin")!==origin)
      return send(403,{code:"PENDING_SUBMISSION_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const bearer=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!bearer)return send(401,{code:"AUTH_REQUIRED"});
    let input;
    try{
      const raw=await readLimitedRequestBody(request,24576);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      input=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!exact(input,KEYS)||input.confirmed!==true||!uuid(input.company_id)||!uuid(input.submission_id)||
       !uuid(input.application_id)||(input.category_id!==null&&!uuid(input.category_id))||
       !isDate(input.sale_date)||typeof input.amount!=="string"||!AMOUNT.test(input.amount)||Number(input.amount)<=0||
       !optionalText(input.phone,32)||!optionalText(input.whatsapp,128)||
       !optionalText(input.customer_name,200)||!optionalText(input.note,2000)) {
      return send(400,{code:"INVALID_REQUEST"});
    }
    // Normalize only ASCII spaces, matching the private SQL writer's btrim.
    const strip=text=>text?.replace(/^ +| +$/g,"")||null;
    const phone=strip(input.phone),whatsapp=strip(input.whatsapp);
    if((!phone&&!whatsapp)||(phone&&!PHONE.test(phone))||(whatsapp&&!WHATSAPP.test(whatsapp)))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const token=bearer[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||!uuid(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
         !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(factor=>factor.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company_id=input.company_id.toLowerCase(),submission_id=input.submission_id.toLowerCase();
      const employee_id=user.id.toLowerCase();
      const {data,error}=await getService().rpc("submit_company_pending_sale_after_review",{
        p_actor:employee_id,p_company:company_id,p_submission:submission_id,
        p_application:input.application_id.toLowerCase(),p_category:input.category_id?.toLowerCase()??null,
        p_sale_date:input.sale_date,p_amount:input.amount,p_phone:phone,p_whatsapp:whatsapp,
        p_customer_name:strip(input.customer_name),p_note:strip(input.note)
      });
      if(error?.code==="42501")return send(403,{code:"PENDING_SUBMISSION_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"PENDING_SUBMISSION_REVIEW_REQUIRED"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company_id||data.employee_id!==employee_id||data.submission_id!==submission_id||
        !uuid(data.request_id)||typeof data.replayed!=="boolean")return send(503,{code:"PENDING_SUBMISSION_UNCONFIRMED"});
      return send(200,{company_id,employee_id,submission_id,request_id:data.request_id,replayed:data.replayed});
    }catch{return send(503,{code:"PENDING_SUBMISSION_UNCONFIRMED"});}
  };
}
