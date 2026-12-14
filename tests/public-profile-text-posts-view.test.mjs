import test from "node:test";
import assert from "node:assert/strict";
import {mountPublicProfileTextPostsView} from "../platform/public-profile-text-posts-view.mjs";

class Element{
  constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.style={};this.attrs={};this.textContent="";}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(key,value){this.attrs[key]=value;}
  addEventListener(event,fn){this.handlers[event]=fn;}
  fire(event){return this.handlers[event]?.({preventDefault(){}});}
}
const profileId="22222222-2222-4222-8222-222222222222",sessionUserId="11111111-1111-4111-8111-111111111111";
const post={id:"77777777-7777-4777-8777-777777777777",body:"<b>literal</b>",visibility:"public",created_at:"2026-12-11T09:00:00Z"};
const reply=(body,posts=[post])=>({data:{success:true,profile_id:profileId,page:body.page,posts,has_next:false}});
function fixture(handler=reply,reactionsEnabled=false,commentsEnabled=false){
  const root=new Element("root"),calls=[],session={id:sessionUserId};
  const supabase={auth:{async getSession(){return {data:{session:{user:session,access_token:"signed-fixture"}}};}},
    functions:{async invoke(name,opts){calls.push([name,opts]);return handler(opts.body);}}};
  const view=mountPublicProfileTextPostsView({root,profileId,sessionUserId,supabase,locale:"en",reactionsEnabled,commentsEnabled,documentRef:{createElement:tag=>new Element(tag)}});
  const panel=root.children[0],[,status,items]=panel.children;
  return {root,panel,status,items,session,view,calls};
}
test("public profile posts load only when opened, using a pinned account and target, and render as text",async()=>{
  const h=fixture();
  assert.deepEqual(h.calls,[]);
  h.panel.open=true;await h.panel.fire("toggle");
  assert.equal(h.items.children[0].textContent,"<b>literal</b>");
  assert.deepEqual(h.calls,[["profile-text-posts",{body:{action:"list_public",profile_id:profileId,page:0},
    headers:{Authorization:"Bearer signed-fixture"}}]]);
  h.panel.open=false;h.panel.fire("toggle");
  assert.deepEqual(h.items.children,[]);
});
test("private data or a mismatched profile response is never shown",async()=>{
  for(const getResponse of [b=>reply(b,[{...post,visibility:"private"}]),
    b=>({data:{...reply(b).data,profile_id:sessionUserId}})]){
    const h=fixture(getResponse);
    h.panel.open=true;await h.panel.fire("toggle");
    assert.deepEqual(h.items.children,[]);
    assert.match(h.status.textContent,/Could not load/);
  }
});
test("closing, switching or destroying invalidates pending public posts",async()=>{
  for(const invalidate of [h=>{h.panel.open=false;h.panel.fire("toggle");},
    h=>{h.session.id="different-user";},h=>{h.view.destroy();}]){
    let release,markStarted;
    const started=new Promise(r=>{markStarted=r;});
    const h=fixture(body=>new Promise(r=>{release=()=>r(reply(body));markStarted();}));
    h.panel.open=true;const pending=h.panel.fire("toggle");
    await started;invalidate(h);release();await pending;
    assert.deepEqual(h.items.children,[]);
  }
});

const reactionCounts={like:0,love:0,angry:0,clap:0};
const reactionResponse=(mine,changes={})=>({data:{success:true,post_id:post.id,my_reaction:mine,
  counts:{...reactionCounts,...(mine?{[mine]:1}:{})},...changes}});
test("actual public preview loads reactions lazily and updates just the clicked post",async()=>{
  const second={...post,id:"77777777-7777-4777-8777-777777777778"};
  const h=fixture(body=>body.action==="list_public"?reply(body,[post,second]):
    reactionResponse(body.reaction??null,{post_id:body.post_id}),true);
  h.panel.open=true;await h.panel.fire("toggle");
  assert.equal(h.calls.length,1);
  const [,panel]=h.items.children[1].children;
  const [,,controls]=panel.children;
  assert.equal(controls.hidden,true);
  panel.open=true;await panel.fire("toggle");
  assert.deepEqual(h.calls[1][1].body,{action:"reaction_summary",post_id:second.id});
  const [like,love,,,remove]=controls.children;
  assert.equal(remove.hidden,true);
  await like.fire("click");
  assert.equal(like.attrs["aria-pressed"],"true");
  assert.equal(like.textContent,"Like (1)");
  assert.equal(remove.hidden,false);
  await love.fire("click");
  assert.equal(like.attrs["aria-pressed"],"false");
  assert.equal(love.attrs["aria-pressed"],"true");
  await love.fire("click");
  await remove.fire("click");
  assert.equal(remove.hidden,true);
  assert.deepEqual(h.calls.slice(2).map(([,opts])=>opts.body),["like","love",null].map(reaction=>({
    action:"set_reaction",post_id:second.id,reaction,
  })));
});
test("mismatched reaction replies cannot populate controls and closed panels discard old totals",async()=>{
  let release,markStarted;
  const started=new Promise(r=>{markStarted=r;});
  let calls=0;
  const h=fixture(body=>{
    if(body.action==="list_public")return reply(body);
    if(++calls===1)return reactionResponse("like",{post_id:profileId});
    return new Promise(r=>{release=r;markStarted();});
  },true);
  h.panel.open=true;await h.panel.fire("toggle");
  const [,panel]=h.items.children[0].children;
  const [,status,controls,reload]=panel.children;
  panel.open=true;await panel.fire("toggle");
  assert.equal(controls.hidden,true);
  assert.match(status.textContent,/Could not confirm/);
  const pending=reload.fire("click");
  await started;
  h.panel.open=false;h.panel.fire("toggle");
  release(reactionResponse("love"));await pending;
  assert.equal(controls.hidden,true);
  assert.deepEqual(h.items.children,[]);
});
test("an account switch invalidates a pending reaction mutation",async()=>{
  let release,markStarted;
  const started=new Promise(r=>{markStarted=r;});
  const h=fixture(body=>{
    if(body.action==="list_public")return reply(body);
    if(body.action==="reaction_summary")return reactionResponse(null);
    return new Promise(r=>{release=r;markStarted();});
  },true);
  h.panel.open=true;await h.panel.fire("toggle");
  const [,panel]=h.items.children[0].children;
  const [,,controls]=panel.children;
  panel.open=true;await panel.fire("toggle");
  const p=controls.children[0].fire("click");
  await started;
  h.session.id="not-the-viewer";
  release(reactionResponse("like"));await p;
  assert.equal(controls.hidden,true);
});

const commentId="33333333-3333-4333-8333-333333333333";
const commentFixture={id:commentId,post_id:post.id,body:"<b>Comment</b>",author_username:"<name>",created_at:post.created_at};
const commentPage=(body,comments=[commentFixture])=>({data:{success:true,post_id:body.post_id,page:body.page,has_next:false,comments}});
test("comments load only on the opened post and publish literal text after explicit submit",async()=>{
  const h=fixture(body=>{
    if(body.action==="list_public")return reply(body);
    if(body.action==="list_comments")return commentPage(body);
    return {data:{success:true,comment:{...commentFixture,body:body.body}}};
  },false,true);
  h.panel.open=true;await h.panel.fire("toggle");
  const [,panel]=h.items.children[0].children;
  assert.equal(h.calls.length,1);
  panel.open=true;await panel.fire("toggle");
  const [,status,items,form]=panel.children,[audience,label]=form.children;
  assert.equal(items.children[0].children[0].textContent,"@<name>");
  assert.equal(items.children[0].children[1].textContent,"<b>Comment</b>");
  assert.match(audience.textContent,/visible to people who can see this public post/);
  label.children[0].value="   نص تجريبي  ";
  assert.equal(h.calls.length,2);
  await form.fire("submit");
  assert.equal(label.children[0].value,"");
  assert.equal(status.textContent,"Comment posted.");
  assert.deepEqual(h.calls.slice(1).map(([,opts])=>opts.body),[
    {action:"list_comments",post_id:post.id,page:0},{action:"create_comment",post_id:post.id,body:"نص تجريبي"},
    {action:"list_comments",post_id:post.id,page:0},
  ]);
});

test("failed posting retains the draft and requires refreshing before another explicit submit",async()=>{
  const h=fixture(body=>{
    if(body.action==="list_public")return reply(body);
    if(body.action==="list_comments")return commentPage(body,[]);
    return {error:new Error("timeout")};
  },false,true);
  h.panel.open=true;await h.panel.fire("toggle");
  const [,panel]=h.items.children[0].children;
  panel.open=true;await panel.fire("toggle");
  const [,status,,form,,,refresh]=panel.children;
  const input=form.children[1].children[0];
  input.value="Keep my draft";
  await form.fire("submit");await form.fire("submit");
  assert.match(status.textContent,/Your text is still here/);
  assert.equal(h.calls.filter(([,opts])=>opts.body.action==="create_comment").length,1);
  await refresh.fire("click");
  assert.equal(input.value,"Keep my draft");
  panel.open=false;panel.fire("toggle");
  assert.equal(input.value,"");
});

test("comments for another row or a late list after switching profile are never shown",async()=>{
  const bad=fixture(body=>body.action==="list_public"?reply(body):
    commentPage(body,[{...commentFixture,post_id:profileId}]),false,true);
  bad.panel.open=true;await bad.panel.fire("toggle");
  const [,panel]=bad.items.children[0].children;
  panel.open=true;await panel.fire("toggle");
  assert.deepEqual(panel.children[2].children,[]);
  assert.match(panel.children[1].textContent,/Could not load/);
  let release,started;
  const requested=new Promise(resolve=>{started=resolve;});
  const h=fixture(body=>body.action==="list_public"?reply(body):new Promise(resolve=>{
    release=()=>resolve(commentPage(body));started();
  }),false,true);
  h.panel.open=true;await h.panel.fire("toggle");
  const [,current]=h.items.children[0].children;
  current.open=true;const pending=current.fire("toggle");
  await requested;h.view.destroy();
  release();await pending;
  assert.deepEqual(current.children[2].children,[]);
  assert.deepEqual(h.root.children,[]);
});
