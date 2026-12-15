import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIMESTAMP=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;
const id=x=>typeof x==="string"&&UUID.test(x);
const instant=x=>typeof x==="string"&&TIMESTAMP.test(x)&&Number.isFinite(Date.parse(x));
const cursor=x=>x===null||(x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===2&&
  instant(x.created_at)&&id(x.request_id));

/** @param {{enabled?:()=>boolean,origin?:string|null,getAuth:Function,getService:Function}} config */
export function buildCompanyInterestInbox({enabled=()=>false,origin=null,getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"INBOX_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,768);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||Array.isArray(body)||typeof body!=="object"||Object.keys(body).length!==2||
      !id(body.company_id)||!cursor(body.before))return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),result=await auth.getUser(match[1]),user=result.data?.user;
      if(result.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase();
      const {data,error}=await getService().rpc("read_company_interest_inbox",{p_actor:user.id,p_company:company,
        p_before:body.before?.created_at??null,p_before_id:body.before?.request_id??null});
      if(error?.code==="42501")return send(403,{code:"INBOX_UNAVAILABLE"});
      if(error?.code==="22023"||error?.code==="22007"||error?.code==="22008")return send(400,{code:"INVALID_REQUEST"});
      if(error||!Array.isArray(data)||data.length>26)throw Error("Inbox unavailable");
      const seen=new Set();
      const projected=data.map(row=>{
        if(!id(row?.request_id)||seen.has(row.request_id)||!instant(row.created_at)||typeof row.message!=="string"||
          !row.message.trim()||[...row.message].length>1000)throw Error("Invalid inbox row");
        seen.add(row.request_id);
        return {request_id:row.request_id,message:row.message,created_at:row.created_at};
      });
      const entries=projected.slice(0,25);
      const last=entries.at(-1);
      const next=projected.length>25?{request_id:last.request_id,created_at:last.created_at}:null;
      return send(200,{company_id:company,entries,next});
    }catch{return send(503,{code:"INBOX_UNCONFIRMED"});}
  };
}
