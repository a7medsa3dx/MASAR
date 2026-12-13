import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const DATE = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\s\S])/;
const VERSION = /^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/;
const uuid = value => typeof value === "string" && UUID.test(value);
const date = value => typeof value === "string" && DATE.test(value) && new Date(value+"T00:00:00Z").toISOString().slice(0,10) === value;
const version = value => typeof value === "string" && date(VERSION.exec(value)?.[1]);
const exact = (value,keys) => Boolean(value && typeof value==="object" && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key)));
const readKeys=["action","company_id","request_id"];
const rejectKeys=[...readKeys,"expected_updated_at","comment","confirmed"];
const approveKeys=[...readKeys,"expected_updated_at","confirmed"];
const compareVersion = value => {
  const [instant,fraction=""] = value.replace(/(?:Z|\+00:00)$/,"").split(".");
  return instant+"."+fraction.padEnd(6,"0");
};

export function buildCompanySaleRequestReview({origin=/** @type {string | null} */ (null),enabled=()=>false,approvalEnabled=()=>false,getAuth,getService}) {
  return async request => {
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
      "Vary":"Origin, Authorization","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    const send=(status,body)=>Response.json(body,{status,headers});
    if (!origin || !enabled() || request.headers.get("Origin") !== origin) return send(403,{code:"SALE_REVIEW_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let input;
    try{
      const body=await readLimitedRequestBody(request,12288);
      if(body===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      input=JSON.parse(body);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    const rejecting=input?.action==="reject";
    const approving=input?.action==="approve";
    const mutation=rejecting||approving;
    if(!exact(input,approving?approveKeys:rejecting?rejectKeys:readKeys) || !uuid(input.company_id) || !uuid(input.request_id) ||
       (mutation ? input.confirmed !== true || !version(input.expected_updated_at) ||
         (rejecting&&(typeof input.comment!=="string" || [...input.comment].length>2000)) : input.action!=="read")) {
      return send(400,{code:"INVALID_REQUEST"});
    }
    if(approving&&!approvalEnabled()) return send(403,{code:"SALE_APPROVAL_DISABLED"});
    try{
      const token=match[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error || !uuid(user?.id) || user.is_anonymous !== false ||
         typeof user.email_confirmed_at!=="string" || !Number.isFinite(Date.parse(user.email_confirmed_at))) {
        return send(401,{code:"AUTH_REQUIRED"});
      }
      if(user.factors?.some(factor=>factor.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error || proof.data?.claims?.sub!==user.id || proof.data.claims.aal!=="aal2") {
          return send(403,{code:"MFA_REQUIRED"});
        }
      }
      const company_id=input.company_id.toLowerCase(),request_id=input.request_id.toLowerCase();
      const scope={company_id,request_id};
      const params={p_actor:user.id,p_company:company_id,p_request:request_id};
      const procedure=approving?"approve_existing_customer_sale_request_after_review":
        rejecting?"reject_company_sale_request_after_review":"read_company_sale_request_for_review";
      const intent=mutation?{...params,p_expected_updated_at:input.expected_updated_at}:params;
      const {data,error}=await getService().rpc(procedure,rejecting?{...intent,p_comment:input.comment}:intent);
      if(error?.code==="42501")return send(403,{code:"SALE_REVIEW_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"SALE_REVIEW_REQUIRED"});
      if(error || data?.company_id!==company_id || data.request_id!==request_id || !version(data.updated_at) ||
        (mutation ? data.status!==(approving?"recorded":"rejected") || compareVersion(data.updated_at)<=compareVersion(input.expected_updated_at) :
        !["pending","rejected","recorded"].includes(data.status) || !date(data.sale_date) ||
          typeof data.amount!=="string" || !/^\d{1,12}(?:\.\d{1,2}0*)?(?![\s\S])/.test(data.amount) || Number(data.amount)<=0)) {
        return send(503,{code:"SALE_REVIEW_UNCONFIRMED"});
      }
      const receipt={...scope,status:data.status,updated_at:data.updated_at};
      return send(200,mutation?receipt:{...receipt,sale_date:data.sale_date,amount:data.amount});
    }catch{return send(503,{code:"SALE_REVIEW_UNCONFIRMED"});}
  };
}
