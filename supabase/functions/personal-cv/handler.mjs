import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const limits=Object.freeze({title:120,bio:1200,experience:3600,education:2400,skills:1600,achievements:2400});
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxImage=256*1024;
const maxBase64=4*Math.ceil(maxImage/3);
const isRecord=value=>Boolean(value&&typeof value==="object"&&!Array.isArray(value));
const isId=value=>typeof value==="string"&&uuid.test(value);
const onlyKeys=(obj,keys)=>Object.keys(obj).every(key=>keys.includes(key));

function validFields(fields){
  return isRecord(fields)&&Object.entries(fields).every(([key,value])=>
    Object.hasOwn(limits,key)&&typeof value==="string"&&!value.includes("\0")&&[...value].length<=limits[key]);
}
function validVisibility(publicFields,fields){
  return Array.isArray(publicFields)&&new Set(publicFields).size===publicFields.length&&
    publicFields.every(key=>typeof key==="string"&&Object.hasOwn(fields,key)&&fields[key].trim()!=="");
}
function validBase64(value){
  return typeof value==="string"&&value.length>=8&&value.length<=maxBase64&&value.length%4===0&&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}
function isSave(body){
  return onlyKeys(body,["action","fields","public_fields","image_public","image"])&&validFields(body.fields)&&
    validVisibility(body.public_fields,body.fields)&&typeof body.image_public==="boolean"&&
    (!Object.hasOwn(body,"image")||body.image===null||validBase64(body.image));
}

function projectProfile(profile,publicRead){
  if(publicRead&&profile===null)return null;
  if(!isRecord(profile)||!validFields(profile.fields)||!validVisibility(profile.public_fields,profile.fields)||
    typeof profile.has_image!=="boolean"||typeof profile.image_public!=="boolean"||
    (profile.image_public&&!profile.has_image))throw new Error("Invalid CV projection");
  const fields=publicRead?
    Object.fromEntries(profile.public_fields.map(key=>[key,profile.fields[key]])):profile.fields;
  return {
    fields,
    public_fields:profile.public_fields,
    has_image:publicRead?profile.image_public:profile.has_image,
    image_public:profile.image_public,
  };
}

/** @param {{enabled?:()=>boolean, allowedOrigins?:string[], getAuthClient?:Function, getAccountClient?:Function, normaliseImage?:Function}} dependencies */
export function buildPersonalCvHandler({enabled=()=>false,allowedOrigins=[],getAuthClient,getAccountClient,normaliseImage}={}){
  const origins=new Set(allowedOrigins);
  return async request=>{
    const origin=request.headers.get("Origin");
    const allowed=origin===null||origins.has(origin);
    const headers={
      "Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    };
    if(origin!==null&&allowed)headers["Access-Control-Allow-Origin"]=origin;
    const send=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json"}});
    if(!allowed||!enabled())return send({code:"PERSONAL_CV_UNAVAILABLE"},403);
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return send({code:"METHOD_NOT_ALLOWED"},405);
    const authorization=/^Bearer ([^\s,]+)$/.exec(request.headers.get("Authorization")??"");
    if(!authorization)return send({code:"AUTH_REQUIRED"},401);

    let body;
    try{
      const raw=await readLimitedRequestBody(request,maxBase64+96*1024);
      if(raw===null)return send({code:"REQUEST_TOO_LARGE"},413);
      body=JSON.parse(raw);
    }catch{return send({code:"INVALID_CV_REQUEST"},400);}
    if(!isRecord(body))return send({code:"INVALID_CV_REQUEST"},400);
    const {action}=body;
    const publicRead=action==="public"||action==="public_image";
    const imageRead=action==="image"||action==="public_image";
    if(action==="save"?!isSave(body):
      publicRead?(!onlyKeys(body,["action","profile_id"])||!isId(body.profile_id)):
      ((action!=="get"&&action!=="image")||!onlyKeys(body,["action"]))){
      return send({code:"INVALID_CV_REQUEST"},400);
    }

    try{
      const jwt=authorization[1],auth=getAuthClient().auth;
      const {data,error}=await auth.getUser(jwt);
      const user=data?.user;
      if(error||!isId(user?.id)||user.is_anonymous!==false)return send({code:"AUTH_REQUIRED"},401);
      if(typeof user.email!=="string"||!user.email.trim()||typeof user.email_confirmed_at!=="string"||
        !Number.isFinite(Date.parse(user.email_confirmed_at)))return send({code:"PERSONAL_CV_UNAVAILABLE"},403);
      if(user.factors?.some(factor=>factor.status==="verified")){
        const assurance=await auth.getClaims(jwt),claims=assurance.data?.claims;
        if(assurance.error||claims?.sub!==user.id||claims.aal!=="aal2")return send({code:"PERSONAL_CV_UNAVAILABLE"},403);
      }

      const client=getAccountClient();
      let result;
      const actor=user.id.toLowerCase();
      if(action==="save"){
        let image=null;
        if(typeof body.image==="string"){
          try{
            image=await normaliseImage(body.image);
            if(!validBase64(image))throw new Error("Invalid CV photo");
          }catch{return send({code:"INVALID_CV_IMAGE"},400);}
        }
        result=await client.rpc("save_personal_cv",{
          p_actor:actor,p_fields:body.fields,p_public_fields:body.public_fields,p_image_public:body.image_public,
          p_image_mode:typeof body.image==="string"?"replace":body.image===null?"remove":"keep",p_image_base64:image,
        });
      }else if(publicRead){
        result=await client.rpc("read_public_personal_cv",{
          p_actor:actor,p_target:body.profile_id.toLowerCase(),p_image:imageRead,
        });
      }else result=await client.rpc("read_own_personal_cv",{p_actor:actor,p_image:imageRead});

      if(result.error?.code==="42501")return send({code:"PERSONAL_CV_UNAVAILABLE"},403);
      if(result.error?.code==="22023")return send({code:"INVALID_CV_REQUEST"},400);
      if(result.error)throw new Error("CV request unconfirmed");
      if(imageRead){
        const image=result.data;
        if(image!==null&&!validBase64(image))throw new Error("Invalid CV image response");
        return send({success:true,image_base64:image});
      }
      return send({success:true,profile:projectProfile(result.data,publicRead)});
    }catch{return send({code:"PERSONAL_CV_UNCONFIRMED"},503);}
  };
}
