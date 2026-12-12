import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;
const id=x=>typeof x==="string"&&UUID.test(x);
const text=(x,min,max)=>typeof x==="string"&&!x.includes("\u0000")&&[...x.trim()].length>=min&&[...x.trim()].length<=max;
const ACTIONS={get:[],save:["revision","name","summary"],publish:["revision"],hide:["revision"]};

/** @param {{enabled?:()=>boolean,origin?:string|null,getAuth:Function,getService:Function}} config */
export function buildCompanyPublicPageEditor({enabled=()=>false,origin=null,getAuth,getService}){
  return async req=>{
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
    if(origin&&req.headers.get("Origin")===origin)headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||req.headers.get("Origin")!==origin)return send(403,{code:"EDITOR_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization")??"");
    if(!match)return send(401,{code:"AUTH_REQUIRED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,8192);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||Array.isArray(body)||typeof body!=="object"||typeof body.action!=="string"||
      !Object.hasOwn(ACTIONS,body.action)||!id(body.company_id))return send(400,{code:"INVALID_REQUEST"});
    const {action,company_id}=body, fields=["action","company_id",...ACTIONS[action]];
    if(Object.keys(body).length!==fields.length||!fields.every(k=>Object.hasOwn(body,k))||
      (action==="save"&&(!text(body.name,1,120)||!text(body.summary,0,1600)||!(body.revision===null||id(body.revision))))||
      (["publish","hide"].includes(action)&&!id(body.revision)))return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),verified=await auth.getUser(match[1]),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||!user.email_confirmed_at)
        return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=company_id.toLowerCase();
      const {data,error}=await getService().rpc("edit_company_public_page",{p_actor:user.id,p_company:company,
        p_action:action,p_revision:body.revision??null,p_name:body.name?.trim()??null,p_summary:body.summary?.trim()??null});
      if(error?.code==="42501")return send(403,{code:"EDITOR_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"RELOAD_PUBLIC_PAGE"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company||!SLUG.test(data.slug??"")||typeof data.published!=="boolean"||
        !(id(data.revision)&&text(data.name,1,120)&&text(data.summary,0,1600)||
          action==="get"&&data.revision===null&&data.name===null&&data.summary===null&&data.published===false)||
        (action!=="get"&&data.published!==(action==="publish")))throw Error("Public page unconfirmed");
      const {slug,revision,name,summary,published}=data;
      return send(200,{company_id:company,slug,revision,name,summary,published});
    }catch{return send(503,{code:"EDITOR_UNCONFIRMED"});}
  };
}
