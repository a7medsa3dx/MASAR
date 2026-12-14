const MAX_PAGE=99;
export const POST_REACTION_KINDS=Object.freeze(["like","love","angry","clap"]);
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function normalizePost(value) {
  if (typeof value?.id!=="string" || !ID.test(value.id) ||
      typeof value.body!=="string" || !value.body.trim() || [...value.body].length>3000 ||
      !["private","public"].includes(value.visibility) || typeof value.created_at!=="string" ||
      !Number.isFinite(Date.parse(value.created_at))) throw new Error("Invalid profile post");
  return Object.freeze({id:value.id,body:value.body,visibility:value.visibility,created_at:value.created_at});
}

function normalizeComment(value,postId){
  if(value?.post_id!==postId||typeof value.id!=="string"||!ID.test(value.id)||
    typeof value.body!=="string"||!value.body.trim()||[...value.body].length>1000||
    typeof value.created_at!=="string"||!Number.isFinite(Date.parse(value.created_at))||
    (value.author_username!==null&&(typeof value.author_username!=="string"||[...value.author_username].length>64))){
    throw new Error("Invalid public comment");
  }
  const {id,body,created_at,author_username}=value;
  return Object.freeze({id,body,created_at,author_username});
}

function normalizeEditPost(value,postId){
  const post=normalizePost(value);
  if(post.id!==postId||typeof value.content_revision!=="string"||!ID.test(value.content_revision)){
    throw new Error("Invalid profile post edit state");
  }
  return Object.freeze({...post,revision:value.content_revision});
}

export function createProfileTextPostsClient({supabase,sessionUserId}={}) {
  if (typeof supabase?.functions?.invoke!=="function" || typeof supabase?.auth?.getSession!=="function" ||
      typeof sessionUserId!=="string" || !sessionUserId) throw new TypeError("A signed-in post session is required");
  async function session() {
    const {data,error}=await supabase.auth.getSession();
    const value=data?.session;
    if (error || value?.user?.id!==sessionUserId || typeof value.access_token!=="string" || !value.access_token) {
      throw new Error("Profile post session changed");
    }
    return value;
  }
  async function invoke(body) {
    const current=await session();
    const {data,error}=await supabase.functions.invoke("profile-text-posts",{
      body,headers:{Authorization:"Bearer "+current.access_token},
    });
    await session();
    if(error)throw error;
    if(data?.success!==true)throw new Error("Profile posts unavailable");
    return data;
  }
  async function reactionRequest(postId,action,selection){
    if(typeof postId!=="string"||!ID.test(postId)||
      (action==="set_reaction"&&selection!==null&&!POST_REACTION_KINDS.includes(selection))){
      throw new Error("Invalid profile post reaction");
    }
    const post_id=postId.toLowerCase();
    const data=await invoke({action,post_id,...(action==="set_reaction"?{reaction:selection}:{})});
    if(data.post_id!==post_id||!data.counts||
      (data.my_reaction!==null&&!POST_REACTION_KINDS.includes(data.my_reaction))||
      (action==="set_reaction"&&data.my_reaction!==selection)||
      POST_REACTION_KINDS.some(kind=>!Number.isSafeInteger(data.counts[kind])||data.counts[kind]<0)||
      (data.my_reaction!==null&&data.counts[data.my_reaction]<1))throw new Error("Invalid post reaction result");
    const counts=Object.freeze(Object.fromEntries(POST_REACTION_KINDS.map(kind=>[kind,data.counts[kind]])));
    return Object.freeze({counts,mine:data.my_reaction});
  }
  return Object.freeze({
    reactionSummary(postId){return reactionRequest(postId,"reaction_summary");},
    setReaction(postId,selection){return reactionRequest(postId,"set_reaction",selection);},
    async list(page=0) {
      if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid post page");
      const data=await invoke({action:"list",page});
      if(data.page!==page||typeof data.has_next!=="boolean"||!Array.isArray(data.posts)||data.posts.length>20||
        (data.has_next&&(page>=MAX_PAGE||data.posts.length<20)))throw new Error("Invalid profile posts page");
      const posts=data.posts.map(normalizePost);
      if(new Set(posts.map(v=>v.id)).size!==posts.length)throw new Error("Invalid profile posts page");
      return Object.freeze({posts,page,hasNext:data.has_next});
    },
    async listPublic(profileId,page=0) {
      if(typeof profileId!=="string"||!ID.test(profileId)||profileId.toLowerCase()===sessionUserId.toLowerCase()||
        !Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid public posts page");
      const profile_id=profileId.toLowerCase();
      const data=await invoke({action:"list_public",profile_id,page});
      if(data.profile_id!==profile_id||data.page!==page||typeof data.has_next!=="boolean"||
        !Array.isArray(data.posts)||data.posts.length>20||(data.has_next&&(page>=MAX_PAGE||data.posts.length<20))){
        throw new Error("Invalid public posts page");
      }
      const posts=data.posts.map(normalizePost);
      if(posts.some(post=>post.visibility!=="public")||new Set(posts.map(post=>post.id)).size!==posts.length){
        throw new Error("Invalid public posts");
      }
      return Object.freeze({posts,page,hasNext:data.has_next});
    },
    async listComments(postId,page=0){
      if(typeof postId!=="string"||!ID.test(postId)||!Number.isInteger(page)||page<0||page>MAX_PAGE){
        throw new Error("Invalid public comments page");
      }
      const post_id=postId.toLowerCase();
      const data=await invoke({action:"list_comments",post_id,page});
      if(data.post_id!==post_id||data.page!==page||typeof data.has_next!=="boolean"||
        !Array.isArray(data.comments)||data.comments.length>20||(data.has_next&&(page>=MAX_PAGE||data.comments.length<20))){
        throw new Error("Invalid public comments response");
      }
      const comments=data.comments.map(comment=>normalizeComment(comment,post_id));
      if(new Set(comments.map(comment=>comment.id)).size!==comments.length)throw new Error("Invalid public comments page");
      return Object.freeze({comments,page,hasNext:data.has_next});
    },
    async createComment(postId,rawBody){
      const body=typeof rawBody==="string"?rawBody.trim():"";
      if(typeof postId!=="string"||!ID.test(postId)||!body||[...body].length>1000||body.includes("\u0000")){
        throw new Error("Invalid public comment");
      }
      const post_id=postId.toLowerCase();
      const data=await invoke({action:"create_comment",post_id,body});
      const comment=normalizeComment(data.comment,post_id);
      if(comment.body!==body)throw new Error("Unexpected public comment response");
      return comment;
    },
    async listOwnComments(page=0){
      if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid own comments page");
      const data=await invoke({action:"list_own_comments",page});
      if(data.page!==page||typeof data.has_next!=="boolean"||!Array.isArray(data.comments)||
        data.comments.length>20||(data.has_next&&(page>=MAX_PAGE||data.comments.length<20))){
        throw new Error("Invalid own comments response");
      }
      const comments=data.comments.map(value=>{
        if(typeof value?.post_id!=="string"||!ID.test(value.post_id))throw new Error("Invalid own comment");
        const {id,body,created_at}=normalizeComment({...value,author_username:null},value.post_id);
        return Object.freeze({id,body,created_at,postId:value.post_id});
      });
      if(new Set(comments.map(comment=>comment.id)).size!==comments.length)throw new Error("Invalid own comments page");
      return Object.freeze({comments,page,hasNext:data.has_next});
    },
    async removeOwnComment(comment){
      if(typeof comment?.id!=="string"||!ID.test(comment.id)||typeof comment.postId!=="string"||!ID.test(comment.postId)){
        throw new Error("Invalid own comment removal");
      }
      const post_id=comment.postId.toLowerCase(),comment_id=comment.id.toLowerCase();
      const data=await invoke({action:"remove_own_comment",post_id,comment_id});
      if(data.post_id!==post_id||data.comment_id!==comment_id||data.removed!==true)throw new Error("Could not confirm comment removal");
      return comment_id;
    },
    async getRemovalState(postId){
      if(typeof postId!=="string"||!ID.test(postId))throw new Error("Invalid profile post");
      const post_id=postId.toLowerCase();
      const data=await invoke({action:"get_removal_state",post_id});
      return normalizeEditPost(data.post,post_id);
    },
    async remove(previous){
      if(typeof previous?.id!=="string"||!ID.test(previous.id)||typeof previous.revision!=="string"||
        !ID.test(previous.revision)||!["private","public"].includes(previous.visibility)){
        throw new Error("Invalid post removal");
      }
      const post_id=previous.id.toLowerCase();
      const data=await invoke({action:"remove_post",post_id,expected_revision:previous.revision,expected_visibility:previous.visibility});
      if(data.post_id!==post_id||data.removed!==true)throw new Error("Could not confirm removal");
      return post_id;
    },
    async getEditState(postId){
      if(typeof postId!=="string"||!ID.test(postId))throw new Error("Invalid profile post");
      const post_id=postId.toLowerCase();
      const data=await invoke({action:"get_edit_state",post_id});
      return normalizeEditPost(data.post,post_id);
    },
    async editBody(previous,rawBody){
      const body=typeof rawBody==="string"?rawBody.trim():"";
      if(typeof previous?.id!=="string"||!ID.test(previous.id)||typeof previous.revision!=="string"||
        !ID.test(previous.revision)||!["private","public"].includes(previous.visibility)||
        !body||[...body].length>3000||body.includes("\u0000"))throw new Error("Invalid profile post edit");
      const post_id=previous.id.toLowerCase();
      const data=await invoke({action:"edit_body",post_id,expected_revision:previous.revision,
        expected_visibility:previous.visibility,body});
      const post=normalizeEditPost(data.post,post_id);
      if(post.revision===previous.revision||post.visibility!==previous.visibility||post.body!==body){
        throw new Error("Unexpected post edit result");
      }
      return post;
    },
    async setVisibility(postId,visibility) {
      if(typeof postId!=="string"||!ID.test(postId)||!["private","public"].includes(visibility)){
        throw new Error("Invalid post visibility change");
      }
      const data=await invoke({action:"set_visibility",post_id:postId,visibility});
      const post=normalizePost(data.post);
      if(post.id!==postId||post.visibility!==visibility)throw new Error("Unexpected post visibility result");
      return post;
    },
    async createPrivate(rawBody) {
      const body=typeof rawBody==="string"?rawBody.trim():"";
      if(!body||[...body].length>3000||body.includes("\u0000"))throw new Error("Invalid post body");
      const data=await invoke({action:"create_private",body});
      const post=normalizePost(data.post);
      if(post.visibility!=="private")throw new Error("Unexpected post visibility");
      return post;
    },
  });
}
