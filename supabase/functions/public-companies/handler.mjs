import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const slug=/^[a-z0-9][a-z0-9-]{1,62}$/;
const fields=new Set(["title","bio","experience","education","skills","achievements"]);
const companyActions=new Set(["editor","edit","inbox","delegate"]);
const text=(value,min,max)=>typeof value==="string"&&value.trim().length>=min&&value.trim().length<=max;
const isId=value=>typeof value==="string"&&uuid.test(value);
const isSlug=value=>typeof value==="string"&&slug.test(value);

function valid(action,data){
  switch(action){
    case "directory":return data.after===undefined||isSlug(data.after);
    case "page":return isSlug(data.slug);
    case "own_cv_fields":
    case "workspaces":
    case "editor":return true;
    case "inbox":return data.before===undefined&&data.before_id===undefined||
      typeof data.before==="string"&&Number.isFinite(Date.parse(data.before))&&isId(data.before_id);
    case "delegate":return isId(data.user_id)&&typeof data.enabled==="boolean";
    case "interest":return isSlug(data.slug)&&text(data.message,1,1000)&&Array.isArray(data.fields)&&
      data.fields.length<=6&&data.fields.every(field=>fields.has(field));
    case "edit":return text(data.name,1,120)&&text(data.summary,0,1600)&&typeof data.published==="boolean"&&
      (data.logo_png===undefined||data.logo_png===null||
        (typeof data.logo_png==="string"&&data.logo_png.length<=174764&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.logo_png)));
    default:return false;
  }
}

const keys={
  directory:["after"],page:["slug"],own_cv_fields:[],workspaces:[],editor:[],
  inbox:["before","before_id"],delegate:["user_id","enabled"],interest:["slug","message","fields"],
  edit:["name","summary","logo_png","published"],
};

/** @param {{enabled?:()=>boolean,origins?:string[],getAuth:Function,getService:Function,normaliseLogo:Function}} config */
export function buildPublicCompaniesHandler({enabled=()=>false,origins=[],getAuth,getService,normaliseLogo}){
  return async req=>{
    const origin=req.headers.get("origin");
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Vary":"Origin",
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    if(origins.includes(origin))headers["Access-Control-Allow-Origin"]=origin;
    const send=(status,body)=>Response.json(body,{status,headers});
    if((origin!==null&&!origins.includes(origin))||!enabled())return send(403,{code:"RECRUITING_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send(405,{code:"METHOD_NOT_ALLOWED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,190000);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    if(!body||typeof body!=="object"||Array.isArray(body))return send(400,{code:"INVALID_REQUEST"});
    const {action,company_id:company,...data}=body;
    if(typeof action!=="string"||!Object.hasOwn(keys,action)||Object.keys(data).some(key=>!keys[action].includes(key))||
      (companyActions.has(action)?!isId(company):company!==undefined)||!valid(action,data)){
      return send(400,{code:"INVALID_REQUEST"});
    }

    try{
      let actor=null;
      if(action!=="directory"&&action!=="page"){
        const match=/^Bearer ([^\s,]+)$/.exec(req.headers.get("authorization")??"");
        if(!match)return send(401,{code:"AUTH_REQUIRED"});
        const auth=getAuth();
        const verified=await auth.getUser(match[1]);
        const user=verified.data?.user;
        if(verified.error||!isId(user?.id)||user.is_anonymous!==false||!user.email_confirmed_at)
          return send(401,{code:"AUTH_REQUIRED"});
        if(user.factors?.some(factor=>factor.status==="verified")){
          const claims=await auth.getClaims(match[1]);
          if(claims.error||claims.data?.claims?.sub!==user.id||claims.data.claims.aal!=="aal2")
            return send(403,{code:"AUTH_REQUIRED"});
        }
        actor=user.id;
      }
      if(typeof data.logo_png==="string"){
        try{data.logo_png=await normaliseLogo(data.logo_png);}
        catch{return send(400,{code:"INVALID_LOGO"});}
      }
      const result=await getService().rpc("company_recruiting",{
        p_actor:actor,p_action:action,p_company:company??null,p_data:data,
      });
      if(result.error?.code==="42501")return send(403,{code:"COMPANY_ACTION_UNAVAILABLE"});
      if(result.error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(result.error?.code==="PT409")return send(409,{code:"INTEREST_ALREADY_SENT"});
      if(result.error)throw Error("Unconfirmed");
      return send(200,{success:true,result:result.data});
    }catch{return send(503,{code:"RECRUITING_UNCONFIRMED"});}
  };
}
