import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const PAGE_SIZE=20;
const MAX_PAGE=99;
const POST_ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REACTIONS=["like","love","angry","clap"];
const PROJECTION="id,body,visibility,created_at";
function normalizeComment(row,postId){
  if(row?.post_id!==postId||typeof row.id!=="string"||!POST_ID.test(row.id)||
    typeof row.body!=="string"||!row.body.trim()||[...row.body].length>1000||
    typeof row.created_at!=="string"||!Number.isFinite(Date.parse(row.created_at))||
    (row.author_username!==null&&(typeof row.author_username!=="string"||[...row.author_username].length>64)))return null;
  const {id,post_id,body,created_at,author_username}=row;
  return {id,post_id,body,created_at,author_username};
}
function editState(row,post_id){
  if(row?.id!==post_id||typeof row.content_revision!=="string"||!POST_ID.test(row.content_revision)||
    typeof row.body!=="string"||!row.body.trim()||[...row.body].length>3000||
    !["private","public"].includes(row.visibility)||typeof row.created_at!=="string"||
    !Number.isFinite(Date.parse(row.created_at)))return null;
  const {id,content_revision,body,visibility,created_at}=row;
  return {id,content_revision,body,visibility,created_at};
}
const ORIGINS=new Set(["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"]);

function cors(req){
  const origin=req.headers.get("origin")??"";
  const headers={
    "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin",
  };
  if(ORIGINS.has(origin))headers["Access-Control-Allow-Origin"]=origin;
  return headers;
}

export function buildProfileTextPostsHandler({enabled,publicationEnabled=()=>false,publicReadingEnabled=()=>false,reactionsEnabled=()=>false,editingEnabled=()=>false,removalEnabled=()=>false,commentsEnabled=()=>false,commentRemovalEnabled=()=>false,getUserClient,getServiceClient}) {
  return async req=>{
    const headers={...cors(req),"Cache-Control":"no-store"};
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    const send=(body,status=200)=>new Response(JSON.stringify(body),{status,
      headers:{...headers,"Content-Type":"application/json"}});
    try {
      if(req.method!=="POST")return send({error:"Method not allowed."},405);
      if(!enabled())return send({error:"Profile posts are not enabled."},403);
      const authorization=req.headers.get("authorization")??"";
      if(!authorization.startsWith("Bearer ") || !authorization.slice(7).trim())return send({error:"Sign in required."},401);
      let input;
      try {
        const raw=await readLimitedRequestBody(req,40960);
        if(raw===null)return send({error:"Request is too large."},413);
        input=JSON.parse(raw);
        if(!input || typeof input!=="object" || Array.isArray(input))throw new Error("Invalid input");
      }catch{return send({error:"Invalid request."},400);}
      const keys=Object.keys(input);
      const listing=input.action==="list" && keys.every(key=>key==="action" || key==="page");
      const readingPublic=input.action==="list_public" && keys.includes("profile_id") &&
        keys.every(key=>["action","profile_id","page"].includes(key));
      const reactionSummary=input.action==="reaction_summary" && keys.length===2 && keys.includes("post_id");
      const changingReaction=input.action==="set_reaction" && keys.length===3 && keys.includes("post_id") && keys.includes("reaction");
      const reacting=reactionSummary||changingReaction;
      const readingComments=input.action==="list_comments" && keys.includes("post_id") &&
        keys.every(key=>["action","post_id","page"].includes(key));
      const writingComment=input.action==="create_comment" && keys.length===3 && keys.includes("post_id") && keys.includes("body");
      const commentRequest=readingComments||writingComment;
      const listingOwnComments=input.action==="list_own_comments" && keys.every(key=>key==="action"||key==="page");
      const removingComment=input.action==="remove_own_comment" && keys.length===3 &&
        keys.includes("post_id") && keys.includes("comment_id");
      const readingRemoval=input.action==="get_removal_state" && keys.length===2 && keys.includes("post_id");
      const removing=input.action==="remove_post" && keys.length===4 &&
        ["post_id","expected_revision","expected_visibility"].every(key=>keys.includes(key));
      const readingEdit=input.action==="get_edit_state" && keys.length===2 && keys.includes("post_id");
      const editing=input.action==="edit_body" && keys.length===5 &&
        ["post_id","expected_revision","expected_visibility","body"].every(key=>keys.includes(key));
      const creating=input.action==="create_private" && keys.length===2 && keys.includes("body");
      const changing=input.action==="set_visibility" && keys.length===3 &&
        keys.includes("post_id") && keys.includes("visibility");
      const page=Object.hasOwn(input,"page")?input.page:0;
      const body=(creating||editing||writingComment) && typeof input.body==="string" ? input.body.trim():"";
      if((!listing&&!readingPublic&&!creating&&!changing&&!reacting&&!readingEdit&&!editing&&!readingRemoval&&!removing&&!commentRequest&&!listingOwnComments&&!removingComment) || ((listing||readingPublic||readingComments||listingOwnComments)&&(!Number.isInteger(page)||page<0||page>MAX_PAGE)) ||
        (readingPublic&&(typeof input.profile_id!=="string"||!POST_ID.test(input.profile_id))) ||
        ((reacting||readingEdit||editing||readingRemoval||removing||commentRequest||removingComment)&&(typeof input.post_id!=="string"||!POST_ID.test(input.post_id))) ||
        (removingComment&&(typeof input.comment_id!=="string"||!POST_ID.test(input.comment_id))) ||
        (writingComment&&(!body||[...body].length>1000||body.includes("\u0000"))) ||
        (changingReaction&&input.reaction!==null&&!REACTIONS.includes(input.reaction)) ||
        ((creating||editing)&&(!body||[...body].length>3000||body.includes("\u0000"))) ||
        ((editing||removing)&&(typeof input.expected_revision!=="string"||!POST_ID.test(input.expected_revision)||
          !["private","public"].includes(input.expected_visibility))) ||
        (changing&&(typeof input.post_id!=="string"||!POST_ID.test(input.post_id)||
          !["private","public"].includes(input.visibility))))return send({error:"Invalid post or page."},400);

      if(readingPublic&&!publicReadingEnabled())return send({error:"Public posts are not enabled."},403);

      if((listingOwnComments||removingComment)&&!commentRemovalEnabled())return send({error:"Comment management is not enabled."},403);

      if(commentRequest&&(!publicReadingEnabled()||!commentsEnabled()))return send({error:"Public comments are not enabled."},403);

      if(reacting&&(!publicReadingEnabled()||!reactionsEnabled()))return send({error:"Public reactions are not enabled."},403);

      if((readingRemoval||removing)&&!removalEnabled())return send({error:"Post removal is not enabled."},403);
      if((readingEdit||editing)&&!editingEnabled())return send({error:"Post editing is not enabled."},403);
      if(editing&&input.expected_visibility==="public"&&!publicationEnabled())return send({error:"Public post editing is not enabled."},403);

      const viewer=getUserClient(authorization);
      const {data:auth,error:authError}=await viewer.auth.getUser(authorization.slice(7));
      const actor=auth?.user?.id;
      if(authError||!actor)return send({error:"Sign in required."},401);
      if(listing){
        const start=page*PAGE_SIZE;
        const {data,error}=await viewer.from("profile_text_posts").select(PROJECTION)
          .eq("author_id",actor).order("created_at",{ascending:false}).order("id",{ascending:false})
          .range(start,start+PAGE_SIZE);
        if(error||!Array.isArray(data))return send({error:"Could not load your posts."},500);
        return send({success:true,posts:data.slice(0,PAGE_SIZE),page,has_next:data.length>PAGE_SIZE&&page<MAX_PAGE});
      }

      if(readingPublic){
        const profile_id=input.profile_id.toLowerCase();
        const empty=()=>send({success:true,profile_id,posts:[],page,has_next:false});
        // Own posts use the separate owner path. For another profile the
        // database RLS checks public/discoverable/active state and both blocks.
        if(profile_id===actor.toLowerCase())return empty();
        const start=page*PAGE_SIZE;
        const {data,error}=await viewer.from("profile_text_posts").select(PROJECTION+",author_id")
          .eq("author_id",profile_id).eq("visibility","public")
          .order("created_at",{ascending:false}).order("id",{ascending:false}).range(start,start+PAGE_SIZE);
        if(error||!Array.isArray(data)||data.length>PAGE_SIZE+1||
          data.some(row=>row?.author_id!==profile_id||row.visibility!=="public"||
            typeof row.id!=="string"||!POST_ID.test(row.id)||typeof row.body!=="string"||
            typeof row.created_at!=="string"))return send({error:"Could not load public posts."},500);
        return send({success:true,profile_id,page,has_next:data.length>PAGE_SIZE&&page<MAX_PAGE,
          posts:data.slice(0,PAGE_SIZE).map(({id,body,visibility,created_at})=>({id,body,visibility,created_at}))});
      }

      if(reacting){
        const post_id=input.post_id.toLowerCase();
        const {data,error}=await getServiceClient().rpc("profile_text_post_reaction",{
          p_actor_id:actor,p_post_id:post_id,p_action:changingReaction?"set":"summary",
          p_reaction:changingReaction?input.reaction:null,
        });
        if(error?.code==="42501")return send({error:"Public post unavailable."},404);
        if(error?.code==="22023")return send({error:"Invalid post or reaction."},400);
        if(error||data?.post_id!==post_id||!data.counts||(!REACTIONS.includes(data.my_reaction)&&data.my_reaction!==null)||
          REACTIONS.some(kind=>!Number.isSafeInteger(data.counts[kind])||data.counts[kind]<0)){
          return send({error:"Could not load post reactions."},500);
        }
        const counts=Object.fromEntries(REACTIONS.map(kind=>[kind,data.counts[kind]]));
        return send({success:true,post_id,counts,my_reaction:data.my_reaction});
      }

      if(listingOwnComments){
        const {data,error}=await getServiceClient().rpc("list_own_profile_text_post_comments",{p_actor_id:actor,p_page:page});
        if(error?.code==="42501")return send({error:"Comments unavailable."},404);
        if(error||!Array.isArray(data)||data.length>PAGE_SIZE+1)return send({error:"Could not load your comments."},500);
        const rows=data.map(row=>typeof row?.post_id==="string"&&POST_ID.test(row.post_id)?
          normalizeComment({...row,author_username:null},row.post_id):null);
        if(rows.some(row=>!row)||new Set(rows.map(row=>row.id)).size!==rows.length){
          return send({error:"Could not load your comments."},500);
        }
        return send({success:true,page,has_next:rows.length>PAGE_SIZE&&page<MAX_PAGE,
          comments:rows.slice(0,PAGE_SIZE).map(({id,post_id,body,created_at})=>({id,post_id,body,created_at}))});
      }

      if(removingComment){
        const post_id=input.post_id.toLowerCase(),comment_id=input.comment_id.toLowerCase();
        const {data,error}=await getServiceClient().rpc("remove_own_profile_text_post_comment",{
          p_actor_id:actor,p_post_id:post_id,p_comment_id:comment_id,
        });
        if(error?.code==="42501")return send({error:"Comment unavailable."},404);
        if(error||data!==comment_id)return send({error:"Could not confirm comment removal."},500);
        return send({success:true,post_id,comment_id,removed:true});
      }

      if(commentRequest){
        const post_id=input.post_id.toLowerCase();
        const service=getServiceClient();
        const args={p_actor_id:actor,p_post_id:post_id};
        const result=writingComment?await service.rpc("create_profile_text_post_comment",{...args,p_body:body}).single():
          await service.rpc("list_profile_text_post_comments",{...args,p_page:page});
        if(result.error?.code==="42501")return send({error:"Public comments unavailable."},404);
        if(result.error?.code==="PT429")return send({error:"Comment limit reached. Try again shortly."},429);
        if(result.error?.code==="22023")return send({error:"Invalid comment or page."},400);
        if(result.error)return send({error:"Could not access comments."},500);
        if(writingComment){
          const comment=normalizeComment(result.data,post_id);
          if(!comment||comment.body!==body)return send({error:"Could not confirm the comment."},500);
          return send({success:true,comment},201);
        }
        const comments=Array.isArray(result.data)&&result.data.length<=PAGE_SIZE+1?
          result.data.map(row=>normalizeComment(row,post_id)):null;
        if(!comments||comments.some(row=>!row)||new Set(comments.map(row=>row.id)).size!==comments.length){
          return send({error:"Could not load comments."},500);
        }
        return send({success:true,post_id,page,comments:comments.slice(0,PAGE_SIZE),
          has_next:comments.length>PAGE_SIZE&&page<MAX_PAGE});
      }

      if(readingEdit||readingRemoval){
        const post_id=input.post_id.toLowerCase();
        const {data,error}=await viewer.from("profile_text_posts").select(PROJECTION+",content_revision,author_id")
          .eq("id",post_id).eq("author_id",actor).maybeSingle();
        if(error)return send({error:"Could not load post for editing."},500);
        if(!data)return send({error:"Post unavailable."},404);
        const post=data.author_id===actor?editState(data,post_id):null;
        if(!post)return send({error:"Could not load post for editing."},500);
        return send({success:true,post});
      }

      if(removing){
        const post_id=input.post_id.toLowerCase();
        const {data,error}=await getServiceClient().rpc("remove_profile_text_post",{
          p_actor_id:actor,p_post_id:post_id,p_expected_revision:input.expected_revision.toLowerCase(),
          p_expected_visibility:input.expected_visibility,
        });
        if(error?.code==="42501")return send({error:"Post unavailable."},404);
        if(error?.code==="PT409")return send({error:"Post changed; reload before removing."},409);
        if(error?.code==="22023")return send({error:"Invalid post removal."},400);
        if(error||data!==post_id)return send({error:"Could not remove post."},500);
        return send({success:true,post_id,removed:true});
      }

      if(editing){
        const post_id=input.post_id.toLowerCase();
        const {data,error}=await getServiceClient().rpc("edit_profile_text_post",{
          p_actor_id:actor,p_post_id:post_id,p_expected_revision:input.expected_revision.toLowerCase(),
          p_expected_visibility:input.expected_visibility,p_body:body,
        }).single();
        if(error?.code==="42501")return send({error:"Post unavailable."},404);
        if(error?.code==="PT409")return send({error:"Post changed or is not eligible for editing."},409);
        if(error?.code==="22023")return send({error:"Invalid post edit."},400);
        const post=error?null:editState(data,post_id);
        if(!post||post.visibility!==input.expected_visibility||post.content_revision===input.expected_revision.toLowerCase()||
          post.body!==body)return send({error:"Could not save post edit."},500);
        return send({success:true,post});
      }

      if(changing){
        // Pausing publication must not prevent an author from going private.
        if(input.visibility==="public"&&!publicationEnabled())return send({error:"Public publishing is not enabled."},403);
        const {data,error}=await getServiceClient().rpc("set_profile_text_post_visibility",{
          p_actor_id:actor,p_post_id:input.post_id,p_visibility:input.visibility,
        }).single();
        if(error?.code==="42501")return send({error:"Post change not allowed."},403);
        if(error?.code==="PT409")return send({error:"A public, discoverable profile is required."},409);
        if(error?.code==="22023")return send({error:"Invalid post or visibility."},400);
        if(error||data?.id!==input.post_id.toLowerCase()||data.visibility!==input.visibility)return send({error:"Could not change post visibility."},500);
        return send({success:true,post:data});
      }

      const {data,error}=await getServiceClient().rpc("create_private_profile_text_post",{p_actor_id:actor,p_body:body}).single();
      if(error?.code==="42501")return send({error:"An active profile is required."},403);
      if(error?.code==="22023")return send({error:"Invalid post."},400);
      if(error||!data||data.visibility!=="private")return send({error:"Could not save your post."},500);
      return send({success:true,post:data},201);
    }catch{
      return send({error:"Profile posts unavailable."},500);
    }
  };
}
