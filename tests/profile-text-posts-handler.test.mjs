import test from "node:test";
import assert from "node:assert/strict";
import {buildProfileTextPostsHandler} from "../supabase/functions/profile-text-posts/handler.mjs";
const post={id:"fixture-post",body:"First post",visibility:"private",created_at:"2026-12-11T09:00:00Z"};
function fixture({enabled=true,canPublish=false,canReadPublic=false,canReact=false,canEdit=false,canRemove=false,canComment=false,canRemoveComment=false,ownCommentData,removedCommentId,commentData,removedId,editData,reactionData,reactionError,actor="fixture-user",rows=[post],createError}={}){
  const calls=[];
  const handler=buildProfileTextPostsHandler({enabled:()=>enabled,publicationEnabled:()=>canPublish,publicReadingEnabled:()=>canReadPublic,reactionsEnabled:()=>canReact,editingEnabled:()=>canEdit,removalEnabled:()=>canRemove,commentsEnabled:()=>canComment,commentRemovalEnabled:()=>canRemoveComment,getUserClient:authorization=>{
    calls.push(["viewer header",authorization]);
    return {auth:{async getUser(token){calls.push(["validate token",token]);return {data:{user:actor?{id:actor}:null}};}},
      from(table){calls.push(["from",table]);const q={};
        for(const f of ["select","eq","order"])q[f]=(...args)=>(calls.push([f,...args]),q);
        q.maybeSingle=async()=>({data:editData});
        q.range=async(...args)=>(calls.push(["range",...args]),{data:rows});return q;}};
    },getServiceClient:()=>{
      calls.push(["service"]);return {rpc(name,args){
        calls.push(["rpc",name,args]);
        if(name==="create_profile_text_post_comment")return {async single(){return createError?{error:{code:createError}}:{data:commentData};}};
        if(name==="list_profile_text_post_comments")return Promise.resolve(createError?{error:{code:createError}}:{data:commentData});
        if(name==="list_own_profile_text_post_comments")return Promise.resolve(createError?{error:{code:createError}}:{data:ownCommentData});
        if(name==="remove_own_profile_text_post_comment")return Promise.resolve(createError?{error:{code:createError}}:{data:removedCommentId});
        if(name==="remove_profile_text_post")return Promise.resolve(createError?{error:{code:createError}}:{data:removedId});
        if(name==="edit_profile_text_post")return {async single(){return createError?{error:{code:createError}}:{data:editData};}};
        if(name==="profile_text_post_reaction")return Promise.resolve({data:reactionData,error:reactionError});
        return {async single(){return createError?{error:{code:createError}}:{data:name==="set_profile_text_post_visibility"?{...post,id:args.p_post_id,visibility:args.p_visibility}:{...post,body:args.p_body}};}};
      }};
    }});
  const send=(body,token="Bearer fixture-token")=>handler(new Request("https://fixture.invalid",{
    method:"POST",headers:token?{authorization:token}:{},body:JSON.stringify(body),
  }));
  return {calls,send};
}
test("profile post actions are disabled by default and unavailable without verified auth",async()=>{
  const disabled=fixture({enabled:false});
  assert.equal((await disabled.send({action:"list"})).status,403);
  assert.deepEqual(disabled.calls,[]);
  const unsigned=fixture({actor:null});
  assert.equal((await unsigned.send({action:"create_private",body:"Draft"})).status,401);
  assert.equal((await unsigned.send({action:"list"},"")).status,401);
  assert.ok(!unsigned.calls.some(item=>item[0]==="service"||item[0]==="from"));
});
test("own list uses the signed-in user's RLS client and stable bounded pagination",async()=>{
  const h=fixture({rows:Array.from({length:21},(_,i)=>({...post,id:String(i)}))});
  const response=await h.send({action:"list",page:1});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  const result=await response.json();
  assert.equal(result.posts.length,20);assert.equal(result.has_next,true);
  assert.deepEqual(h.calls,[["viewer header","Bearer fixture-token"],["validate token","fixture-token"],
    ["from","profile_text_posts"],["select","id,body,visibility,created_at"],["eq","author_id","fixture-user"],
    ["order","created_at",{ascending:false}],["order","id",{ascending:false}],["range",20,40]]);
});
test("creation uses only the private RPC and a text body under the verified account",async()=>{
  const h=fixture();
  const response=await h.send({action:"create_private",body:"  مسودة خاصة  "});
  assert.equal(response.status,201);
  assert.equal((await response.json()).post.visibility,"private");
  assert.deepEqual(h.calls.at(-1),["rpc","create_private_profile_text_post",{p_actor_id:"fixture-user",p_body:"مسودة خاصة"}]);
  const suspended=fixture({createError:"42501"});
  assert.equal((await suspended.send({action:"create_private",body:"Draft"})).status,403);
});
test("the draft API accepts neither publication nor other account identifiers",async()=>{
  const h=fixture();
  for(const body of [{action:"publish",id:"fixture-post"},{action:"list",author_id:"other"},
    {action:"list",page:100},{action:"create_private",body:"Post",visibility:"public"},
    {action:"create_private",body:"  "},{action:"create_private",body:"م".repeat(3001)}]){
    assert.equal((await h.send(body)).status,400);
  }
  assert.deepEqual(h.calls,[]);
});

test("public visibility stays off by default, while making an own post private remains available",async()=>{
  const h=fixture();
  const post_id="11111111-1111-4111-8111-111111111111";
  assert.equal((await h.send({action:"set_visibility",post_id,visibility:"public"})).status,403);
  assert.ok(!h.calls.some(v=>v[0]==="service"));
  const result=await h.send({action:"set_visibility",post_id,visibility:"private"});
  assert.equal(result.status,200);
  assert.deepEqual(h.calls.at(-1),["rpc","set_profile_text_post_visibility",{
    p_actor_id:"fixture-user",p_post_id:post_id,p_visibility:"private"}]);
});
test("explicit publication uses trusted actor, and reports ineligible profile or denied own-post change",async()=>{
  const post_id="11111111-1111-4111-8111-111111111111",payload={action:"set_visibility",post_id,visibility:"public"};
  const h=fixture({canPublish:true});
  const result=await h.send(payload);
  assert.equal(result.status,200);
  assert.equal((await result.json()).post.visibility,"public");
  assert.deepEqual(h.calls.at(-1),["rpc","set_profile_text_post_visibility",{
    p_actor_id:"fixture-user",p_post_id:post_id,p_visibility:"public"}]);
  assert.equal((await fixture({canPublish:true,createError:"PT409"}).send(payload)).status,409);
  assert.equal((await fixture({canPublish:true,createError:"42501"}).send(payload)).status,403);
  assert.equal((await h.send({...payload,author_id:"someone"})).status,400);
});

const profile_id="22222222-2222-4222-8222-222222222222";
const publicRow={...post,id:"11111111-1111-4111-8111-111111111111",author_id:profile_id,visibility:"public"};
test("other profile list is off by default, rejects unrelated fields and bounds the page",async()=>{
  const query={action:"list_public",profile_id};
  const h=fixture();
  assert.equal((await h.send(query)).status,403);
  const enabled=fixture({canReadPublic:true});
  for(const body of [{...query,actor_id:profile_id},{...query,page:100},{...query,profile_id:"invalid"},{action:"list_public"}]){
    assert.equal((await enabled.send(body)).status,400);
  }
  assert.equal((await fixture({canReadPublic:true,actor:null}).send(query)).status,401);
  assert.deepEqual(enabled.calls,[]);
});
test("public rows use the verified viewer, an exact author and fixed safe projection",async()=>{
  const h=fixture({canReadPublic:true,rows:[{...publicRow,internal:"not returned"}]});
  const response=await h.send({action:"list_public",profile_id,page:1});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{success:true,profile_id,page:1,has_next:false,
    posts:[{id:publicRow.id,body:publicRow.body,created_at:publicRow.created_at,visibility:"public"}]});
  assert.deepEqual(h.calls,[["viewer header","Bearer fixture-token"],["validate token","fixture-token"],
    ["from","profile_text_posts"],["select","id,body,visibility,created_at,author_id"],["eq","author_id",profile_id],
    ["eq","visibility","public"],["order","created_at",{ascending:false}],["order","id",{ascending:false}],["range",20,40]]);
});
test("public preview normalizes own and unavailable profiles to empty and never returns unexpected rows",async()=>{
  const query={action:"list_public",profile_id};
  const own=fixture({canReadPublic:true,actor:profile_id});
  assert.deepEqual(await (await own.send(query)).json(),{success:true,profile_id,page:0,has_next:false,posts:[]});
  assert.equal(own.calls.length,2);
  const hidden=fixture({canReadPublic:true,rows:[]});
  assert.deepEqual(await (await hidden.send(query)).json(),{success:true,profile_id,page:0,has_next:false,posts:[]});
  for(const row of [{...publicRow,visibility:"private"},{...publicRow,author_id:publicRow.id}]){
    assert.equal((await fixture({canReadPublic:true,rows:[row]}).send(query)).status,500);
  }
});

test("reaction routes remain disabled and do not accept a caller-supplied actor",async()=>{
  const payload={action:"set_reaction",post_id:publicRow.id,reaction:"love"};
  const h=fixture({canReadPublic:true});
  assert.equal((await h.send(payload)).status,403);
  assert.equal((await h.send({...payload,actor_id:profile_id})).status,400);
  assert.equal((await h.send({...payload,reaction:"unknown"})).status,400);
  assert.deepEqual(h.calls,[]);
});
test("reaction requests use verified actor and response exposes only fixed aggregate fields",async()=>{
  const post_id=publicRow.id,counts={like:0,love:1,angry:0,clap:0};
  const h=fixture({canReadPublic:true,canReact:true,reactionData:{post_id,counts:{...counts,private:2},
    my_reaction:"love",reactor_ids:[profile_id]}});
  const result=await h.send({action:"set_reaction",post_id,reaction:"love"});
  assert.deepEqual(await result.json(),{success:true,post_id,counts,my_reaction:"love"});
  assert.deepEqual(h.calls.at(-1),["rpc","profile_text_post_reaction",{
    p_actor_id:"fixture-user",p_post_id:post_id,p_action:"set",p_reaction:"love"}]);
  for(const body of [{action:"reaction_summary",post_id},{action:"set_reaction",post_id,reaction:null}]){
    const own=fixture({canReadPublic:true,canReact:true,reactionData:{post_id,counts,my_reaction:null}});
    assert.equal((await own.send(body)).status,200);
    assert.deepEqual(own.calls.at(-1),["rpc","profile_text_post_reaction",{
      p_actor_id:"fixture-user",p_post_id:post_id,p_action:body.action==="reaction_summary"?"summary":"set",p_reaction:null}]);
  }
  const invisible=fixture({canReadPublic:true,canReact:true,reactionError:{code:"42501"}});
  assert.equal((await invisible.send({action:"reaction_summary",post_id})).status,404);
});

const revision="33333333-3333-4333-8333-333333333333";
const newRevision="44444444-4444-4444-8444-444444444444";
test("get edit state is off by default and loads the exact own post through RLS only",async()=>{
  const get={action:"get_edit_state",post_id:publicRow.id};
  assert.equal((await fixture().send(get)).status,403);
  const editData={...publicRow,author_id:"fixture-user",visibility:"private",content_revision:revision};
  const h=fixture({canEdit:true,editData});
  const response=await h.send(get);
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).post,{id:editData.id,body:editData.body,visibility:"private",
    content_revision:revision,created_at:editData.created_at});
  assert.deepEqual(h.calls.slice(-2),[["eq","id",publicRow.id],["eq","author_id","fixture-user"]]);
  assert.equal(h.calls.some(v=>v[0]==="service"),false);
  assert.equal((await fixture({canEdit:true,editData:publicRow}).send(get)).status,500);
});
test("edit saves only normalized text for the verified owner with exact revision and audience",async()=>{
  const payload={action:"edit_body",post_id:publicRow.id,expected_revision:revision,expected_visibility:"private",body:" مسودة محدثة "};
  assert.equal((await fixture().send(payload)).status,403);
  assert.equal((await fixture({canEdit:true}).send({...payload,expected_visibility:"public"})).status,403);
  assert.equal((await fixture({canEdit:true}).send({...payload,author_id:profile_id})).status,400);
  const editData={...publicRow,body:"مسودة محدثة",visibility:"private",content_revision:newRevision};
  const h=fixture({canEdit:true,editData});
  const response=await h.send(payload);
  assert.equal(response.status,200);
  assert.equal((await response.json()).post.content_revision,newRevision);
  assert.deepEqual(h.calls.at(-1),["rpc","edit_profile_text_post",{
    p_actor_id:"fixture-user",p_post_id:publicRow.id,p_expected_revision:revision,
    p_expected_visibility:"private",p_body:"مسودة محدثة"}]);
  assert.equal((await fixture({canEdit:true,createError:"PT409"}).send(payload)).status,409);
  assert.equal((await fixture({canEdit:true,createError:"42501"}).send(payload)).status,404);
  assert.equal((await fixture({canEdit:true,editData:{...editData,visibility:"public"}}).send(payload)).status,500);
});

test("removal is separately gated and only exposes the exact owner confirmation state",async()=>{
  const payload={action:"get_removal_state",post_id:publicRow.id};
  assert.equal((await fixture({canEdit:true}).send(payload)).status,403);
  const h=fixture({canRemove:true,editData:{...publicRow,author_id:"fixture-user",content_revision:revision}});
  const response=await h.send(payload);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{success:true,post:{id:publicRow.id,visibility:"public",content_revision:revision,body:publicRow.body,created_at:publicRow.created_at}});
  assert.deepEqual(h.calls.slice(-2),[["eq","id",publicRow.id],["eq","author_id","fixture-user"]]);
  assert.equal(h.calls.some(row=>row[0]==="service"),false);
});
test("owner confirmation is passed atomically and removal is available even with publishing disabled",async()=>{
  const payload={action:"remove_post",post_id:publicRow.id,expected_revision:revision,expected_visibility:"public"};
  const h=fixture({canRemove:true,removedId:publicRow.id});
  const result=await h.send(payload);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{success:true,post_id:publicRow.id,removed:true});
  assert.deepEqual(h.calls.at(-1),["rpc","remove_profile_text_post",{
    p_actor_id:"fixture-user",p_post_id:publicRow.id,p_expected_revision:revision,p_expected_visibility:"public"}]);
  assert.equal((await fixture({canRemove:true,createError:"PT409"}).send(payload)).status,409);
  assert.equal((await fixture({canRemove:true,createError:"42501"}).send(payload)).status,404);
  assert.equal((await h.send({...payload,actor_id:profile_id})).status,400);
});

test("public comments are disabled by default and scoped to the verified actor and exact public post",async()=>{
  const payload={action:"list_comments",post_id:publicRow.id,page:0};
  assert.equal((await fixture({canReadPublic:true}).send(payload)).status,403);
  const comment={id:revision,post_id:publicRow.id,body:"Fixture comment",created_at:publicRow.created_at,author_username:"fixture"};
  const h=fixture({canReadPublic:true,canComment:true,commentData:[{...comment,author_id:profile_id}]});
  const result=await h.send(payload);
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).comments,[comment]);
  assert.deepEqual(h.calls.at(-1),["rpc","list_profile_text_post_comments",{
    p_actor_id:"fixture-user",p_post_id:publicRow.id,p_page:0}]);
  assert.equal((await h.send({...payload,page:100})).status,400);
  assert.equal((await h.send({...payload,actor_id:profile_id})).status,400);
  assert.equal((await fixture({canReadPublic:true,canComment:true,commentData:[{...comment,post_id:profile_id}]}).send(payload)).status,500);
  assert.equal((await fixture({canReadPublic:true,canComment:true,createError:"42501"}).send(payload)).status,404);
});
test("posting comments trims text and does not accept browser-selected author or oversized text",async()=>{
  const payload={action:"create_comment",post_id:publicRow.id,body:"  Fixture comment  "};
  const comment={id:revision,post_id:publicRow.id,body:"Fixture comment",created_at:publicRow.created_at,author_username:"fixture"};
  const h=fixture({canReadPublic:true,canComment:true,commentData:comment});
  const result=await h.send(payload);
  assert.equal(result.status,201);
  assert.deepEqual((await result.json()).comment,comment);
  assert.deepEqual(h.calls.at(-1),["rpc","create_profile_text_post_comment",{
    p_actor_id:"fixture-user",p_post_id:publicRow.id,p_body:"Fixture comment"}]);
  assert.equal((await h.send({...payload,body:"م".repeat(1001)})).status,400);
  assert.equal((await h.send({...payload,author_username:"not-me"})).status,400);
  assert.equal((await fixture({canReadPublic:true,canComment:true,createError:"PT429"}).send(payload)).status,429);
});

test("private comment management works separately from public comments and exposes no parent data",async()=>{
  const payload={action:"list_own_comments",page:1};
  const row={id:revision,post_id:publicRow.id,body:"My previous comment",created_at:publicRow.created_at};
  assert.equal((await fixture({canComment:true}).send(payload)).status,403);
  const h=fixture({canRemoveComment:true,ownCommentData:[{...row,parent_body:"Secret",author_id:profile_id}]});
  const result=await h.send(payload);
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).comments,[row]);
  assert.deepEqual(h.calls.at(-1),["rpc","list_own_profile_text_post_comments",{p_actor_id:"fixture-user",p_page:1}]);
  assert.equal((await h.send({...payload,page:100})).status,400);
});
test("comment removal requires the exact pair and authenticated actor, with no public-read gate dependency",async()=>{
  const payload={action:"remove_own_comment",post_id:publicRow.id,comment_id:revision};
  const h=fixture({canRemoveComment:true,removedCommentId:revision});
  const result=await h.send(payload);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{success:true,post_id:publicRow.id,comment_id:revision,removed:true});
  assert.deepEqual(h.calls.at(-1),["rpc","remove_own_profile_text_post_comment",{
    p_actor_id:"fixture-user",p_post_id:publicRow.id,p_comment_id:revision}]);
  assert.equal((await h.send({...payload,actor_id:profile_id})).status,400);
  assert.equal((await fixture({canRemoveComment:true,createError:"42501"}).send(payload)).status,404);
});
