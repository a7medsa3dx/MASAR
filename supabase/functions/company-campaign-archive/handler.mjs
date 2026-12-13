import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const timestamp=/^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)(?![\s\S])/;
const fields=["company_id","campaign_id","action","expected_archived_at","confirmed"];
const id=value=>typeof value==="string"&&uuid.test(value);

function archiveTimestamp(value){
  if(typeof value!=="string")return false;
  const match=timestamp.exec(value);
  if(!match)return false;
  // Confirm the calendar day, but pass the exact timestamp text unchanged.
  // JavaScript Date is millisecond precision; PostgreSQL comparison is not.
  const day=new Date(match[1]+"T00:00:00Z");
  return day.toISOString().slice(0,10)===match[1];
}

export function buildCompanyCampaignArchive({origin=/** @type {string | null} */ (null),enabled=()=>false,getAuth,getUserClient}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"CAMPAIGN_ARCHIVE_DISABLED"});
    headers["Access-Control-Allow-Origin"]=origin;
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const authHeader=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!authHeader)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,2048);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==fields.length||
      !fields.every(field=>Object.hasOwn(body,field))||!id(body.company_id)||!id(body.campaign_id)||
      !["archive","restore"].includes(body.action)||body.confirmed!==true||
      (body.action==="archive"?body.expected_archived_at!==null:!archiveTimestamp(body.expected_archived_at)))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const token=authHeader[1],auth=getAuth(),verified=await auth.getUser(token),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||
        typeof user.email_confirmed_at!=="string"||!Number.isFinite(Date.parse(user.email_confirmed_at)))
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(token);
        if(proof.error||proof.data?.claims?.sub!==user.id||proof.data.claims.aal!=="aal2")
          return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),campaign=body.campaign_id.toLowerCase(),archive=body.action==="archive";
      const {data,error}=await getUserClient(token).rpc("set_reviewed_company_campaign_archive",{
        p_company:company,p_campaign:campaign,p_expected_archived_at:body.expected_archived_at,
        p_archive:archive,p_confirmed:true
      });
      if(error?.code==="42501")return send(403,{code:"CAMPAIGN_ARCHIVE_UNAVAILABLE"});
      if(error?.code==="22023"||error?.code==="22007"||error?.code==="22008")return send(400,{code:"INVALID_REQUEST"});
      if(error?.code==="PT409")return send(409,{code:"CAMPAIGN_REVIEW_REQUIRED"});
      if(error||data?.company_id!==company||data.campaign_id!==campaign||data.status!=="closed"||
        (archive?!archiveTimestamp(data.archived_at):data.archived_at!==null))throw Error("Campaign archive unconfirmed");
      return send(200,{company_id:company,campaign_id:campaign,status:"closed",archived_at:data.archived_at});
    }catch{return send(503,{code:"CAMPAIGN_ARCHIVE_UNCONFIRMED"});}
  };
}
