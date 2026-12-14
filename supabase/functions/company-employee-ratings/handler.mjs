import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);
const PAGE_SIZE=20,MAX_PAGE=99;

function project(row,companyId,actor,list){
  if(row?.company_id!==companyId||!id(row.id)||!id(row.employee_id)||!Number.isInteger(row.score)||
    row.score<1||row.score>5||typeof row.created_at!=="string"||!Number.isFinite(Date.parse(row.created_at))||
    (row.feedback!==null&&(typeof row.feedback!=="string"||[...row.feedback].length>1000)))return null;
  if(list&&((row.relationship==="received"&&row.employee_id!==actor)||
    (row.relationship==="written"&&row.employee_id===actor)||!["received","written"].includes(row.relationship)))return null;
  return {id:row.id,company_id:row.company_id,employee_id:row.employee_id,score:row.score,
    feedback:row.feedback,created_at:row.created_at,...(list?{relationship:row.relationship}:{})};
}

const exact=(input,...fields)=>Object.keys(input).length===fields.length+1&&fields.every(k=>Object.hasOwn(input,k));

function badgeAction(input,actor){
  switch(input.action){
    case "get_badge_permission":
      if(exact(input,"company_id")&&id(input.company_id))
        return {name:"get_company_rating_badge_permission",args:{p_actor_id:actor,p_company_id:input.company_id.toLowerCase()}};
      break;
    case "set_badge_permission":
      if(exact(input,"company_id","allowed")&&id(input.company_id)&&typeof input.allowed==="boolean")
        return {name:"set_company_rating_badge_permission",args:{p_actor_id:actor,
          p_company_id:input.company_id.toLowerCase(),p_allowed:input.allowed}};
      break;
    case "share_badge":
      if(exact(input,"company_id","rating_id")&&id(input.company_id)&&id(input.rating_id))
        return {name:"share_own_rating_badge",args:{p_actor_id:actor,
          p_company_id:input.company_id.toLowerCase(),p_rating_id:input.rating_id.toLowerCase()}};
      break;
    case "revoke_badge":
      if(exact(input))return {name:"revoke_own_rating_badge",args:{p_actor_id:actor}};
      break;
    case "get_public_badge":
      if(exact(input,"profile_id")&&id(input.profile_id))
        return {name:"get_shared_employee_rating_score",args:{p_viewer_id:actor,p_profile_id:input.profile_id.toLowerCase()}};
      break;
  }
  return null;
}

const BADGE_ACTIONS=new Set(["get_badge_permission","set_badge_permission","share_badge","revoke_badge","get_public_badge"]);

/** @param {{enabled?: () => boolean, badgePublicationEnabled?: () => boolean, badgeReadEnabled?: () => boolean, getUserClient?: Function, getServiceClient?: Function, allowedOrigins?: string[]}} options */
export function buildCompanyEmployeeRatingsHandler({enabled=()=>false,badgePublicationEnabled=()=>false,
  badgeReadEnabled=()=>false,getUserClient,getServiceClient,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const headers={"Cache-Control":"no-store","Vary":"Origin","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version"};
    const origin=req.headers.get("origin");
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    const send=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return send({error:"Method not allowed."},405);
    if(!enabled())return send({error:"Private ratings are not enabled."},403);
    const auth=req.headers.get("authorization")??"";
    if(!auth.startsWith("Bearer ")||!auth.slice(7).trim())return send({error:"Sign in required."},401);
    let input;
    try{
      const raw=await readLimitedRequestBody(req,8192);
      if(raw===null)return send({error:"Request too large."},413);
      input=JSON.parse(raw);
      if(!input||typeof input!=="object"||Array.isArray(input))throw new Error();
    }catch{return send({error:"Invalid request."},400);}
    if(BADGE_ACTIONS.has(input.action)){
      const unavailable=()=>send({error:"Rating badge unavailable."},403);
      const failed=()=>send({error:"Rating badge unavailable."},500);
      const invalid=()=>send({error:"Invalid badge request."},400);
      const badge=badgeAction(input,null);
      if(!badge)return invalid();
      const reading=input.action==="get_public_badge";
      if((reading&&!badgeReadEnabled())||
        ((input.action==="share_badge"||(input.action==="set_badge_permission"&&input.allowed))&&!badgePublicationEnabled()))
        return unavailable();
      // Protective operations stay available even while publication and reading are paused.
      try{
        const result=await getUserClient(auth).auth.getUser(auth.slice(7));
        const user=result.data?.user;
        if(result.error||user?.is_anonymous===true||!id(user?.id))return send({error:"Sign in required."},401);
        const {name,args}=badgeAction(input,user.id);
        const {data,error}=await getServiceClient().rpc(name,args);
        if(error?.code==="42501")return reading?send({score:null}):unavailable();
        if(error?.code==="22023")return invalid();
        if(error)return failed();
        if(reading){
          if(data===null||(Number.isInteger(data)&&data>=1&&data<=5))return send({score:data});
          return failed();
        }
        if(input.action==="get_badge_permission")return typeof data==="boolean"?send({allowed:data}):failed();
        if(input.action==="set_badge_permission"){
          return data===input.allowed?send({allowed:data}):failed();
        }
        if(input.action==="share_badge")return data===true?send({shared:true}):failed();
        // Revocation is idempotent; do not reveal whether consent previously existed.
        return typeof data==="boolean"?send({revoked:true}):failed();
      }catch{return failed();}
    }
    const keys=Object.keys(input),list=input.action==="list"&&keys.every(k=>["action","company_id","page"].includes(k));
    const create=input.action==="create"&&keys.length===6&&["company_id","employee_id","request_id","score","feedback"].every(k=>keys.includes(k));
    const page=Object.hasOwn(input,"page")?input.page:0;
    if(!id(input.company_id)||(!list&&!create)||(list&&(!Number.isInteger(page)||page<0||page>MAX_PAGE))||
      (create&&(!id(input.employee_id)||!id(input.request_id)||!Number.isInteger(input.score)||input.score<1||input.score>5||
        (input.feedback!==null&&(typeof input.feedback!=="string"||[...input.feedback].length>1000||input.feedback.includes("\u0000")))))){
      return send({error:"Invalid rating request."},400);
    }
    const company_id=input.company_id.toLowerCase();
    try{
      const result=await getUserClient(auth).auth.getUser(auth.slice(7));
      const actor=result.data?.user?.id;
      if(result.error||!id(actor))return send({error:"Sign in required."},401);
      const service=getServiceClient(),args={p_actor_id:actor,p_company_id:company_id};
      const dbResult=list?await service.rpc("list_company_private_employee_ratings",{...args,p_page:page}):
        await service.rpc("create_company_private_employee_rating",{...args,p_employee_id:input.employee_id.toLowerCase(),
          p_request_id:input.request_id.toLowerCase(),p_score:input.score,p_feedback:input.feedback?.trim()||null}).single();
      if(dbResult.error?.code==="42501")return send({error:"Company ratings unavailable."},403);
      if(dbResult.error?.code==="22023")return send({error:"Invalid rating request."},400);
      if(dbResult.error?.code==="PT409")return send({error:"Rating request already used."},409);
      if(dbResult.error)return send({error:"Company ratings unavailable."},500);
      if(create){
        const rating=project(dbResult.data,company_id,actor,false);
        if(!rating||rating.employee_id!==input.employee_id.toLowerCase()||rating.score!==input.score||
          rating.feedback!==(input.feedback?.trim()||null))return send({error:"Could not confirm rating."},500);
        return send({success:true,rating});
      }
      const rows=Array.isArray(dbResult.data)&&dbResult.data.length<=PAGE_SIZE+1?
        dbResult.data.map(row=>project(row,company_id,actor,true)):null;
      if(!rows||rows.some(row=>!row)||new Set(rows.map(row=>row.id)).size!==rows.length)return send({error:"Company ratings unavailable."},500);
      return send({success:true,company_id,page,ratings:rows.slice(0,PAGE_SIZE),has_next:rows.length>PAGE_SIZE&&page<MAX_PAGE});
    }catch{return send({error:"Company ratings unavailable."},500);}
  };
}
