import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=x=>typeof x==="string"&&UUID.test(x);
const code=x=>typeof x==="string"&&/^[a-z][a-z0-9_-]{0,39}$/.test(x);
const label=x=>typeof x==="string"&&x===x.trim()&&x.length>0&&[...x].length<=120&&!/[\u0000-\u001f\u007f]/.test(x);
const fields={list:[],create:["code","label"],rename:["type_id","revision","label"],retire:["type_id","revision"]};
const project=x=>id(x?.id)&&id(x.revision)&&code(x.code)&&label(x.label)&&typeof x.active==="boolean"
  ?{id:x.id,revision:x.revision,code:x.code,label:x.label,active:x.active}:null;

export function buildCompanySaleTypeEditor({enabled=()=>false,origin=/** @type {string | null} */ (null),getAuth,getService}){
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
      const raw=await readLimitedRequestBody(req,2048);
      if(raw===null)return send(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return send(400,{code:"INVALID_REQUEST"});}
    const action=body?.action;
    if(!id(body?.company_id)||typeof action!=="string"||!Object.hasOwn(fields,action)||
      Object.keys(body).length!==2+fields[action].length||!fields[action].every(k=>Object.hasOwn(body,k))||
      (action==="create"&&!code(body.code))||
      (["create","rename"].includes(action)&&!label(body.label))||
      (["rename","retire"].includes(action)&&(!id(body.type_id)||!id(body.revision))))
      return send(400,{code:"INVALID_REQUEST"});
    try{
      const auth=getAuth(),verified=await auth.getUser(match[1]),user=verified.data?.user;
      if(verified.error||!id(user?.id)||user.is_anonymous!==false||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send(401,{code:"AUTH_REQUIRED"});
      if(user.factors?.some(f=>f.status==="verified")){
        const proof=await auth.getClaims(match[1]),claims=proof.data?.claims;
        if(proof.error||claims?.sub!==user.id||claims.aal!=="aal2")return send(403,{code:"MFA_REQUIRED"});
      }
      const company=body.company_id.toLowerCase(),type=body.type_id?.toLowerCase()??null,revision=body.revision?.toLowerCase()??null;
      const {data,error}=await getService().rpc("manage_company_sale_types",{p_actor:user.id,p_company:company,p_action:action,
        p_type:type,p_revision:revision,p_code:body.code??null,p_label:body.label??null});
      if(error?.code==="42501")return send(403,{code:"EDITOR_UNAVAILABLE"});
      if(error?.code==="PT409")return send(409,{code:"REFRESH_CATEGORIES"});
      if(error?.code==="22023")return send(400,{code:"INVALID_REQUEST"});
      if(error||data?.company_id!==company)throw Error("Category scope unconfirmed");
      if(action==="list"){
        if(!Array.isArray(data.types)||data.types.length>100)throw Error("Category list unconfirmed");
        const types=data.types.map(project);
        if(types.some(x=>!x)||new Set(types.map(x=>x.id)).size!==types.length||new Set(types.map(x=>x.code)).size!==types.length)
          throw Error("Invalid categories");
        return send(200,{company_id:company,types});
      }
      const row=project(data.type);
      if(!row||(type&&row.id!==type)||(revision&&row.revision===revision)||
        (action==="create"&&row.code!==body.code)||(action!=="retire"&&row.label!==body.label)||row.active!==(action!=="retire"))
        throw Error("Category write unconfirmed");
      return send(200,{company_id:company,type:row});
    }catch{return send(503,{code:"EDITOR_UNCONFIRMED"});}
  };
}
